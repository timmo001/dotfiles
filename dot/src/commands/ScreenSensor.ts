/**
 * The Home Assistant sensor for Station's TV, run by
 * dot-screen-sensor.service: MQTT discovery published through ha-bridge,
 * following systemd's D-Bus signals and the Moonlight state file.
 */
import { basename, join } from "node:path";
import { BridgeClient, resolveSocketPath } from "@timmo001/effect-ha-bridge";
import {
  Cause,
  Clock,
  Deferred,
  Effect,
  FileSystem,
  Option,
  Queue,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { observe, SCREEN_VALUES } from "../lib/screenSensor.js";
import type {
  ScreenReading,
  ScreenValue,
  SensorState,
} from "../lib/screenSensor.js";
import { systemdUnitChanges } from "../lib/systemdSignals.js";
import {
  LOGIN_MANAGER,
  MOONLIGHT_STATE,
  onScreen,
  readMoonlightState,
  RUNTIME_DIR,
} from "./Screen.js";

/** The sensor's object id, unique id and MQTT topic names. */
const SENSOR_ID = "station_tv_screen";

/** Home Assistant calls the sensor unavailable this long after the last state. */
const EXPIRE_AFTER_SECONDS = 180;

/** How often everything is published again, so it outlives one missed publish. */
const HEARTBEAT = "60 seconds";

/** How long a failed publish, or a lost ha-bridge, waits before trying again. */
const RETRY = "5 seconds";

const PUBLISH_TIMEOUT = "10 seconds";

const log = (line: string) =>
  Effect.sync(() => process.stdout.write(`${line}\n`));

class BridgeStoppedError extends Schema.TaggedError<BridgeStoppedError>()(
  "BridgeStoppedError",
  { message: Schema.String },
) {}

/**
 * ha-bridge interrupts the calls it's running as it stops, and that arrives as
 * the call's own exit, so fail as for any other lost bridge. Interrupting this
 * fiber ourselves skips the handler, so stopping still stops.
 */
const failIfBridgeStopped = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  call.pipe(
    Effect.catchCauseIf(Cause.hasInterruptsOnly, () =>
      Effect.fail(new BridgeStoppedError({ message: "ha-bridge stopped" })),
    ),
  );

const readScreen = Effect.gen(function* () {
  const screen = yield* onScreen;

  if (screen !== "moonlight") return { screen } satisfies ScreenReading;

  return Option.match(yield* readMoonlightState, {
    onNone: (): ScreenReading => ({ screen: "login" }),
    onSome: ({ host }): ScreenReading => ({ screen, host }),
  });
}).pipe(Effect.withSpan("ScreenSensor.readScreen"));

/** An element whenever the Moonlight state file is written or removed. */
const moonlightStateChanges = Stream.unwrap(
  Effect.map(FileSystem.FileSystem, (fs) =>
    fs
      .watch(RUNTIME_DIR)
      .pipe(
        Stream.filter(
          (event) => basename(event.path) === basename(MOONLIGHT_STATE),
        ),
      ),
  ),
);

const screenChanges = systemdUnitChanges("/run/dbus/system_bus_socket", [
  LOGIN_MANAGER,
]).pipe(
  Stream.merge(
    systemdUnitChanges(join(RUNTIME_DIR, "bus"), [
      "gamescope-session.target",
      "plasma-workspace.target",
    ]),
  ),
  Stream.merge(moonlightStateChanges),
);

/**
 * Publish Station's TV as a Home Assistant sensor until stopped, then mark it
 * unavailable. `remove` takes the sensor out of Home Assistant instead. Another
 * `id` makes a throwaway sensor, to try the service beside the real one.
 */
export const screenSensor = Effect.fn("Screen.sensor")(function* ({
  id = SENSOR_ID,
  remove,
}: {
  readonly id?: string | undefined;
  readonly remove: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const socketPath = yield* resolveSocketPath(Option.none());
  const discoveryTopic = `homeassistant/sensor/${id}/config`;
  const stateTopic = `dot/${id}/state`;
  const availabilityTopic = `dot/${id}/availability`;
  /** The last value, so a restart mid-switch holds it. Cleared at boot. */
  const savedFile = join(RUNTIME_DIR, `dot-screen-sensor-${id}`);

  const discovery = JSON.stringify({
    name: id === SENSOR_ID ? "Station TV screen" : `TEST ${id} (delete me)`,
    unique_id: id,
    default_entity_id: `sensor.${id}`,
    device_class: "enum",
    options: SCREEN_VALUES,
    icon: "mdi:television",
    state_topic: stateTopic,
    availability_topic: availabilityTopic,
    expire_after: EXPIRE_AFTER_SECONDS,
  });

  yield* Effect.gen(function* () {
    const client = yield* BridgeClient;

    const publish = (topic: string, payload: string) =>
      client
        .CallAction({
          action: "mqtt.publish",
          data: { topic, payload, retain: true, qos: 1 },
        })
        .pipe(Effect.timeout(PUBLISH_TIMEOUT), failIfBridgeStopped);

    if (remove) {
      for (const topic of [discoveryTopic, stateTopic, availabilityTopic])
        yield* publish(topic, "");

      yield* fs.remove(savedFile, { force: true });
      yield* log(`Removed sensor.${id} from Home Assistant`);

      return;
    }

    const stop = yield* Deferred.make<void>();
    const onSignal = () => Deferred.doneUnsafe(stop, Effect.void);

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        process.on("SIGINT", onSignal);
        process.on("SIGTERM", onSignal);
        process.on("SIGHUP", onSignal);
      }),
      () =>
        Effect.sync(() => {
          process.off("SIGINT", onSignal);
          process.off("SIGTERM", onSignal);
          process.off("SIGHUP", onSignal);
        }),
    );

    const saved = (yield* fs
      .readFileString(savedFile)
      .pipe(Effect.orElseSucceed(() => ""))).trim();

    let state: SensorState = {
      value: SCREEN_VALUES.find((value) => value === saved),
    };

    const changed = yield* Queue.sliding<void>(1);
    const due = yield* Queue.sliding<void>(1);

    /** Read the screen on every change, and again when a held value runs out. */
    const decide = Effect.gen(function* () {
      let published: ScreenValue | undefined;

      while (true) {
        const reading = yield* readScreen;
        const next = observe(state, reading, yield* Clock.currentTimeMillis);

        state = next.state;

        if (state.value !== undefined && state.value !== published) {
          published = state.value;
          yield* log(`sensor.${id}: ${published}`);
          yield* fs.writeFileString(savedFile, `${published}\n`);
          yield* Queue.offer(due, undefined);
        }

        const take = Queue.take(changed);

        yield* next.wakeAt === undefined
          ? take
          : take.pipe(
              Effect.timeoutOption(
                Math.max(0, next.wakeAt - (yield* Clock.currentTimeMillis)),
              ),
            );
      }
    });

    /** Publish on a change, on each heartbeat, and until it works. */
    const send = Effect.gen(function* () {
      let failing = false;

      while (true) {
        yield* Queue.take(due).pipe(Effect.timeoutOption(HEARTBEAT));

        const { value } = state;

        if (value === undefined) continue;

        yield* Effect.gen(function* () {
          yield* publish(discoveryTopic, discovery);
          yield* publish(stateTopic, value);
          yield* publish(availabilityTopic, "online");

          if (failing) yield* log("Publishing again");

          failing = false;
        }).pipe(
          Effect.catch((error) =>
            Effect.gen(function* () {
              if (!failing)
                yield* log(
                  `[WARN] Couldn't publish, trying again: ${error.message}`,
                );

              failing = true;
              yield* Effect.sleep(RETRY);
              yield* Queue.offer(due, undefined);
            }),
          ),
        );
      }
    });

    // ha-bridge resubscribes and sends the result again after it reconnects to
    // Home Assistant, and this stream ends when ha-bridge itself restarts, so a
    // result that isn't our value means the sensor needs publishing again.
    const check = client
      .WatchTemplate({ template: `{{ states('sensor.${id}') }}` })
      .pipe(
        Stream.runForEach((update) =>
          "result" in update && update.result !== state.value
            ? Effect.sleep("1 second").pipe(
                Effect.andThen(Queue.offer(due, undefined)),
              )
            : Effect.void,
        ),
        failIfBridgeStopped,
        Effect.ignore,
        Effect.repeat(Schedule.spaced(RETRY)),
      );

    const follow = screenChanges.pipe(
      Stream.runForEach(() => Queue.offer(changed, undefined)),
    );

    yield* Effect.raceFirst(
      Effect.all([follow, decide, send, check], {
        concurrency: "unbounded",
        discard: true,
      }),
      Deferred.await(stop),
    );

    yield* publish(availabilityTopic, "offline").pipe(
      Effect.timeout("3 seconds"),
      Effect.catch((error) =>
        log(`[WARN] Couldn't mark it unavailable: ${error.message}`),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(BridgeClient.layer(socketPath)));
});
