/**
 * @file Doctor check for SMART monitoring: smartmontools should be installed,
 * and smartd running with the dotfiles' config and alert script.
 */
import { Effect } from "effect";
import { smartdCurrent, smartdInstalled } from "../../lib/smartd.js";
import type { CheckResult } from "../types.js";

/** Check smartd watches the drives. */
export const checkSmartd = Effect.gen(function* () {
  if (!(yield* smartdInstalled()))
    return [
      {
        severity: "warn",
        message: "smartmontools isn't installed, so no drive is monitored",
        detail: "Run dot up packages, then dot up and tick System",
      },
    ] satisfies CheckResult[];

  return [
    (yield* smartdCurrent())
      ? { severity: "ok", message: "SMART monitoring is on" }
      : {
          severity: "warn",
          message: "smartd is off or its config is out of date",
          detail: "Run dot up and tick System, or rerun dot init",
        },
  ] satisfies CheckResult[];
}).pipe(Effect.withSpan("Doctor.smartd"));
