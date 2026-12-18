import { Effect, Schema } from "effect";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { OutputLog } from "../services/OutputLog.js";

class HerdrServerError extends Schema.TaggedError<HerdrServerError>()(
  "HerdrServerError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

const reportError = Effect.fn("HerdrServer.reportError")(function* (error: {
  readonly message: string;
}) {
  const output = yield* OutputLog;
  yield* output.error(error.message);
  process.exitCode = 1;
});

const requireHc = Effect.suspend(() =>
  Bun.which("hc") === null
    ? Effect.fail(new HerdrServerError({ message: "Missing command: hc." }))
    : Effect.void,
);

/** Start the `herdr-core` server through `hc server start`. */
export const herdrStart = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const output = yield* OutputLog;

  yield* requireHc;

  const stdout = yield* executor.run("hc", ["server", "start"]).pipe(
    Effect.mapError(
      (error) =>
        new HerdrServerError({
          message: error.stderr || "hc server start failed.",
        }),
    ),
  );

  yield* output.info(stdout.trim() || "herdr-core started.");
}).pipe(
  Effect.withSpan("HerdrServer.start"),
  Effect.catchTag("HerdrServerError", reportError),
);

/** Stop or restart `herdr-core` through `hc server stop|restart`, or check status with `--check`. */
export const herdrServerAction = Effect.fn("herdrServerAction")(
  function* (action: "stop" | "restart", options: { readonly check: boolean }) {
    const executor = yield* CommandExecutor;
    const output = yield* OutputLog;

    yield* requireHc;

    if (options.check) {
      const status = yield* executor.run("hc", ["server", "status"]).pipe(
        Effect.mapError(
          (error) =>
            new HerdrServerError({
              message: error.stderr || "hc server status failed.",
            }),
        ),
      );

      yield* output.info(status.trim() || `herdr-core is ready to ${action}.`);

      return;
    }

    const stdout = yield* executor.run("hc", ["server", action]).pipe(
      Effect.mapError(
        (error) =>
          new HerdrServerError({
            message: error.stderr || `hc server ${action} failed.`,
          }),
      ),
    );

    yield* output.info(
      stdout.trim() ||
        (action === "restart"
          ? "herdr-core restarted."
          : "herdr-core stopped."),
    );
  },
  (effect) => effect.pipe(Effect.catchTag("HerdrServerError", reportError)),
);
