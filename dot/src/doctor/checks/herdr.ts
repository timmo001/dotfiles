import { Effect } from "effect";
import { CommandExecutor } from "../../services/CommandExecutor.js";
import type { CheckResult } from "../types.js";

/** Verify `herdr-app` and `herdr-core` (`hc`) are installed and healthy. */
export const checkHerdr = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const results: CheckResult[] = [];

  if ((yield* executor.exitCode("which", ["hc"])) !== 0) {
    results.push({
      severity: "warn",
      message: "herdr-core (hc) is missing",
      detail: "Install herdr-core (pacman -S herdr-app)",
    });
  } else {
    const version = (yield* executor
      .run("hc", ["--version"])
      .pipe(Effect.orElseSucceed(() => ""))).trim();

    results.push({
      severity: "ok",
      message: version
        ? `herdr-core is installed (${version})`
        : "herdr-core is installed",
    });

    const serverOk =
      (yield* executor.exitCode("hc", ["server", "status"])) === 0;

    results.push(
      serverOk
        ? { severity: "ok", message: "herdr-core server is reachable" }
        : {
            severity: "warn",
            message: "herdr-core server is not running",
            detail: "Run hc server start or open herdr-app",
          },
    );
  }

  if ((yield* executor.exitCode("which", ["herdr-app"])) !== 0) {
    results.push({
      severity: "warn",
      message: "herdr-app is missing",
      detail: "Install herdr-app from pacman",
    });
  } else {
    const appVersion = (yield* executor
      .run("herdr-app", ["--version"])
      .pipe(Effect.orElseSucceed(() => ""))).trim();

    results.push({
      severity: "ok",
      message: appVersion
        ? `herdr-app is installed (${appVersion})`
        : "herdr-app is installed",
    });
  }

  return results;
});
