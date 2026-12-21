import { Effect } from "effect";
import { pushAppWrittenChanges } from "../lib/appWrittenPush.js";
import { Config } from "../services/Config.js";
import { OutputLog } from "../services/OutputLog.js";

/** Push the real settings changes in the private repository's app-written files. */
export const appWrittenPush = Effect.gen(function* () {
  const config = yield* Config;
  const log = yield* OutputLog;

  if (!config.privateDotfiles) {
    yield* log.info(`No private dotfiles to push: ${config.privateReason}`);

    return;
  }

  yield* pushAppWrittenChanges(config.privateDotfiles);
}).pipe(Effect.withSpan("AppWritten.pushCommand"));
