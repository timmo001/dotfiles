import { expect, test } from "bun:test";
import { NodeServices } from "@effect/platform-node";
import { layerHttpClient } from "@timmo001/effect-gh";
import { layer } from "@timmo001/effect-gh/cli";
import {
  Deferred,
  Effect,
  FileSystem,
  Fiber,
  Layer,
  Predicate,
  Redacted,
  Sink,
  Stream,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  GitHub,
  GitHubError,
  viewerLogin,
} from "../src/git/services/GitHub.js";
import { CommandExecutor } from "../src/services/CommandExecutor.js";
import { ghRepoCloneCaptured } from "../src/lib/git.js";
import { checkGithubMcpAuth } from "../src/doctor/checks/githubMcpAuth.js";
import { githubWorkflowScope } from "../src/lib/githubWorkflowScope.js";

const text = (value: string) => Stream.succeed(new TextEncoder().encode(value));

interface FakeResponse {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
}

/** The effect-gh API over a fake HTTP client that answers with `respond`. */
const fakeApi = (respond: (method: string, path: string) => FakeResponse) => {
  const client = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const response = respond(
        request.method,
        `${url.pathname.replace(/^\//, "")}${url.search}`,
      );

      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(response.body ?? {}), {
          status: response.status ?? 200,
          headers: { ...response.headers },
        }),
      );
    }),
  );

  return layerHttpClient({ token: Redacted.make("test-token") }).pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
    Layer.provide(NodeServices.layer),
  );
};

test("workflow permissions distinguish absent OAuth headers from a missing scope", async () => {
  const cases: ReadonlyArray<
    readonly [Record<string, string>, "granted" | "missing" | "unknown"]
  > = [
    [{ "x-oauth-scopes": "repo, workflow" }, "granted"],
    [{ "x-oauth-scopes": "workflow, repo" }, "granted"],
    [{ "x-oauth-scopes": "repo" }, "missing"],
    [
      { "x-oauth-scopes": "", "x-accepted-oauth-scopes": "workflow" },
      "missing",
    ],
    [{ "x-accepted-oauth-scopes": "workflow" }, "unknown"],
  ];

  for (const [headers, expected] of cases) {
    const requests: string[] = [];

    const scope = await Effect.runPromise(
      githubWorkflowScope().pipe(
        Effect.provide(
          fakeApi((method, path) => {
            requests.push(`${method} ${path}`);

            return { headers };
          }),
        ),
      ),
    );

    expect(scope).toBe(expected);
    expect(requests).toEqual(["HEAD user"]);
  }
});

const quota = { limit: 5000, used: 4990, remaining: 10, reset: 9_999_999_999 };

const rateLimitBody = {
  resources: { core: quota, graphql: quota, search: quota },
};

test("rate-limit retries invalidate the cache and stop at the bound", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const requests: string[] = [];

      const api = fakeApi((_method, path) => {
        requests.push(path);

        return path === "rate_limit"
          ? { body: rateLimitBody }
          : { status: 429, body: { message: "  rate limit exceeded\n" } };
      });

      const executor = Layer.mock(CommandExecutor, {
        exitCode: () => Effect.succeed(0),
      });

      const github = yield* GitHub.pipe(
        Effect.provide(
          Layer.effect(GitHub, GitHub.make(null)).pipe(
            Layer.provide([api, executor]),
          ),
        ),
      );

      const fiber = yield* github
        .read("user", viewerLogin, { retries: 1 })
        .pipe(Effect.flip, Effect.forkChild);

      yield* Effect.yieldNow;
      yield* TestClock.adjust("1 second");
      const error = yield* Fiber.join(fiber);
      expect(error).toBeInstanceOf(GitHubError);
      expect(error).toMatchObject({
        command: "user",
        exitCode: 429,
        stderr: "rate limit exceeded",
        rateLimited: true,
        retryable: true,
      });
      expect(requests).toEqual(["rate_limit", "user", "rate_limit", "user"]);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

const fixture = Effect.fn("test.fixture")(function* (
  response: (
    command: ChildProcess.StandardCommand,
  ) => Partial<ChildProcessSpawner.ChildProcessHandle>,
) {
  const commands: ChildProcess.StandardCommand[] = [];
  const spawned = yield* Deferred.make<void>();
  let releases = 0;

  const spawner = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make((command) => {
      if (!Predicate.isTagged(command, "StandardCommand"))
        return Effect.die("Expected literal gh argv");

      return Effect.acquireRelease(
        Effect.sync(() => {
          commands.push(command);

          const {
            exitCode = Effect.succeed(ChildProcessSpawner.ExitCode(0)),
            exitStatus = Effect.map(exitCode, (code) => ({
              _tag: "Exited" as const,
              code,
            })),
            ...overrides
          } = response(command);

          return ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode,
            exitStatus,
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            stdin: Sink.drain,
            stdout: Stream.empty,
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
            unref: Effect.succeed(Effect.void),
            ...overrides,
          });
        }).pipe(Effect.tap(() => Deferred.succeed(spawned, undefined))),
        () =>
          Effect.sync(() => {
            releases++;
          }),
      );
    }),
  );

  const sdk = layer().pipe(Layer.provide(spawner));

  const executor = Layer.mock(CommandExecutor, {
    exitCode: () => Effect.succeed(0),
  });

  return {
    commands,
    spawned,
    releases: () => releases,
    sdk,
    doctor: Layer.merge(sdk, executor),
  };
});

test("captured clone keeps literal args, noninteractive git settings and domain errors", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const fake = yield* fixture(() => ({
        stdout: text("discarded progress"),
        stderr: text("  clone failed\n"),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(3)),
      }));

      const error = yield* ghRepoCloneCaptured("owner/repo", "test clone", [
        "--depth",
        "1",
      ]).pipe(
        Effect.provide(
          Layer.merge(
            fake.sdk,
            FileSystem.layerNoop({ makeDirectory: () => Effect.void }),
          ),
        ),
        Effect.flip,
      );

      expect(error).toMatchObject({
        message:
          "gh repo clone owner/repo test clone --depth 1 failed with exit 3: clone failed",
      });
      expect(fake.commands[0]).toMatchObject({
        command: "gh",
        args: [
          "repo",
          "clone",
          "owner/repo",
          "test clone",
          "--",
          "--depth",
          "1",
        ],
        options: {
          shell: false,
          stdin: "ignore",
          env: {
            GIT_TERMINAL_PROMPT: "0",
            GIT_SSH_COMMAND:
              "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new",
            GH_PROMPT_DISABLED: "1",
          },
        },
      });
      expect(fake.releases()).toBe(1);
    }),
  );
});

test("doctor auth drains both pipes without including tokens in its report", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const fake = yield* fixture(() => ({
        stdout: text("secret-token"),
        stderr: text("secret-diagnostic"),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(1)),
      }));

      const results = yield* checkGithubMcpAuth.pipe(
        Effect.provide(fake.doctor),
      );

      expect(results).toEqual([
        {
          severity: "warn",
          message:
            "gh has no token; the GitHub MCP server will fail to authenticate",
          detail: "Run: gh auth login",
        },
      ]);
      expect(fake.commands[0]?.args).toEqual(["auth", "token"]);
      expect(fake.releases()).toBe(1);
    }),
  );
});
