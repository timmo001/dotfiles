import { NodeServices, NodeSocketServer } from "@effect/platform-node";
import { expect, test } from "bun:test";
import { Effect, FileSystem, Layer, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Rpc, RpcGroup, RpcSerialization, RpcServer } from "effect/rpc";
import { join } from "node:path";

const INDEX = join(import.meta.dir, "../src/index.ts");

const Rpcs = RpcGroup.make(
  Rpc.make("Recheck", { payload: { open: Schema.Boolean } }),
);

// Runs `dot reload upnext` against a stand-in `upnext` command and daemon, and
// returns the rechecks the daemon got.
const reload = (autoOpenScript: string, ...flags: string[]) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const root = yield* fs.makeTempDirectoryScoped();
    const socket = join(root, "upnext.sock");
    const rechecks: unknown[] = [];

    for (const [name, script] of [
      ["upnext", autoOpenScript],
      // Never reach the real service.
      ["systemctl", "exit 3"],
    ] as const) {
      yield* fs.writeFileString(join(root, name), `#!/bin/sh\n${script}\n`);
      yield* fs.chmod(join(root, name), 0o755);
    }

    yield* Layer.build(
      RpcServer.layer(Rpcs).pipe(
        Layer.provide(
          Rpcs.toLayer({
            Recheck: (payload) =>
              Effect.sync(() => {
                rechecks.push(payload);
              }),
          }),
        ),
        Layer.provide(RpcServer.layerProtocolSocketServer),
        Layer.provide(RpcSerialization.layerNdjson),
        Layer.provide(NodeSocketServer.layer({ path: socket })),
      ),
    );

    yield* spawner.exitCode(
      ChildProcess.make(
        process.execPath,
        [INDEX, "reload", "upnext", ...flags],
        {
          env: {
            HOME: root,
            PATH: `${root}:/usr/bin:/bin`,
            UPNEXT_SOCK: socket,
          },
          stdout: "ignore",
          stderr: "ignore",
        },
      ),
    );

    return rechecks;
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);

test.each([
  ["on", "echo on", true],
  ["off", "echo off", false],
  [
    "missing from an older Up Next",
    `echo 'Unknown subcommand "auto-open" for "upnext"' >&2; exit 1`,
    true,
  ],
  ["unreadable", "echo 'upnext: broken' >&2; exit 1", false],
])(
  "a switch that is %s decides what opens",
  async (_, script, open) => {
    expect(await reload(script)).toEqual([{ open }]);
  },
  30_000,
);

test("--no-auto-open opens nothing with the switch on", async () => {
  expect(await reload("echo on", "--no-auto-open")).toEqual([{ open: false }]);
}, 30_000);
