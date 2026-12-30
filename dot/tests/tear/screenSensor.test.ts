// Station's TV sensor: whatever the switch, only the old value and the new one
// are published, and nothing on screen is only believed once it lasts. The
// timelines are in the order the units stop and start, with the delays from
// Station's journal as the ranges' middle.
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect, test } from "bun:test";
import { observe } from "../../src/lib/screenSensor.js";
import type {
  ScreenReading,
  ScreenValue,
  SensorState,
} from "../../src/lib/screenSensor.js";

type Change = readonly [at: number, reading: ScreenReading];

/**
 * Feed the changes to the decision as the service does, waking it when it asks,
 * and return what it would publish. A restart keeps only the published value.
 */
const run = (
  value: ScreenValue | undefined,
  changes: readonly Change[],
  restartAt = Infinity,
) => {
  const published: Array<[number, ScreenValue]> = [];
  let state: SensorState = { value };
  let reading: ScreenReading = off;
  let wakeAt: number | undefined;
  let last = value;
  let restart = restartAt;

  const read = (now: number) => {
    const next = observe(state, reading, now);

    state = next.state;
    wakeAt = next.wakeAt;

    if (state.value !== undefined && state.value !== last) {
      last = state.value;
      published.push([now, state.value]);
    }
  };

  const until = (end: number) => {
    for (;;) {
      if (restart < end && restart <= (wakeAt ?? Infinity)) {
        const now = restart;

        restart = Infinity;
        state = { value: last };
        read(now);
      } else if (wakeAt !== undefined && wakeAt < end) read(wakeAt);
      else return;
    }
  };

  for (const [at, change] of changes) {
    until(at);
    reading = change;
    read(at);
  }

  until(Infinity);

  return published;
};

const off: ScreenReading = { screen: "off" };

const login: ScreenReading = { screen: "login" };

const desktop: ScreenReading = { screen: "desktop" };

const game: ScreenReading = { screen: "game" };

const moonlight = (host: string): ScreenReading => ({
  screen: "moonlight",
  host,
});

const READINGS: Record<ScreenValue, ScreenReading> = {
  desktop,
  game_mode: game,
  laptop: moonlight("omarchy-xps.local"),
  other: moonlight("desktop.local"),
  off,
};

const screen = gen.constantFrom(
  "desktop",
  "game_mode",
  "laptop",
  "other",
  "off",
);

const streaming = (value: ScreenValue) =>
  value === "laptop" || value === "other";

/** The changes dot screen makes switching from one screen to another. */
const switching = (
  from: ScreenValue,
  to: ScreenValue,
  stop: number,
  session: number,
) => {
  // A stream's state file is written or removed before the restart.
  const first: Change[] = streaming(to)
    ? [
        [
          0,
          from === "off"
            ? off
            : streaming(from)
              ? READINGS[to]
              : READINGS[from],
        ],
      ]
    : streaming(from)
      ? [[0, login]]
      : [];

  const at = first.length > 0 ? 5 : 0;

  if (to === "off") return { changes: [...first, [at, off] as const], new: at };

  const changes: Change[] =
    from === "off"
      ? [...first, [at, login]]
      : [...first, [at, off], [at + stop, login]];

  // The stream reads as soon as the login manager is up.
  const up = from === "off" ? at + session : at + stop + session;
  const shown = streaming(to) ? (from === "off" ? at + 30 : at + stop) : up;

  if (streaming(to)) changes.pop();

  return { changes: [...changes, [shown, READINGS[to]] as const], new: shown };
};

propTest(
  "a switch publishes only the new screen",
  property(
    screen,
    screen,
    gen.int({ min: 1, max: 10_000 }),
    gen.int({ min: 1, max: 44_000 }),
    gen.int({ min: 0, max: 60_000 }),
    (from, to, stop, session, restartAt) => {
      if (from === to) return;

      const { changes, new: at } = switching(from, to, stop, session);
      const settled = to === "off" ? at + 12_000 : at;

      // Between two streams the new host is read before the restart.
      const expected: Array<[number, ScreenValue]> = [
        [streaming(from) && streaming(to) ? 0 : settled, to],
      ];

      expect(run(from, changes)).toEqual(expected);
      expect(run(from, changes, restartAt).map(([, value]) => value)).toEqual([
        to,
      ]);
    },
  ),
);

test("a switch that fails and falls back shows only where it lands", () => {
  expect(
    run("game_mode", [
      [0, off],
      [2_000, login],
      [15_000, off],
      [15_100, login],
      [44_000, desktop],
    ]),
  ).toEqual([[44_000, "desktop"]]);
});

test("a switch slower than the wait shows off, then the new screen", () => {
  expect(
    run("game_mode", [
      [0, off],
      [4_000, login],
      [70_000, desktop],
    ]),
  ).toEqual([
    [49_000, "off"],
    [70_000, "desktop"],
  ]);
});

test("a real off shows after the login manager stays down", () => {
  expect(run("desktop", [[0, off]])).toEqual([[12_000, "off"]]);
});

test("a login screen that stays shows as off", () => {
  expect(
    run("desktop", [
      [0, off],
      [3_000, login],
    ]),
  ).toEqual([[48_000, "off"]]);
});

test("a login manager that keeps restarting shows as off", () => {
  const changes = Array.from({ length: 40 }, (_, index): Change => [
    index * 5_000,
    index % 2 ? login : off,
  ]);

  expect(run("game_mode", changes)).toEqual([[60_000, "off"]]);
});

test("starting with nothing on screen waits before saying off", () => {
  expect(run(undefined, [[0, off]])).toEqual([[12_000, "off"]]);
});

test("the laptop is known however it's addressed", () => {
  for (const host of [
    "omarchy-xps",
    "omarchy-xps.local",
    "omarchy-xps-2.local",
  ])
    expect(run("off", [[0, moonlight(host)]])).toEqual([[0, "laptop"]]);

  for (const host of ["desktop.local", "omarchy-xpsx.local"])
    expect(run("off", [[0, moonlight(host)]])).toEqual([[0, "other"]]);
});
