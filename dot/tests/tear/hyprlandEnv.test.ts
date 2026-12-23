/**
 * Tear property tests for which Hyprland variables dot ends up with
 * (dot/src/lib/hyprlandEnv.ts), and for when it looks them up to choose how to
 * elevate (dot/src/lib/elevatedCommand.ts). A failure prints a replay token:
 * `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { NodeServices } from "@effect/platform-node";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { Effect, Layer } from "effect";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { createServer } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { elevatedCommand } from "../../src/lib/elevatedCommand.js";
import { useLiveHyprland } from "../../src/lib/hyprlandEnv.js";
import { CommandExecutor } from "../../src/services/CommandExecutor.js";

const NAMES = [
  "PATH",
  "XDG_RUNTIME_DIR",
  "HYPRLAND_INSTANCE_SIGNATURE",
  "WAYLAND_DISPLAY",
  "DISPLAY",
  "OMARCHY_PATH",
] as const;

/**
 * Run `body` with a runtime directory holding two listening instances, `live`
 * and `next`, fake commands first on PATH, and only the given variables set.
 */
async function onFakeMachine(
  commands: Record<string, string>,
  variables: Partial<Record<(typeof NAMES)[number], string | undefined>>,
  body: () => Promise<void>,
) {
  const root = mkdtempSync(join(tmpdir(), "tear-hypr-"));
  const saved = NAMES.map((name) => [name, process.env[name]] as const);
  const servers = ["live", "next"].map(() => createServer());

  try {
    for (const [index, name] of ["live", "next"].entries()) {
      mkdirSync(join(root, "hypr", name), { recursive: true });
      await new Promise<void>((resolve) =>
        servers[index]?.listen(
          join(root, "hypr", name, ".socket2.sock"),
          resolve,
        ),
      );
    }

    for (const [name, script] of Object.entries(commands)) {
      writeFileSync(join(root, name), `#!/bin/sh\n${script}\n`);
      chmodSync(join(root, name), 0o755);
    }

    for (const name of NAMES.slice(1)) delete process.env[name];

    process.env.PATH = `${root}:${process.env.PATH}`;
    process.env.XDG_RUNTIME_DIR = root;

    for (const [name, value] of Object.entries(variables))
      if (value) process.env[name] = value;

    await body();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }

    for (const server of servers) server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

const show = (variables: Record<string, string | undefined>) =>
  Object.entries(variables)
    .flatMap(([name, value]) => (value ? [`echo ${name}=${value}`] : []))
    .join("\n");

propTest(
  "a working Hyprland is kept and a missing or dead one is taken from systemd",
  property(
    gen.constantFrom(undefined, "live", "dead"),
    gen.constantFrom(undefined, "wayland-old"),
    gen.constantFrom(undefined, "next", "dead"),
    gen.constantFrom(undefined, "/omarchy-old"),
    gen.constantFrom(undefined, "/omarchy-new"),
    async (signature, display, fallback, omarchy, managerOmarchy) => {
      const systemctl = show({
        HYPRLAND_INSTANCE_SIGNATURE: fallback,
        WAYLAND_DISPLAY: "wayland-new",
        OMARCHY_PATH: managerOmarchy,
      });

      await onFakeMachine(
        { systemctl },
        {
          HYPRLAND_INSTANCE_SIGNATURE: signature,
          WAYLAND_DISPLAY: display,
          OMARCHY_PATH: omarchy,
        },
        async () => {
          await Effect.runPromise(
            useLiveHyprland.pipe(Effect.provide(NodeServices.layer)),
          );

          const taken = signature !== "live" && fallback === "next";

          expect(process.env.HYPRLAND_INSTANCE_SIGNATURE).toBe(
            taken ? "next" : signature,
          );
          expect(process.env.WAYLAND_DISPLAY).toBe(
            taken && (signature || !display) ? "wayland-new" : display,
          );
          expect(process.env.OMARCHY_PATH).toBe(omarchy ?? managerOmarchy);
        },
      );
    },
  ),
);

propTest(
  "pkexec is only found from systemd when sudo has no way to prompt",
  property(
    gen.constantFrom(undefined, "wayland-here"),
    gen.constantFrom(true, false),
    gen.constantFrom(true, false),
    gen.constantFrom(true, false),
    async (display, terminal, passwordless, lookedUp) => {
      const isTTY = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");

      // Both are stand-ins, so no real sudo or polkit prompt can appear
      const commands = {
        sudo: `exit ${passwordless ? 0 : 1}`,
        pkexec: "exit 1",
        systemctl: show({
          HYPRLAND_INSTANCE_SIGNATURE: "live",
          WAYLAND_DISPLAY: "wayland-new",
        }),
      };

      await onFakeMachine(commands, { WAYLAND_DISPLAY: display }, async () => {
        Object.defineProperty(process.stdin, "isTTY", {
          configurable: true,
          value: terminal,
        });

        try {
          // An earlier Hyprland command in the same run
          if (lookedUp)
            await Effect.runPromise(
              useLiveHyprland.pipe(Effect.provide(NodeServices.layer)),
            );

          const [binary] = await Effect.runPromise(
            elevatedCommand("true", []).pipe(
              Effect.provide(
                CommandExecutor.layer.pipe(
                  Layer.provideMerge(NodeServices.layer),
                ),
              ),
            ),
          );

          expect(binary).toBe(
            display || (!terminal && !passwordless) ? "pkexec" : "sudo",
          );
        } finally {
          if (isTTY) Object.defineProperty(process.stdin, "isTTY", isTTY);
          else Reflect.deleteProperty(process.stdin, "isTTY");
        }
      });
    },
  ),
);
