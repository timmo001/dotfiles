/**
 * @file Blocks direct file access to the repository notes vault.
 */

import { isAbsolute, resolve } from "node:path";
import { Plugin } from "@opencode/plugin/effect";
import { Tool } from "@opencode/schema/tool";
import { Effect } from "effect";
import { runText } from "./lib/process";
import {
  argRecord,
  expandHome,
  stringArg,
  targetIsInsideDirectory,
} from "../lib/guard-paths";
import { audited } from "./lib/permission-audit/record";

const PATH_ARG_TOOLS = new Set(["read", "write", "edit", "grep", "glob", "list"]);

const resolveNotesVaultPath = Effect.gen(function* () {
  const stdout = yield* runText("notes", ["root", "--projects"]).pipe(
    Effect.map((output) => output.trim()),
    Effect.orElseSucceed(() => ""),
  );

  if (stdout) return stdout;

  const root = process.env.NOTES || process.env.DOT_NOTES_DIR || `${process.env.HOME ?? "~"}/Documents/notes`;

  return `${root}/projects`;
});

export default Plugin.define({
  id: "notes-guard",
  effect: (context) =>
    Effect.gen(function* () {
      const vaultPath = yield* resolveNotesVaultPath;
      const expandedVaultPath = expandHome(vaultPath);

      const message = (tool: string) =>
        `Direct '${tool}' access to the notes vault is blocked.\n` +
        `Use the Notes CLI to access the vault at ${expandedVaultPath}.`;

      const inVault = (target: string) =>
        targetIsInsideDirectory(expandedVaultPath, target);

      const block = (tool: string) =>
        Effect.fail(new Tool.Error({ message: message(tool) }));

      yield* context.tool.hook("execute.before", audited(context, "notes-guard", (event) => {
        if (!PATH_ARG_TOOLS.has(event.tool)) return Effect.void;

        const args = argRecord(event.input);

        if (
          [args.filePath, args.path, args.pattern].some((value) =>
            inVault(stringArg(value)),
          )
        ) {
          return block(event.tool);
        }

        if (event.tool !== "glob") return Effect.void;

        // A glob pattern is relative to its path, so a parent folder and a pattern can reach the vault together.
        const path = expandHome(stringArg(args.path));

        const check = (base: string) =>
          inVault(resolve(base, path, expandHome(stringArg(args.pattern))))
            ? block(event.tool)
            : Effect.void;

        // Only a relative path needs the session's folder.
        return isAbsolute(path)
          ? check("/")
          : context.session.get({ sessionID: event.sessionID }).pipe(
              Effect.orDie,
              Effect.flatMap((session) => check(session.location.directory)),
            );
      }));
    }),
});
