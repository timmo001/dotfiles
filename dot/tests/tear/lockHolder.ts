/**
 * A process that takes the workspace mutation lock at the path in argv[2],
 * prints `held` or `busy`, and holds it until its stdin closes. The lock model
 * runs several of these at once.
 */
import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { acquireWorkspaceMutationLock } from "../../src/lib/workspaceMutationLock.js";

const path = process.argv[2];

if (!path) throw new Error("Usage: lockHolder.ts <lock path>");

const stdinClosed = Effect.promise(
  () =>
    new Promise<void>((resolve) => {
      process.stdin.on("end", resolve);
      process.stdin.resume();
    }),
);

const program = acquireWorkspaceMutationLock((message) => message, path).pipe(
  Effect.andThen(Effect.sync(() => console.log("held"))),
  Effect.andThen(stdinClosed),
  Effect.scoped,
  Effect.catch(() => Effect.sync(() => console.log("busy"))),
);

await Effect.runPromise(program.pipe(Effect.provide(NodeServices.layer)));
