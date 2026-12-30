/**
 * Hear systemd units change over D-Bus. systemd only sends these signals while
 * a connected client has called Subscribe, which `gdbus monitor` and
 * `busctl monitor` don't, so this holds its own connection. It never reads a
 * message: anything arriving means a watched unit may have changed.
 */
import { createConnection } from "node:net";
import { Cause, Effect, Queue, Schema, Stream } from "effect";

const SYSTEMD = "org.freedesktop.systemd1";

const DBUS = "org.freedesktop.DBus";

/** The D-Bus connection was refused or closed. */
export class SystemdSignalsError extends Schema.TaggedError<SystemdSignalsError>()(
  "SystemdSignalsError",
  { message: Schema.String },
) {}

const align = (bytes: number[], to: number) => {
  while (bytes.length % to !== 0) bytes.push(0);
};

const uint32 = (bytes: number[], value: number) => {
  align(bytes, 4);

  for (const shift of [0, 8, 16, 24]) bytes.push((value >>> shift) & 0xff);
};

const string = (bytes: number[], value: string) => {
  const encoded = Buffer.from(value);

  uint32(bytes, encoded.length);
  bytes.push(...encoded, 0);
};

/** A little-endian method call, with at most one string argument. */
const methodCall = (
  serial: number,
  destination: string,
  path: string,
  iface: string,
  member: string,
  argument?: string,
) => {
  const body: number[] = [];

  if (argument !== undefined) string(body, argument);

  // Header field codes and their types, from the D-Bus specification.
  const fields: ReadonlyArray<readonly [number, "o" | "s", string]> = [
    [1, "o", path],
    [2, "s", iface],
    [3, "s", member],
    [6, "s", destination],
  ];

  const header: number[] = [0x6c, 1, 0, 1];

  uint32(header, body.length);
  uint32(header, serial);
  uint32(header, 0);

  const start = header.length;

  for (const [code, type, value] of fields) {
    align(header, 8);
    header.push(code, 1, type.charCodeAt(0), 0);
    string(header, value);
  }

  if (argument !== undefined) {
    align(header, 8);
    // The body's signature, "s".
    header.push(8, 1, "g".charCodeAt(0), 0, 1, "s".charCodeAt(0), 0);
  }

  const length = header.length - start;

  for (const [index, shift] of [0, 8, 16, 24].entries())
    header[12 + index] = (length >>> shift) & 0xff;

  align(header, 8);

  return Buffer.from([...header, ...body]);
};

const unitPath = (unit: string) =>
  `/org/freedesktop/systemd1/unit/${unit.replace(
    /[^A-Za-z0-9]/g,
    (character) => `_${character.charCodeAt(0).toString(16).padStart(2, "0")}`,
  )}`;

/**
 * An element whenever one of the units changes on the bus at `socketPath`, and
 * once as soon as the subscription is in place. Fails when the bus goes away.
 */
export const systemdUnitChanges = (
  socketPath: string,
  units: readonly string[],
): Stream.Stream<void, SystemdSignalsError> =>
  Stream.callback<void, SystemdSignalsError>(
    (queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const socket = createConnection({ path: socketPath });
          let authenticated = false;

          const fail = (message: string) =>
            Queue.failCauseUnsafe(
              queue,
              Cause.fail(new SystemdSignalsError({ message })),
            );

          socket.on("connect", () => {
            const uid = Buffer.from(String(process.getuid?.() ?? 0));

            socket.write(`\0AUTH EXTERNAL ${uid.toString("hex")}\r\n`);
          });

          socket.on("data", (data) => {
            if (authenticated) {
              Queue.offerUnsafe(queue, undefined);

              return;
            }

            if (!data.toString().startsWith("OK ")) {
              fail(`D-Bus refused the connection on ${socketPath}`);

              return;
            }

            authenticated = true;
            socket.write("BEGIN\r\n");

            let serial = 1;

            const call = (
              destination: string,
              path: string,
              iface: string,
              member: string,
              argument?: string,
            ) =>
              socket.write(
                methodCall(
                  serial++,
                  destination,
                  path,
                  iface,
                  member,
                  argument,
                ),
              );

            call(DBUS, "/org/freedesktop/DBus", DBUS, "Hello");

            for (const unit of units)
              call(
                DBUS,
                "/org/freedesktop/DBus",
                DBUS,
                "AddMatch",
                `type='signal',sender='${SYSTEMD}',path='${unitPath(unit)}'`,
              );

            call(
              SYSTEMD,
              "/org/freedesktop/systemd1",
              `${SYSTEMD}.Manager`,
              "Subscribe",
            );
          });

          socket.on("error", (error) => fail(error.message));
          socket.on("close", () => fail(`D-Bus closed ${socketPath}`));

          return socket;
        }),
        (socket) =>
          Effect.sync(() => {
            socket.removeAllListeners("close");
            socket.destroy();
          }),
      ),
    { bufferSize: 1, strategy: "sliding" },
  );
