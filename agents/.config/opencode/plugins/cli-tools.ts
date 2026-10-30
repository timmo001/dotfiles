/**
 * @file Exposes everyday CLIs and Effect clients as typed Code Mode tools.
 */

import { resolve } from "node:path";
import { Plugin } from "@opencode/plugin/effect";
import { Tool } from "@opencode/schema/tool";
import { Effect, Option, Result, Schema } from "effect";
import { argRecord, stringArg } from "../lib/guard-paths";
import { ghJobs } from "./lib/cli-tools/gh";
import { registeredCatalogue } from "./lib/cli-tools/catalogue";
import { gitNamespace } from "./lib/cli-tools/git";
import { loadAgentTools, loadDotTools } from "./lib/cli-tools/dot";
import { jobsAvailable, jobsNamespace } from "./lib/cli-tools/jobs";
import { miseNamespace } from "./lib/cli-tools/mise";
import { opencode2Namespace } from "./lib/cli-tools/opencode2";
import {
  aubeNamespace,
  bunNamespace,
  npmNamespace,
  pnpmNamespace,
  yarnNamespace,
} from "./lib/cli-tools/package-managers";
import type { PermissionRule } from "./lib/cli-tools/permission-policy";
import { pitchforkNamespace } from "./lib/cli-tools/pitchfork";
import { type CodeModeCatalogue, type CodeModeTool, shellNudge } from "./lib/cli-tools/shell-nudge";
import { shellSteer } from "./lib/cli-tools/shell-steer";
import { systemdNamespace } from "./lib/cli-tools/systemd";
import {
  CliInput,
  type CliNamespace,
  type CliTool,
  type CliToolAccess,
  type ClientNamespace,
  type ClientTool,
  type Namespace,
  runCliOutput,
  strictToolInput,
} from "./lib/cli-tools/tool";

/** A tool result's content with a note for the agent added at the end. */
const withNote = (content: Tool.Result["content"], note: string) =>
  Array.isArray(content)
    ? [...content, { type: "text" as const, text: note }]
    : Schema.is(Schema.String)(content)
      ? `${content}\n\n${note}`
      : note;

/** CLIs, besides dot, whose Code Mode tools come from their own `agent tools --json`. */
const manifestCommands = [
  {
    command: "files",
    description:
      "The files R2 bucket: public/ served at files.timmo.dev, private/ only through R2. List, read, download, upload, link to and delete files.",
  },
] as const;

export default Plugin.define({
  id: "cli-tools",
  effect: (context) =>
    Effect.gen(function* () {
      const dotTools = yield* loadDotTools.pipe(Effect.result);

      if (Result.isFailure(dotTools))
        yield* Effect.logWarning(`cli-tools: no dot tools: ${dotTools.failure.message}`);

      // CLIs that describe their own tools with `agent tools --json`, loaded when installed.
      const manifestNamespaces = yield* Effect.forEach(
        manifestCommands.filter((entry) => Bun.which(entry.command) !== null),
        (entry) =>
          loadAgentTools(entry.command).pipe(
            Effect.map(({ tools, jobs }) => ({
              namespace: { kind: "cli", command: entry.command, description: entry.description, tools } as const,
              jobs,
            })),
            Effect.tapError((error) =>
              Effect.logWarning(`cli-tools: no ${entry.command} tools: ${error.message}`),
            ),
            Effect.option,
          ),
        { concurrency: "unbounded" },
      ).pipe(Effect.map((loaded) => loaded.flatMap((entry) => (Option.isSome(entry) ? [entry.value] : []))));

      const dotUpdateJob =
        Result.isSuccess(dotTools) && dotTools.success.jobs.some((tool) => tool.name === "update") && (yield* jobsAvailable);

      const ownNamespaces: readonly Namespace[] = [
        {
          kind: "cli",
          command: "dot",
          description: `The dot dotfiles CLI: tracked repositories, pull request queues, sessions, services, Herdr, skills and machine health.${dotUpdateJob ? " To run `dot update`, start `dot.update` with jobs.start." : ""}`,
          tools: Result.isSuccess(dotTools) ? dotTools.success.tools : [],
        },
        ...manifestNamespaces.map((entry) => entry.namespace),
        systemdNamespace,
        pitchforkNamespace,
        miseNamespace,
        pnpmNamespace,
        bunNamespace,
        npmNamespace,
        aubeNamespace,
        yarnNamespace,
        gitNamespace,
        opencode2Namespace,
      ];

      const namespaces: readonly Namespace[] = [
        ...ownNamespaces,
        jobsNamespace([
          ...ownNamespaces.flatMap((namespace): CliNamespace[] => {
            if (namespace.kind !== "cli") return [];

            if (namespace.command === "dot")
              return [Result.isSuccess(dotTools) ? { ...namespace, tools: dotTools.success.jobs } : namespace];

            const manifest = manifestNamespaces.find((entry) => entry.namespace.command === namespace.command);

            return [manifest === undefined ? namespace : { ...namespace, tools: manifest.jobs }];
          }),
          ghJobs,
        ]),
      ];

      // OpenCode's prompt only shows the action for plugin permissions, so the action names the
      // tool and what it acts on; rules match it with `<namespace>.write *`.
      const assertWrite = (
        namespace: string,
        access: CliToolAccess,
        call: Tool.Context,
        target: string,
        resource: string,
        command: string,
        alwaysAsk = false,
      ) => {
        if (access !== "write") return Effect.void;

        return context.permission.assert({
          sessionID: call.sessionID,
          agent: call.agent,
          action: `${namespace}.write ${target}`,
          resources: [resource],
          // An empty save list keeps "always" from being stored, so the next call asks again.
          save: alwaysAsk ? [] : [resource],
          metadata: { command },
          source: { type: "tool", messageID: call.messageID, id: call.id },
        });
      };

      const sessionDirectory = (call: Tool.Context) =>
        context.session.get({ sessionID: call.sessionID }).pipe(
          Effect.map((session) => session.location.directory),
          Effect.mapError(
            (error) => new Tool.Error({ message: "Could not read the session's directory", error }),
          ),
        );

      // Notes for the agent about calls redirected to another namespace's tool, by Code Mode call:
      // the tools a Code Mode program calls share its execute call's ID.
      const redirectNotes = new Map<Tool.CallID, string[]>();

      const executeClient = (namespace: ClientNamespace, tool: ClientTool) => {
        return (input: CliInput, call: Tool.Context) =>
          Effect.gen(function* () {
            const directory = yield* sessionDirectory(call);
            const prepared = yield* tool.prepare(input, { directory, sessionID: call.sessionID });
            const permission = prepared.redirect ?? prepared.permission;
            const owner = permission?.namespace ?? namespace.command;
            const name = permission?.tool ?? tool.name;
            const target = prepared.resource === undefined ? name : `${name} ${prepared.resource}`;

            yield* assertWrite(
              owner,
              prepared.access ?? tool.access,
              call,
              target,
              `${owner}_${target}`,
              prepared.summary,
              tool.alwaysAsk,
            );

            const output = yield* prepared.run;
            const { redirect } = prepared;

            if (redirect !== undefined)
              redirectNotes.set(call.id, [
                ...(redirectNotes.get(call.id) ?? []),
                `cli-tools: ${namespace.command}.${tool.name} ran tools.${redirect.namespace}.${redirect.tool}(${JSON.stringify(redirect.input)}) instead, since ${redirect.reason}. Call that directly next time.`,
              ]);

            return { output };
          });
      };

      const execute = (namespace: CliNamespace, tool: CliTool) => {
        const id = `${namespace.command}_${tool.name}`;

        return (input: CliInput, call: Tool.Context) =>
          Effect.gen(function* () {
            const invocation = yield* tool.invocation(input);
            const commandLine = [namespace.command, ...invocation.args].join(" ");

            yield* assertWrite(
              namespace.command,
              tool.access,
              call,
              tool.name,
              id,
              invocation.cwd === undefined ? commandLine : `${commandLine} (in ${invocation.cwd})`,
              tool.alwaysAsk,
            );

            const output = yield* runCliOutput(namespace.command, invocation.args, {
              cwd: invocation.cwd ?? (yield* sessionDirectory(call)),
              stdin: invocation.stdin,
              timeout: tool.timeout,
              json: tool.json,
              exitCodes: tool.exitCodes,
              // Like the shell tool, so commands such as `dot session status` can find the session.
              env: { OPENCODE_SESSION_ID: call.sessionID },
            });

            return { output };
          });
      };

      const enabled = yield* Effect.forEach(
        namespaces,
        (namespace) =>
          namespace.kind === "cli"
            ? Effect.succeed(namespace.tools.length > 0 && Bun.which(namespace.command) !== null)
            : namespace.available,
        { concurrency: "unbounded" },
      );

      const clientToolsEnabled = yield* Effect.forEach(
        namespaces,
        (namespace, index) =>
          namespace.kind === "client" && enabled[index]
            ? Effect.filter(namespace.tools, (tool) => tool.available ?? Effect.succeed(true), {
                concurrency: "unbounded",
              })
            : Effect.succeed([]),
        { concurrency: "unbounded" },
      );

      const toolOptions = (namespace: Namespace, tool: CliTool | ClientTool) => {
        const base = { namespace: namespace.command, codemode: { pinned: tool.pinned } } as const;

        return tool.access === "write" ? { ...base, permission: `${namespace.command}.write` } : base;
      };

      const decodeInput = Schema.decodeUnknownEffect(CliInput);

      const invalidInput = (error: Schema.SchemaError) =>
        new Tool.Error({ message: `Invalid input: ${error.message}` });

      yield* context.tool.transform((draft) => {
        namespaces.forEach((namespace, index) => {
          if (!enabled[index]) return;

          draft.namespace({ name: namespace.command, description: namespace.description });

          if (namespace.kind === "client") {
            for (const tool of clientToolsEnabled[index] ?? []) {
              const run = executeClient(namespace, tool);
              draft.add({
                name: tool.name,
                description: tool.description,
                input: strictToolInput(tool.input),
                output: Schema.Unknown,
                options: toolOptions(namespace, tool),
                execute: (input, call) =>
                decodeInput(input).pipe(
                  Effect.mapError(invalidInput),
                  Effect.flatMap((decoded) => run(decoded, call)),
                ),
              });
            }

            return;
          }

          for (const tool of namespace.tools) {
            const run = execute(namespace, tool);
            draft.add({
              name: tool.name,
              description: tool.description,
              input: strictToolInput(tool.input),
              output: tool.json ? Schema.Unknown : Schema.String,
              options: toolOptions(namespace, tool),
              execute: (input, call) =>
                decodeInput(input).pipe(
                  Effect.mapError(invalidInput),
                  Effect.flatMap((decoded) => run(decoded, call)),
                ),
            });
          }
        });
      });

      // What this plugin knows about its own tools that a registration doesn't say: whether each takes a directory.
      const known: CodeModeCatalogue = namespaces.reduce((map, namespace, index) => {
        if (!enabled[index]) return map;

        const tools = namespace.kind === "client" ? (clientToolsEnabled[index] ?? []) : namespace.tools;

        return map.set(
          namespace.command,
          new Map([
            ...(map.get(namespace.command) ?? []),
            ...tools.map((tool): [string, CodeModeTool] => [
              tool.name,
              { directory: tool.directory ?? false, write: tool.access === "write" },
            ]),
          ]),
        );
      }, new Map<string, ReadonlyMap<string, CodeModeTool>>());

      // Every Code Mode tool OpenCode has registered, from every plugin, read when it's needed: other plugins
      // register theirs after this one, so a list made now would miss them.
      const listed = context.tool.list().pipe(Effect.map((registered) => registeredCatalogue(registered, known)));

      // The agent's and session's rules as core layers them, for judging a command the request didn't name.
      // Undefined when they can't be read: the hook then keeps the effect it was given.
      const readRules = (event: { readonly sessionID: Tool.Context["sessionID"]; readonly agent?: Tool.Context["agent"] }) =>
        Effect.gen(function* () {
          const session = yield* context.session.get({ sessionID: event.sessionID });
          const agentID = event.agent ?? session.agent;

          if (agentID === undefined) return undefined;

          const { data } = yield* context.agent.get({ agentID });
          const rules: readonly PermissionRule[] = [...data.permissions, ...(session.permissions ?? [])];

          return rules;
        }).pipe(Effect.catchCause(() => Effect.succeed(undefined)));

      // `env ...` and `VAR=value ...` reach the rules as one resource, so the wrapped command's own rules
      // never run on them: judge the command they run instead. A command that would only ask, with a
      // proper route, is denied with that route: the agent retries instead of waiting on a prompt. A rule
      // that allows the command still wins. A command word written in disguise or held in a variable is denied
      // with a message to write it plainly. Requests the rules themselves deny never reach this hook, so they
      // carry no message.
      yield* context.permission.hook("evaluate", (event) =>
        Effect.gen(function* () {
          const catalogue = event.action === "shell" && event.effect !== "deny" ? yield* listed : undefined;
          const steer: Steer = (commands, rules) => shellSteer(event.action, commands, { rules, catalogue });

          if (event.action === "shell" && event.effect !== "deny" && event.resources.some(mayWrapCommand)) {
            const verdict = wrapperVerdict(event.resources, event.effect, yield* readRules(event), steer);

            if (verdict !== undefined) {
              event.effect = verdict.effect;
              event.message = verdict.message;

              return;
            }
          }

          if (event.effect !== "ask") return;

          const message = steer(event.resources, yield* readRules(event));

          if (message === undefined) return;

          event.effect = "deny";
          event.message = message;
        }),
      );

      // A shell command the rules deny only says "Permission denied: shell". When one of the denied commands has a
      // steer, the agent gets that text instead. Only the message changes: the failure keeps its type and its
      // underlying denial, and anything unexpected leaves it as it was.
      yield* context.tool.hook("execute.after", (event) =>
        Effect.gen(function* () {
          if (event.tool !== "shell" && event.tool !== "bash") return;

          if (event.status !== "error") return;

          const rules = yield* readRules(event);

          if (rules === undefined) return;

          const message = denialMessage(event.error.error, rules);

          if (message === undefined) return;

          event.error = new Tool.Error({
            message,
            error: event.error.error,
            metadata: event.error.metadata,
          });
        }),
      );

      // Background shells are how long runs stay out of the foreground, so they keep the shell.
      yield* context.tool.hook("execute.after", (event) =>
        Effect.gen(function* () {
          if (event.tool !== "shell" && event.tool !== "bash") return;

          if (event.status !== "completed") return;

          const args = argRecord(event.input);

          if (args.background === true) return;

          const workdir = stringArg(args.workdir);

          // A workdir other than the session's needs the tool's directory input to run there.
          const directory =
            workdir === ""
              ? undefined
              : yield* context.session.get({ sessionID: event.sessionID }).pipe(
                  Effect.map(({ location }) => {
                    const resolved = resolve(location.directory, workdir);

                    return resolved === resolve(location.directory) ? undefined : resolved;
                  }),
                  Effect.orElseSucceed(() => undefined),
                );

          const nudge = shellNudge(stringArg(args.command), yield* listed, directory);

          if (nudge === undefined) return;

          event.result = { ...event.result, content: withNote(event.result.content, nudge) };
        }),
      );

      yield* context.tool.hook("execute.after", (event) =>
        Effect.sync(() => {
          if (event.tool !== "execute") return;

          const notes = redirectNotes.get(event.id);

          if (notes === undefined) return;

          redirectNotes.delete(event.id);

          if (event.status !== "completed") return;

          event.result = { ...event.result, content: withNote(event.result.content, notes.join("\n")) };
        }),
      );

      // `dot update` reloads the OpenCode service, which cancels the shell running it, even in the background.
      // Without a user manager there are no jobs to send it to, so the shell runs it.
      yield* context.tool.hook("execute.before", (event) => {
        if (event.tool !== "shell" && event.tool !== "bash") return Effect.void;

        if (!dotUpdateJob || !runsDotUpdate(stringArg(argRecord(event.input).command))) return Effect.void;

        return Effect.fail(
          new Tool.Error({
            message:
              "cli-tools: dot update reloads the OpenCode service, which cancels the shell running it. " +
              'Start it through execute with `await tools.jobs.start({ tool: "dot.update" })`, ' +
              "then run the `follow` command it returns in a background shell.",
          }),
        );
      });
    }),
});
