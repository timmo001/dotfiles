/**
 * @file Blocks direct access to .env files, and any extra secret files listed in env-protection.yml, to prevent leaking secrets.
 */

import { Plugin } from "@opencode/plugin/effect";
import { Tool } from "@opencode/schema/tool";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, FileSystem, Schema } from "effect";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { argRecord, stringArg, targetsProtectedEnv } from "../lib/guard-paths";
import { SECRETS_MESSAGE } from "./lib/cli-tools/shell-steer";
import { audited } from "./lib/permission-audit/record";

export interface ProtectedFile {
  readonly path: string;
  readonly directory: string;
  readonly nameParts: ReadonlyArray<string>;
  readonly wholeName: RegExp;
  readonly pathInCommand: RegExp;
  readonly pathInValue: RegExp;
}

const EnvProtectionConfig = Schema.Struct({
  paths: Schema.optional(Schema.Array(Schema.String)),
});

const ENV_COMMAND_PATTERN =
  /(?:^|[\s;&|()])(?:cat|cd|cp|env|grep|head|less|ls|more|mv|open|rg|rm|source|tail|test|vim|vi|nvim|\.|<|>|\[)\b|[<>]/;

const HOME = homedir();

const CONFIG_HOME = process.env.XDG_CONFIG_HOME || join(HOME, ".config");

const CONFIG_PATH = join(CONFIG_HOME, "opencode", "env-protection.yml");

const expandShellPath = (value: string) =>
  value
    .replace(/\$\{XDG_CONFIG_HOME(?::?-[^}]*)?\}|\$XDG_CONFIG_HOME\b/g, CONFIG_HOME)
    .replace(/\$\{HOME\}|\$HOME\b/g, HOME)
    .replace(/(^|[\s=:"'(<>])~(?=\/|$|[\s"')])/g, `$1${HOME}`);

const SHELL_BREAKS = "\\s;&|()<>=`'\"";

const SHELL_WORD_GAP = new RegExp(`[${SHELL_BREAKS}]+`);

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A `*` in a listed file name matches any run of characters except `/`, and in a command it
// also stops where the shell word does. Folders are always literal.
export const toProtectedFile = (value: string): ProtectedFile => {
  const path = resolve(expandShellPath(value));
  const name = basename(path);
  const folder = escapeRegExp(path.slice(0, path.length - name.length));
  const parts = name.split("*");

  // A leading `*` stands for at least one character, so `*.token` skips a bare `.token`.
  const pattern = (any: string) =>
    parts
      .map((part, index) => (index ? `${any}${index === 1 && !parts[0] ? "+" : "*"}` : "") + escapeRegExp(part))
      .join("");

  // A pattern's match must end the name, so `*.env` skips `x.envelope`. Literal names match as plain text.
  const end = parts.length > 1 ? "(?![\\w.-])" : "";
  const inValue = pattern("[^/]");

  return {
    path,
    directory: dirname(path),
    nameParts: parts,
    wholeName: new RegExp(`(?:^|/)${inValue}$`),
    pathInCommand: new RegExp(`${folder}${pattern(`[^/${SHELL_BREAKS}]`)}${end}`),
    pathInValue: new RegExp(`${folder}${inValue}${end}`),
  };
};

export const loadProtectedFiles = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  if (!(yield* fs.exists(CONFIG_PATH))) return [];

  const text = yield* fs.readFileString(CONFIG_PATH);
  const parsed = yield* Effect.try(() => Bun.YAML.parse(text));
  const config = yield* Schema.decodeUnknownEffect(EnvProtectionConfig)(parsed);

  return (config.paths ?? []).map(toProtectedFile);
}).pipe(
  Effect.provide(NodeFileSystem.layer),
  Effect.catch((error) =>
    Effect.logWarning(`env-protection: ignoring ${CONFIG_PATH}`, error).pipe(
      Effect.as<ReadonlyArray<ProtectedFile>>([]),
    ),
  ),
);

const mentionsFile = (command: string, file: ProtectedFile, cwd: string) => {
  const besideFile = cwd === file.directory || command.includes(file.directory);

  return command
    .split(SHELL_WORD_GAP)
    .some((word) => file.wholeName.test(word) && (besideFile || dirname(resolve(cwd, word)) === file.directory));
};

const valueTargetsFile = (file: ProtectedFile, value: string, cwd: string, searchesContents: boolean) => {
  if (!value) return false;

  const expanded = expandShellPath(value);

  if (file.pathInValue.test(expanded)) return true;

  const target = resolve(cwd, expanded);

  return (
    (dirname(target) === file.directory && file.wholeName.test(basename(target))) ||
    (searchesContents && (target === file.directory || file.directory.startsWith(`${target}/`)))
  );
};

const commandTargetsFile = (file: ProtectedFile, command: string, cwd: string) => {
  const expanded = expandShellPath(command);

  return file.pathInCommand.test(expanded) || mentionsFile(expanded, file, cwd);
};

/** Why this guard stops `command` run in `cwd`, for tools that run a command line without the shell tool. */
export const blockedCommandLine = (command: string, cwd: string, files: ReadonlyArray<ProtectedFile>) => {
  if (targetsProtectedEnv(command) && ENV_COMMAND_PATTERN.test(command)) return SECRETS_MESSAGE;

  const file = files.find((entry) => commandTargetsFile(entry, command, cwd));

  return file === undefined ? undefined : `Do not read ${file.path}`;
};

/** Why this guard stops a typed tool reading the file at `path`. */
export const blockedFilePath = (path: string, cwd: string, files: ReadonlyArray<ProtectedFile>) => {
  if (targetsProtectedEnv(path)) return "Do not read .env files";

  const file = files.find((entry) => valueTargetsFile(entry, path, cwd, false));

  return file === undefined ? undefined : `Do not read ${file.path}`;
};

const toolTargetsProtectedEnv = (
  tool: string,
  args: ReturnType<typeof argRecord>,
) => {
  if (tool === "read") return targetsProtectedEnv(stringArg(args.filePath) || stringArg(args.path));

  if (tool === "grep") return [args.path, args.include].some((value) => targetsProtectedEnv(stringArg(value)));

  if (tool === "glob") return [args.pattern, args.path].some((value) => targetsProtectedEnv(stringArg(value)));

  return false;
};

const isShellTool = (tool: string) => tool === "shell" || tool === "bash";

export default Plugin.define({
  id: "env-protection",
  effect: (context) =>
    Effect.gen(function* () {
      const protectedFiles = yield* loadProtectedFiles;

      yield* context.tool.hook("execute.before", audited(context, "env-protection", (event) =>
        Effect.gen(function* () {
          const args = argRecord(event.input);
          const command = stringArg(args.command);
          const shell = isShellTool(event.tool);

          const envBlocked =
            toolTargetsProtectedEnv(event.tool, args) ||
            (shell && targetsProtectedEnv(command) && ENV_COMMAND_PATTERN.test(command));

          if (envBlocked) {
            return yield* Effect.fail(
              new Tool.Error({ message: shell ? SECRETS_MESSAGE : "Do not read .env files" }),
            );
          }

          const values = shell
            ? [command]
            : event.tool === "read"
              ? [stringArg(args.filePath) || stringArg(args.path)]
              : event.tool === "grep"
                ? [stringArg(args.path), stringArg(args.include)]
                : event.tool === "glob"
                  ? [stringArg(args.path), stringArg(args.pattern)]
                  : [];

          // Plain text only: a pattern tried at every character is slow on a long word such as base64.
          const candidates = shell
            ? protectedFiles.filter((file) => file.nameParts.every((part) => command.includes(part)))
            : protectedFiles;

          if (!candidates.length || !values.some(Boolean)) return;

          const workdir = expandShellPath(shell ? stringArg(args.workdir) : "");

          const needsSession = shell
            ? !isAbsolute(workdir)
            : values.some((value) => value && !isAbsolute(expandShellPath(value)));

          const base = needsSession
            ? (yield* context.session.get({ sessionID: event.sessionID }).pipe(Effect.orDie)).location.directory
            : "/";

          const cwd = resolve(base, workdir);

          const blocked = candidates.find((file) =>
            shell
              ? commandTargetsFile(file, command, cwd)
              : values.some((value) => valueTargetsFile(file, value, cwd, event.tool === "grep")),
          );

          if (blocked) return yield* Effect.fail(new Tool.Error({ message: `Do not read ${blocked.path}` }));
        })),
      );
    }),
});
