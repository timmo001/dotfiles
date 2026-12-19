/**
 * Model test for deploying an Omarchy plugin with real files
 * (dot/src/lib/omarchyPluginDeployment.ts). Steps change the source plugin's
 * files, contents and modes, then deploy it. After a deploy the live copy
 * matches the source (less its git metadata), and deploying again does
 * nothing. A stand-in `omarchy-plugin-validate` accepts every plugin.
 *
 *   bunx tear test tests/tear/omarchyPlugin.tear.ts --runs 30
 */
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer, Schema } from "effect";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import {
  deployOmarchyPlugin,
  stageOmarchyPlugin,
} from "../../src/lib/omarchyPluginDeployment.js";
import { CommandExecutor } from "../../src/services/CommandExecutor.js";

const FILES = [
  "manifest.json",
  "Widget.qml",
  "lib/util.js",
  ".git",
  "lib/.git",
] as const;

type File = (typeof FILES)[number];

type Act =
  | {
      readonly op: "write";
      readonly file: File;
      readonly text: "a" | "b";
      readonly mode: 0o644 | 0o755;
    }
  | { readonly op: "remove"; readonly file: File }
  | { readonly op: "deploy" };

const Deployed = Schema.Struct({
  inSync: Schema.Boolean,
  noop: Schema.Boolean,
  error: Schema.optionalKey(Schema.String),
});

interface Deployed extends Schema.Schema.Type<typeof Deployed> {}

type Reply = Deployed | null;

const isDeployed = Schema.is(Deployed);

interface Plugin {
  readonly source: string;
  readonly target: string;
  readonly repo: string;
}

// A stand-in validator that accepts every plugin.
const bin = mkdtempSync(join(tmpdir(), "tear-plugin-bin-"));

process.on("exit", () => rmSync(bin, { recursive: true, force: true }));

writeFileSync(join(bin, "omarchy-plugin-validate"), "#!/bin/sh\nexit 0\n");

chmodSync(join(bin, "omarchy-plugin-validate"), 0o755);

process.env.PATH = `${bin}:${process.env.PATH ?? ""}`;

const layer = Layer.merge(
  CommandExecutor.layer.pipe(Layer.provide(NodeServices.layer)),
  NodeServices.layer,
);

/**
 * Every file under `root` as `path mode content`, in order, skipping a
 * top-level `.git`.
 */
const tree = (root: string, top = true): string[] => {
  if (!existsSync(root)) return [];

  return readdirSync(root)
    .sort()
    .filter((name) => !top || name !== ".git")
    .flatMap((name) => {
      const path = join(root, name);
      const info = lstatSync(path);

      return info.isDirectory()
        ? tree(path, false).map((child) => `${name}/${child}`)
        : [
            `${name} ${(info.mode & 0o777).toString(8)} ${readFileSync(path, "utf8")}`,
          ];
    });
};

const pluginHost = host<Plugin, Act, Reply, Record<string, never>>({
  open: () => {
    const root = mkdtempSync(join(tmpdir(), "tear-plugin-"));
    const source = join(root, "source");

    mkdirSync(source);
    writeFileSync(join(source, "manifest.json"), "{}");

    return {
      source,
      target: join(root, "live", "timmo.test"),
      repo: join(root, "repo"),
    };
  },
  act: async (plugin, a) => {
    if (a.op === "write") {
      const path = join(plugin.source, a.file);

      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, a.text);
      chmodSync(path, a.mode);

      return null;
    }

    if (a.op === "remove") {
      rmSync(join(plugin.source, a.file), { force: true });

      return null;
    }

    return Effect.runPromise(
      Effect.gen(function* () {
        yield* deployOmarchyPlugin(plugin.source, plugin.target, plugin.repo);

        const again = yield* stageOmarchyPlugin(
          plugin.source,
          plugin.target,
        ).pipe(Effect.scoped);

        return {
          inSync:
            JSON.stringify(tree(plugin.source)) ===
            JSON.stringify(tree(plugin.target)),
          noop: again === null,
        };
      }).pipe(
        Effect.catch((error) =>
          Effect.succeed({ inSync: false, noop: false, error: String(error) }),
        ),
        Effect.provide(layer),
      ),
    );
  },
  observe: () => ({}),
  close: (plugin) => {
    rmSync(dirname(plugin.source), { recursive: true, force: true });
  },
});

export default test<Act, Record<string, never>, { plugin: typeof pluginHost }>({
  id: "omarchy-plugin-deploy",
  maxSteps: 12,
  hosts: { plugin: pluginHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: "deploy" }, 3),
      ...FILES.flatMap((file) => [
        choice<Act>({ op: "write", file, text: "a", mode: 0o644 }),
        choice<Act>({ op: "write", file, text: "b", mode: 0o755 }),
        choice<Act>({ op: "remove", file }),
      ]),
    ];
  },
  act(w, a) {
    w.hosts.plugin.send(a);
  },
  reply(_w, sent, reply) {
    if (sent.action.op !== "deploy" || !isDeployed(reply)) return;

    expect(reply.error ?? "", "deploy-ok").toEqual("");
    expect(reply.inSync, "live-matches-source").toEqual(true);
    expect(reply.noop, "redeploy-is-noop").toEqual(true);
  },
});
