import { homedir } from "node:os";
import { dirname, relative, resolve } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Tool } from "@opencode/schema/tool";
import { Effect, FileSystem, Layer, Schema } from "effect";
import { blockedFilePath, loadProtectedFiles, type ProtectedFile } from "../../env-protection";
import { evaluateRules, type PermissionRule } from "./permission-policy";
import { type ClientNamespace, clientTools, commandExists, runCli, tailLines } from "./tool";

const tool = clientTools(Layer.empty);

const MAX_OUTPUT = 2 * 1024 * 1024;

// `-safe` refuses ATTACH, extensions and the functions and commands that reach other files or programs.
// `bun:sqlite` is no substitute: its read-only databases still ATTACH others.
const FLAGS = ["-readonly", "-safe", "-init", "/dev/null", "-bail", "-json", "-cmd", ".timeout 5000", "--"];

const supportsSafeMode = Effect.runSync(
  Effect.cached(
    runCli("sqlite3", ["-safe", "-init", "/dev/null", ":memory:", "select 1"], { timeout: "10 seconds" }).pipe(
      Effect.map((run) => run.exitCode === 0),
      Effect.orElseSucceed(() => false),
    ),
  ),
);

/**
 * Whether the `read` rules deny any of `paths`. Only a deny counts: asking to read a database would prompt for ones
 * the rules merely don't list. Rules name files by an absolute path, one under `~`, or one relative to the project.
 */
export const readDenied = (rules: readonly PermissionRule[], paths: readonly string[], base: string) => {
  const expanded = rules.map((rule) => ({
    ...rule,
    resource: rule.resource.replace(/^(?:~|\$HOME)(?=\/|$)/, homedir()),
  }));

  return paths
    .flatMap((path) => [path, relative(base, path)])
    .some((path) => evaluateRules(expanded, "read", path) === "deny");
};

const Rows = Schema.fromJsonString(Schema.Array(Schema.Unknown));

const query = (database: string, sql: string, maxRows: number, seconds: number) =>
  Effect.gen(function* () {
    const run = yield* runCli("sqlite3", [...FLAGS, database], {
      stdin: sql,
      timeout: `${seconds} seconds`,
      maxOutput: {
        bytes: MAX_OUTPUT,
        message: "The result is over 2 MiB, so nothing was returned. Add a LIMIT or select fewer columns.",
      },
    });

    if (run.exitCode !== 0)
      return yield* Effect.fail(
        new Tool.Error({ message: `sqlite3 exited ${run.exitCode}\n${tailLines(run.stderr || run.stdout)}` }),
      );

    const text = run.stdout.trim();

    const rows =
      text === ""
        ? []
        : yield* Schema.decodeUnknownEffect(Rows)(text).pipe(
            Effect.mapError(
              (error) =>
                new Tool.Error({
                  message: `sqlite3 did not print one JSON result; send one statement per call\n${tailLines(text).slice(-2000)}`,
                  error,
                }),
            ),
          );

    const kept = rows.slice(0, maxRows);

    return { rows: kept, rowCount: kept.length, truncated: kept.length < rows.length, totalRows: rows.length };
  });

export const makeSqliteNamespace = (protectedFiles: Effect.Effect<ReadonlyArray<ProtectedFile>>): ClientNamespace => ({
  kind: "client",
  command: "sqlite",
  description:
    "Read-only SQL on a SQLite database file through sqlite3: SELECT, EXPLAIN and schema reads such as select name, sql from sqlite_schema. It can't write, attach another database or run dot-commands.",
  available: Effect.flatMap(commandExists("sqlite3"), (exists) => (exists ? supportsSafeMode : Effect.succeed(false))),
  tools: [
    tool({
      name: "query",
      description:
        "Run one read-only SQL statement on a SQLite database and return its rows. List tables with select name, sql from sqlite_schema.",
      access: "read",
      pinned: true,
      // Above the largest timeoutSeconds, which is what stops a query.
      timeout: "3 minutes",
      input: Schema.Struct({
        database: Schema.String.annotate({ description: "The database file, absolute or relative to the session's directory" }),
        sql: Schema.NonEmptyString,
        maxRows: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2000 }))).annotate({
          description: "200 by default",
        }),
        timeoutSeconds: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 120 }))).annotate({
          description: "30 by default",
        }),
      }),
      summary: (input) => `sqlite3 -readonly ${input.database} ${JSON.stringify(input.sql)}`,
      plan: (input, context) =>
        Effect.gen(function* () {
          const refuse = (message: string) => Effect.fail(new Tool.Error({ message }));

          if (input.sql.includes("\0") || input.sql.split(/\r?\n|\r/).some((line) => line.trim().startsWith(".")))
            return yield* refuse("Dot-commands aren't run: send SQL only, such as select name, sql from sqlite_schema");

          const named = resolve(context.directory, input.database);
          const fs = yield* FileSystem.FileSystem;

          const path = yield* fs
            .realPath(named)
            .pipe(Effect.mapError((error) => new Tool.Error({ message: `No database at ${named}`, error })));

          const info = yield* fs.stat(path);

          if (info.type !== "File") return yield* refuse(`${path} is not a regular file`);

          const files = yield* protectedFiles;
          const blocked = blockedFilePath(named, context.directory, files) ?? blockedFilePath(path, context.directory, files);

          if (blocked !== undefined) return yield* refuse(blocked);

          return {
            directory: dirname(path),
            reads: [named, path],
            run: query(path, input.sql, input.maxRows ?? 200, input.timeoutSeconds ?? 30),
          };
        }).pipe(Effect.provide(NodeServices.layer)),
      run: () => Effect.fail(new Tool.Error({ message: "query was not planned" })),
    }),
  ],
});

export const sqliteNamespace = makeSqliteNamespace(loadProtectedFiles);
