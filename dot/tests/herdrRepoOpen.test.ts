/** Regression tests for `openHerdrRepo` shell and command argument handling. */
import { expect, test } from "bun:test";
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer, Stream } from "effect";
import {
  openHerdrRepo,
  type HerdrRepoOpenOptions,
  type HerdrRepoOpenRuntime,
} from "../src/commands/HerdrRepoOpen.js";
import {
  CommandError,
  CommandExecutor,
} from "../src/services/CommandExecutor.js";

interface RecordedCall {
  readonly cmd: string;
  readonly args: readonly string[];
}

const existingSpacesResponse = JSON.stringify({
  spaces: [
    {
      id: "sp1",
      name: "dotfiles",
      folder: "/tmp/dotfiles",
      machine: null,
      active: true,
      tabs: [
        {
          id: "tb1",
          name: "Shell",
          active: true,
          terminals: [
            {
              terminal: "t1",
              pane: "p1",
              status: null,
              app: null,
              name: null,
            },
          ],
        },
      ],
    },
  ],
});

const emptySpacesResponse = JSON.stringify({ spaces: [] });

async function runOpen(
  options: HerdrRepoOpenOptions,
  config: {
    readonly spacesResponse?: string;
    readonly runtime?: HerdrRepoOpenRuntime;
  } = {},
) {
  const calls: RecordedCall[] = [];

  const mockExecutor = Layer.succeed(CommandExecutor, {
    run: (cmd, args) =>
      Effect.suspend(() => {
        calls.push({ cmd, args });

        if (cmd === "herdr-app" && args[0] === "ls") {
          return Effect.succeed(
            config.spacesResponse ?? existingSpacesResponse,
          );
        }

        if (cmd === "herdr-app" && args[0] === "do") {
          const action = args[1];

          if (action === "pane.split") {
            return Effect.succeed(
              JSON.stringify({ pane: "p2", terminal: "t2" }),
            );
          }

          if (action === "tab.new") {
            return Effect.succeed(
              JSON.stringify({ space: "sp1", tab: "tb2", terminal: "t2" }),
            );
          }

          if (action === "space.new") {
            return Effect.succeed(
              JSON.stringify({ space: "sp2", tab: "tb2", terminal: "t2" }),
            );
          }

          return Effect.succeed("");
        }

        if (cmd === "hc" && args[0] === "run") {
          return Effect.succeed(JSON.stringify({ address: "t9" }));
        }

        return Effect.fail(
          new CommandError({
            command: [cmd, ...args].join(" "),
            exitCode: 1,
            stderr: "unexpected command",
          }),
        );
      }),
    stream: () => Stream.empty,
    exitCode: () => Effect.succeed(0),
    watch: () => Effect.succeed(0),
    inherit: () => Effect.succeed(0),
  });

  const result = await Effect.runPromise(
    openHerdrRepo(
      { pickerCache: "/nonexistent/repo-picker.json", ...options },
      config.runtime ?? { foregroundClientReady: Effect.succeed(true) },
    ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, mockExecutor))),
  );

  return { calls, result };
}

test("empty command with vertical layout splits a shell without argv", async () => {
  const { calls } = await runOpen({
    label: "dotfiles",
    directory: "/tmp/dotfiles",
    tabLabel: "Shell",
    command: "",
    layout: "vertical",
  });

  const splitCall = calls.find(
    (call) => call.cmd === "herdr-app" && call.args[1] === "pane.split",
  );

  expect(splitCall).toBeDefined();
  expect(JSON.parse(splitCall?.args[2] ?? "{}")).toEqual({
    direction: "right",
    pane: "p1",
  });
});

test("empty command with tab layout opens a shell tab without argv", async () => {
  const { calls } = await runOpen({
    label: "dotfiles",
    directory: "/tmp/dotfiles",
    tabLabel: "Shell",
    command: "",
    layout: "tab",
  });

  const tabCall = calls.find(
    (call) => call.cmd === "herdr-app" && call.args[1] === "tab.new",
  );

  expect(tabCall).toBeDefined();
  expect(JSON.parse(tabCall?.args[2] ?? "{}")).toEqual({
    space: "sp1",
    name: "Shell",
    folder: "/tmp/dotfiles",
    focus: true,
  });
});

test("empty command creating a new space opens a shell without argv", async () => {
  const { calls } = await runOpen(
    {
      label: "dotfiles",
      directory: "/tmp/dotfiles",
      tabLabel: "Shell",
      command: "",
    },
    { spacesResponse: emptySpacesResponse },
  );

  const spaceCall = calls.find(
    (call) => call.cmd === "herdr-app" && call.args[1] === "space.new",
  );

  expect(spaceCall).toBeDefined();
  expect(JSON.parse(spaceCall?.args[2] ?? "{}")).toEqual({
    name: "dotfiles",
    folder: "/tmp/dotfiles",
    machine: "",
    focus: true,
    tab: "Shell",
  });
});

test("empty command with --no-focus and no herdr-app runs a shell in hc", async () => {
  const { calls, result } = await runOpen(
    {
      label: "dotfiles",
      directory: "/tmp/dotfiles",
      tabLabel: "Shell",
      command: "",
      noFocus: true,
    },
    { runtime: { foregroundClientReady: Effect.succeed(false) } },
  );

  expect(calls).toEqual([
    {
      cmd: "hc",
      args: [
        "run",
        "--bg",
        "--json",
        "--cwd",
        "/tmp/dotfiles",
        "--no-parent",
        "--no-notify",
      ],
    },
  ]);
  expect(result.paneId).toBe("t9");
});

test("non-empty command with vertical layout passes zsh -lic argv", async () => {
  const { calls } = await runOpen({
    label: "dotfiles",
    directory: "/tmp/dotfiles",
    tabLabel: "Lazygit",
    command: "lazygit",
    layout: "vertical",
  });

  const splitCall = calls.find(
    (call) => call.cmd === "herdr-app" && call.args[1] === "pane.split",
  );

  expect(splitCall).toBeDefined();
  expect(JSON.parse(splitCall?.args[2] ?? "{}")).toEqual({
    direction: "right",
    pane: "p1",
    argv: ["zsh", "-lic", "lazygit"],
  });
});

test("omitted command focuses the existing space without creating a tab or split", async () => {
  const { calls } = await runOpen({
    label: "dotfiles",
    directory: "/tmp/dotfiles",
  });

  const selectCall = calls.find(
    (call) => call.cmd === "herdr-app" && call.args[1] === "space.select",
  );

  expect(selectCall).toBeDefined();
  expect(JSON.parse(selectCall?.args[2] ?? "{}")).toEqual({ id: "sp1" });
});
