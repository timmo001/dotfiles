/**
 * Model test for the session queue's remote moves in
 * dot/src/lib/sessionQueue.ts: upload, claim, release, finish and remove, up
 * to two at once from two machines. A stand-in `ssh` runs the real remote
 * scripts locally against a temporary queue folder. Invariant: every uploaded
 * entry is in exactly one place, and never left in `incoming/`.
 *
 *   bunx tear test tests/tear/sessionQueue.tear.ts --runs 30
 */
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  claim,
  finish,
  listPending,
  release,
  remove,
  upload,
  type QueueMeta,
  type SessionQueue,
} from "../../src/lib/sessionQueue.js";
import { CommandExecutor } from "../../src/services/CommandExecutor.js";

type Entry = "e1" | "e2";

type Machine = "m1" | "m2";

const ENTRIES: readonly Entry[] = ["e1", "e2"];

const MACHINES: readonly Machine[] = ["m1", "m2"];

type Act =
  | { readonly op: "upload"; readonly id: Entry }
  | {
      readonly op: "claim" | "release" | "finish";
      readonly id: Entry;
      readonly host: Machine;
    }
  | { readonly op: "remove"; readonly id: Entry }
  | { readonly op: "list" };

type Reply =
  | { readonly ok: true; readonly pending?: readonly string[] }
  | { readonly ok: false; readonly message: string };

interface Snap {
  /** Where each entry is, relative to the queue folder. */
  readonly places: Readonly<Record<Entry, readonly string[]>>;
}

interface State {
  /** Entries sent for upload; the queue alone can't say an entry was lost. */
  uploaded: Entry[];
}

interface Queue {
  readonly queue: SessionQueue;
  /** Folder holding each entry's `<id>/meta.json` to upload. */
  readonly outbox: string;
}

// A stand-in ssh that runs the remote command locally.
const bin = mkdtempSync(join(tmpdir(), "tear-ssh-"));

writeFileSync(
  join(bin, "ssh"),
  '#!/bin/sh\nfor last; do :; done\nexec sh -c "$last"\n',
);

chmodSync(join(bin, "ssh"), 0o755);

process.env.PATH = `${bin}:${process.env.PATH ?? ""}`;

const layer = CommandExecutor.layer.pipe(Layer.provide(NodeServices.layer));

const run = (
  effect: Effect.Effect<unknown, { readonly message: string }, CommandExecutor>,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.map((value): Reply =>
        Array.isArray(value) ? { ok: true, pending: value } : { ok: true },
      ),
      Effect.catch((error) =>
        Effect.succeed<Reply>({ ok: false, message: error.message }),
      ),
      Effect.provide(layer),
    ),
  );

const meta = (id: Entry): QueueMeta => ({
  version: 1,
  id,
  sessionId: `ses_${id}`,
  sessions: [`ses_${id}`],
  title: null,
  host: "sender",
  sentAt: "2026-12-13T00:00:00.000Z",
  opencodeVersion: "2.5.1",
  directory: "/tmp",
  busy: false,
  repository: null,
  herdr: null,
  patch: null,
});

const placesOf = (root: string, id: Entry) => {
  const found: string[] = [];

  for (const folder of ["incoming", "pending", "done", "removed"])
    if (existsSync(join(root, folder, id))) found.push(folder);

  const claimed = join(root, "claimed");

  if (existsSync(claimed))
    for (const machine of readdirSync(claimed))
      if (existsSync(join(claimed, machine, id)))
        found.push(`claimed/${machine}`);

  return found;
};

const queueHost = host<Queue, Act, Reply, Snap>({
  open: () => {
    const root = mkdtempSync(join(tmpdir(), "tear-queue-"));
    const outbox = join(root, "outbox");
    const queue = join(root, "queue");

    mkdirSync(join(queue, "pending"), { recursive: true });

    for (const id of ENTRIES) {
      mkdirSync(join(outbox, id), { recursive: true });
      writeFileSync(join(outbox, id, "meta.json"), JSON.stringify(meta(id)));
    }

    return { queue: { ssh: "box", path: queue }, outbox };
  },
  act: (app, a) => {
    switch (a.op) {
      case "upload":
        return run(upload(app.queue, app.outbox, a.id));
      case "claim":
        return run(claim(app.queue, a.id, a.host));
      case "release":
        return run(release(app.queue, a.id, a.host));
      case "finish":
        return run(finish(app.queue, a.id, a.host));
      case "remove":
        return run(remove(app.queue, a.id));
      case "list":
        return run(
          listPending(app.queue).pipe(
            Effect.map(({ entries }) => entries.map((entry) => entry.id)),
          ),
        );
    }
  },
  observe: (app) => ({
    places: {
      e1: placesOf(app.queue.path, "e1"),
      e2: placesOf(app.queue.path, "e2"),
    },
  }),
});

export default test<Act, State, { queue: typeof queueHost }>({
  id: "session-queue-moves",
  maxSteps: 10,
  concurrency: 2,
  hosts: { queue: queueHost },
  state: () => ({ uploaded: [] }),
  choices(w): Choice<Act>[] {
    const out: Choice<Act>[] = [choice<Act>({ op: "list" })];

    for (const id of ENTRIES) {
      if (!w.state.uploaded.includes(id)) {
        out.push(choice<Act>({ op: "upload", id }, 2));
        continue;
      }

      out.push(choice<Act>({ op: "remove", id }));

      for (const host of MACHINES)
        for (const op of ["claim", "release", "finish"] as const)
          out.push(choice<Act>({ op, id, host }, op === "claim" ? 2 : 1));
    }

    return out;
  },
  act(w, a) {
    // Entry IDs carry the sender, session and second, so one is never
    // uploaded twice; a round may draw the same upload twice, so skip it.
    if (a.op === "upload") {
      if (w.state.uploaded.includes(a.id)) return;
      w.state.uploaded.push(a.id);
    }

    w.hosts.queue.send(a);
  },
  check(w) {
    for (const id of w.state.uploaded) {
      const places = w.snapshots.queue.places[id];

      expect(places.length, `one-place:${id}`).toEqual(1);
      expect(places.includes("incoming"), `not-incoming:${id}`).toEqual(false);
    }
  },
});
