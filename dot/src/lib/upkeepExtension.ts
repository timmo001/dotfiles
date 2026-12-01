import { Effect } from "effect";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { Config } from "../services/Config.js";
import { OutputLog } from "../services/OutputLog.js";
import { expandHomePath } from "./paths.js";
import { plural } from "./runSummary.js";
import { done, skip, warn } from "./updateSummary.js";
import type { RecapEntry } from "./updateSummary.js";

/**
 * Register the Upkeep Chromium extension's native messaging host for each
 * browser in `links.extension.user_data_dirs`, through `upkeep extension setup`.
 *
 * @returns Recap entries for the stow summary. Skips quietly when no browsers
 *   are configured or upkeep isn't installed; failures become a warning so the
 *   rest of stow carries on.
 */
export const applyUpkeepExtension = Effect.gen(function* () {
  const config = yield* Config;
  const executor = yield* CommandExecutor;
  const log = yield* OutputLog;

  const userDataDirs = config.gitConfig.links?.extension?.user_data_dirs ?? [];

  if (userDataDirs.length === 0)
    return [skip("Upkeep extension not configured")];

  if (Bun.which("upkeep") === null) return [skip("upkeep not installed")];

  yield* log.section("Upkeep Extension");

  yield* executor.run(
    "upkeep",
    [
      "extension",
      "setup",
      ...userDataDirs.flatMap((dir) => ["--browser-dir", expandHomePath(dir)]),
    ],
    {},
  );

  return [
    done(
      `Set up the Upkeep extension for ${plural(userDataDirs.length, "browser")}`,
    ),
  ];
}).pipe(
  Effect.catch((error) =>
    Effect.gen(function* () {
      const log = yield* OutputLog;

      yield* log.warn(
        `Upkeep extension not set up: ${error.stderr || `${error.command} exited ${error.exitCode}`}`,
      );

      return [warn("Upkeep extension not set up")] satisfies RecapEntry[];
    }),
  ),
  Effect.withSpan("UpkeepExtension.apply"),
);
