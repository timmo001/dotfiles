/**
 * Tear property test for which Hyprland variables dot ends up with
 * (dot/src/lib/hyprlandEnv.ts). A failure prints a replay token:
 * `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { NodeServices } from "@effect/platform-node";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { Effect } from "effect";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { createServer } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { useLiveHyprland } from "../../src/lib/hyprlandEnv.js";

const NAMES = [
  "PATH",
  "XDG_RUNTIME_DIR",
  "HYPRLAND_INSTANCE_SIGNATURE",
  "WAYLAND_DISPLAY",
] as const;

propTest(
  "a working Hyprland is kept and a missing or dead one is taken from systemd",
  property(
    gen.constantFrom(undefined, "live", "dead"),
    gen.constantFrom(undefined, "wayland-old"),
    gen.constantFrom(undefined, "next", "dead"),
    async (signature, display, fallback) => {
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

        writeFileSync(
          join(root, "systemctl"),
          `#!/bin/sh\n${fallback ? `echo HYPRLAND_INSTANCE_SIGNATURE=${fallback}\n` : ""}echo WAYLAND_DISPLAY=wayland-new\n`,
        );
        chmodSync(join(root, "systemctl"), 0o755);

        process.env.PATH = `${root}:${process.env.PATH}`;
        process.env.XDG_RUNTIME_DIR = root;

        for (const [name, value] of [
          ["HYPRLAND_INSTANCE_SIGNATURE", signature],
          ["WAYLAND_DISPLAY", display],
        ] as const) {
          if (value) process.env[name] = value;
          else delete process.env[name];
        }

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
      } finally {
        for (const [name, value] of saved) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }

        for (const server of servers) server.close();
        rmSync(root, { recursive: true, force: true });
      }
    },
  ),
);
