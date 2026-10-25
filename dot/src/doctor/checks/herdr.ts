import { Effect } from "effect";
import { CommandExecutor } from "../../services/CommandExecutor.js";
import type { CheckResult } from "../types.js";

/** Verify `herdr-core` (`hc`) is installed and its server is running. */
export const checkHerdr = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const results: CheckResult[] = [];

  if ((yield* executor.exitCode("which", ["hc"])) !== 0) {
    results.push({
      severity: "warn",
      message: "herdr-core (hc) is missing",
      detail: "Run mise install http:herdr-core",
    });

    return results;
  }

  const version = (yield* executor
    .run("hc", ["--version"])
    .pipe(Effect.orElseSucceed(() => ""))).trim();

  results.push({
    severity: "ok",
    message: version
      ? `herdr-core is installed (${version})`
      : "herdr-core is installed",
  });

  const serverOk = (yield* executor.exitCode("hc", ["server", "status"])) === 0;

  results.push(
    serverOk
      ? { severity: "ok", message: "herdr-core server is reachable" }
      : {
          severity: "warn",
          message: "herdr-core server is not running",
          detail: "Run dot herdr start",
        },
  );

  return results;
});
