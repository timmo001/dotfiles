/**
 * What the TV sensor shows, decided from what dot reads off the screen and the
 * time, with nothing of systemd or Home Assistant in it.
 *
 * Every switch restarts the login manager, so the screen reads as off and then
 * as the login screen on the way. The last value is held through that.
 */

/** A value of Station's TV sensor. */
export type ScreenValue = "desktop" | "game_mode" | "laptop" | "other" | "off";

/** The sensor's options. */
export const SCREEN_VALUES: readonly ScreenValue[] = [
  "desktop",
  "game_mode",
  "laptop",
  "other",
  "off",
];

/** What's on screen now: the login manager is down, at the login screen, or busy. */
export type ScreenReading =
  | { readonly screen: "game" }
  | { readonly screen: "desktop" }
  | { readonly screen: "off" }
  | { readonly screen: "login" }
  | { readonly screen: "moonlight"; readonly host: string };

/**
 * How long the login manager stays down before it's really off. It has 10
 * seconds to stop (TimeoutStopSec) before the next one starts.
 */
export const OFF_SETTLE_MS = 12_000;

/**
 * How long the login screen lasts before it counts as off. The slowest switch
 * in Station's journal, gaming mode to the desktop, took 30 seconds.
 */
export const LOGIN_SETTLE_MS = 45_000;

/** The longest a value is held, however the login manager comes and goes. */
export const HOLD_LIMIT_MS = 60_000;

/** The sensor's value, and the wait while nothing is on screen. */
export interface SensorState {
  /** Unknown only when the service started with nothing on screen. */
  readonly value?: ScreenValue;
  /** Set while nothing is on screen and that isn't believed yet. */
  readonly holding?: {
    /** When the screen was lost. */
    readonly since: number;
    /** What it reads as now, and since when. */
    readonly empty: "off" | "login";
    readonly emptySince: number;
  };
}

/** A state, and when to read the screen again if nothing changes first. */
export interface Observation {
  readonly state: SensorState;
  readonly wakeAt?: number;
}

/** The laptop's host name, however it's addressed (.local, or renamed by Avahi). */
const LAPTOP_HOST = /^omarchy-xps(-\d+)?(\.|$)/i;

const shown = (
  reading: Exclude<ScreenReading, { readonly screen: "off" | "login" }>,
): ScreenValue => {
  if (reading.screen === "game") return "game_mode";

  if (reading.screen === "desktop") return "desktop";

  return LAPTOP_HOST.test(reading.host) ? "laptop" : "other";
};

/** The sensor's next state after reading the screen at `now`. */
export const observe = (
  state: SensorState,
  reading: ScreenReading,
  now: number,
): Observation => {
  if (reading.screen !== "off" && reading.screen !== "login")
    return { state: { value: shown(reading) } };

  if (state.value === "off") return { state: { value: "off" } };

  const holding = {
    since: state.holding?.since ?? now,
    empty: reading.screen,
    emptySince:
      state.holding?.empty === reading.screen ? state.holding.emptySince : now,
  };

  const wakeAt = Math.min(
    holding.emptySince +
      (holding.empty === "off" ? OFF_SETTLE_MS : LOGIN_SETTLE_MS),
    holding.since + HOLD_LIMIT_MS,
  );

  if (now >= wakeAt) return { state: { value: "off" } };

  return { state: { value: state.value, holding }, wakeAt };
};
