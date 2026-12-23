/**
 * @file `dot up health`: read the results of the checks that already run, and
 * report what's newly failing. It looks at the registered services listed in
 * `~/.config/dot/health.yml`, their backups' last success, smartd's alerts,
 * btrfs scrub errors and `dot doctor`'s errors. It runs nothing slow and fixes
 * nothing.
 */

import { Clock, Duration, Effect, FileSystem, Option, Schema } from "effect";
import { basename, join } from "path";
import { query } from "../lib/boundedQuery.js";
import { btrfsScrubProblems } from "../lib/btrfsScrub.js";
import { recordChecks, type FailingCheck } from "../lib/checkState.js";
import { CONFIG_DIR } from "../lib/paths.js";
import { smartdInstalled, SMARTD_TAG, SMARTD_UNIT } from "../lib/smartd.js";
import { Config } from "../services/Config.js";
import { readDoctorResult } from "./Doctor.js";
import {
  CHECK_EVERY,
  currentReport,
  expandDescriptorPath,
  lastResume,
  readCheckCache,
  readRegisteredServices,
  readReportedStatusFile,
} from "./Services.js";

/** Which registered services this machine watches. */
const CONFIG_FILE = join(CONFIG_DIR, "dot", "health.yml");

/** How long a desktop or laptop must be awake before backups can be late. */
const SETTLE = Duration.minutes(30);

/** How long smartd's alerts count, as it repeats them daily while they last. */
const SMART_WINDOW = "-48h";

/** Seconds a systemctl or journalctl query may take. */
const QUERY_TIMEOUT = 10;

const HealthConfig = Schema.Struct({
  /** Service ids to watch, as glob patterns. */
  services: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Service ids to leave out, as glob patterns. */
  exclude: Schema.optionalKey(Schema.Array(Schema.String)),
});

const Item = Schema.Struct({
  id: Schema.String,
  unit: Schema.String,
  label: Schema.String,
  kind: Schema.String,
  health: Schema.String,
  summary: Schema.String,
});

const decodeItem = Schema.decodeUnknownOption(Item);

/** What one part of the check found. */
interface Findings {
  readonly failing: FailingCheck[];
  /** Keys that couldn't be judged this time, which keep their state. */
  readonly unchecked: Set<string>;
}

const readConfig = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  if (!(yield* fs.exists(CONFIG_FILE))) return {};

  return yield* fs.readFileString(CONFIG_FILE).pipe(
    Effect.flatMap((text) => Effect.try(() => Bun.YAML.parse(text))),
    Effect.flatMap((parsed) =>
      Schema.decodeUnknownEffect(HealthConfig)(parsed, {
        onExcessProperty: "error",
      }),
    ),
  );
}).pipe(Effect.withSpan("HealthStage.readConfig"));

const ago = (milliseconds: number) =>
  Duration.format(Duration.minutes(Math.floor(milliseconds / 60_000)));

/**
 * The watched services that are failed, stale, stopped or not installed,
 * backups older than their `staleAfter`, and checks the dot daemon stopped
 * running.
 */
const serviceFindings = Effect.fn("HealthStage.services")(function* (
  findings: Findings,
) {
  const config = yield* readConfig;
  const include = (config.services ?? []).map((glob) => new Bun.Glob(glob));
  const exclude = (config.exclude ?? []).map((glob) => new Bun.Glob(glob));

  if (include.length === 0) return;

  const watched = (id: string) =>
    include.some((glob) => glob.match(id)) &&
    !exclude.some((glob) => glob.match(id));

  const { failing, unchecked } = findings;
  const { registered, checks, errors } = yield* readRegisteredServices;
  const now = yield* Clock.currentTimeMillis;
  const omarchy = (yield* Config).omarchy.enabled;

  // A desktop or laptop just woken hasn't had a chance to back up yet
  const settled =
    !omarchy || now - ((yield* lastResume) ?? 0) >= Duration.toMillis(SETTLE);

  for (const { file, message } of errors)
    failing.push({
      key: `services:${basename(file)}`,
      message: `${file} can't be read: ${message}`,
    });

  // Before the report, which runs any check that's overdue
  if (!settled) unchecked.add("daemon:stale");
  else
    for (const { id, descriptor } of checks) {
      if (!watched(id)) continue;

      const cache = yield* readCheckCache(id);
      const every = Duration.toMillis(descriptor.check.every ?? CHECK_EVERY);

      if (cache && now - cache.ran > 2 * every + Duration.toMillis(SETTLE)) {
        failing.push({
          key: "daemon:stale",
          message: `dot-daemon isn't running checks: ${descriptor.label ?? id} last ran ${ago(now - cache.ran)} ago`,
        });
        break;
      }
    }

  const report = yield* currentReport;

  for (const item of report.services.flatMap((entry) =>
    Option.toArray(decodeItem(entry)),
  )) {
    if (!watched(item.id)) continue;

    const key = `service:${item.id}`;
    const unit = item.kind !== "check";

    if (item.health === "ok" || item.health === "warning") continue;

    if (
      item.health === "failed" ||
      (item.health === "stale" && settled) ||
      (unit && (item.health === "inactive" || item.health === "missing"))
    )
      failing.push({
        key,
        message: `${item.label}: ${item.summary} (dot services ${unit ? `logs ${item.unit}` : `act ${item.id} logs`})`,
      });
    // Running, degraded and paused say nothing either way
    else unchecked.add(key);
  }

  for (const { id, descriptor } of registered) {
    if (!watched(id) || !descriptor.status || !descriptor.staleAfter) continue;

    const key = `backup:${id}`;

    const status = Option.getOrUndefined(
      yield* readReportedStatusFile(
        expandDescriptorPath(descriptor.status.file),
      ),
    );

    if (!settled || !status) {
      unchecked.add(key);
      continue;
    }

    const label = descriptor.label ?? id;

    if (status.lastBackup === undefined) {
      if (status.summary.startsWith("Skipped"))
        failing.push({
          key,
          message: `${label}: no successful backup on record (${status.summary})`,
        });
    } else if (
      now - status.lastBackup >
      Duration.toMillis(descriptor.staleAfter)
    )
      failing.push({
        key,
        message: `${label}: last backed up ${ago(now - status.lastBackup)} ago, more than ${Duration.format(descriptor.staleAfter)}`,
      });
  }
});

/** smartd not running, and what it alerted about lately. */
const smartFindings = Effect.fn("HealthStage.smart")(function* (
  findings: Findings,
) {
  if (yield* smartdInstalled()) {
    const [enabled, active] = yield* Effect.all([
      query("systemctl", ["is-enabled", "--quiet", SMARTD_UNIT], QUERY_TIMEOUT),
      query("systemctl", ["is-active", "--quiet", SMARTD_UNIT], QUERY_TIMEOUT),
    ]);

    if (enabled.code === 0 && active.code !== 0)
      findings.failing.push({
        key: "smartd:stopped",
        message: `${SMARTD_UNIT} isn't running, so no drive is monitored`,
      });
  }

  const alerts = yield* query(
    "journalctl",
    [
      `--identifier=${SMARTD_TAG}`,
      `--since=${SMART_WINDOW}`,
      "--output=cat",
      "--no-pager",
    ],
    QUERY_TIMEOUT,
  );

  // The newest alert of each drive and kind
  const latest = new Map<string, string>();

  for (const line of alerts.stdout.split("\n")) {
    const match = /^(\/\S+) (\w+): /.exec(line);

    // EmailTest is a `smartd -M test` alert, not a fault
    if (match && match[2] !== "EmailTest")
      latest.set(`smart:${match[1]}:${match[2]}`, line);
  }

  for (const [key, line] of latest)
    findings.failing.push({ key, message: `SMART alert on ${line}` });
});

/** The errors the last `dot doctor` found. */
const doctorFindings = Effect.fn("HealthStage.doctor")(function* (
  findings: Findings,
) {
  const result = Option.getOrUndefined(yield* readDoctorResult());

  for (const { section, message } of result?.errors ?? [])
    findings.failing.push({
      // Without its numbers, so a changing figure isn't a new error
      key: `doctor:${section}:${message.replace(/\d+(\.\d+)?/g, "N")}`,
      message: `dot doctor, ${section}: ${message}`,
    });
});

/** Run every health check and report the newly failing ones. */
export const healthStage = Effect.gen(function* () {
  const findings: Findings = { failing: [], unchecked: new Set() };

  yield* serviceFindings(findings);
  yield* smartFindings(findings);
  findings.failing.push(...(yield* btrfsScrubProblems()));
  yield* doctorFindings(findings);

  const stateFile = join((yield* Config).stateDir, "health.json");

  return {
    actions: yield* recordChecks(stateFile, "dot-health", {
      failing: findings.failing,
      unchecked: (key) => findings.unchecked.has(key),
    }),
  };
}).pipe(Effect.withSpan("UpStage.health"));
