/**
 * Model test for the dot daemon's `polledStore` (dot/src/daemon/PolledStore.ts)
 * on a test clock. Steps change the computed value, make the computation fail
 * or succeed, ask for a refresh, or move the clock a minute so the store polls
 * by itself. Watchers must hear only real changes, and the stored value must
 * be the latest one computed successfully.
 *
 *   bunx tear test tests/tear/polledStore.tear.ts --runs 50
 */
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  Effect,
  Exit,
  ManagedRuntime,
  Option,
  Schema,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { polledStore, type PolledStore } from "../../src/daemon/PolledStore.js";

interface Value {
  readonly n: number;
}

type Act =
  | { readonly op: "set"; readonly n: 0 | 1 | 2 }
  | { readonly op: "fail"; readonly failing: boolean }
  | { readonly op: "refresh" }
  | { readonly op: "tick" };

const Outcome = Schema.Struct({ ok: Schema.Boolean });

type Reply = typeof Outcome.Type | null;

const isOutcome = Schema.is(Outcome);

interface Snap {
  /** Every value watchers were told about, as JSON, `null` for none yet. */
  readonly heard: readonly (string | null)[];
  /** The stored value, as JSON. */
  readonly stored: string | null;
  /** The value the last successful computation returned, as JSON. */
  readonly lastComputed: string | null;
}

interface Store {
  readonly runtime: ManagedRuntime.ManagedRuntime<TestClock.TestClock, never>;
  readonly scope: Scope.Closeable;
  readonly store: PolledStore<Value, string>;
  readonly source: { n: number; failing: boolean; lastComputed: string | null };
  readonly heard: (string | null)[];
}

const json = (value: Option.Option<Value>) =>
  Option.isSome(value) ? JSON.stringify(value.value) : null;

/** Let forked fibers run until they're waiting again. */
const settle = (runtime: Store["runtime"]) =>
  runtime.runPromise(Effect.repeat(Effect.yieldNow, { times: 20 }));

const storeHost = host<Store, Act, Reply, Snap>({
  open: async () => {
    const runtime = ManagedRuntime.make(TestClock.layer());
    const scope = await runtime.runPromise(Scope.make());

    const source: Store["source"] = {
      n: 0,
      failing: false,
      lastComputed: null,
    };

    const heard: (string | null)[] = [];

    const compute = Effect.suspend(() => {
      if (source.failing) return Effect.fail("check failed");

      const value: Value = { n: source.n };

      source.lastComputed = JSON.stringify(value);

      return Effect.succeed(value);
    });

    const store = await runtime.runPromise(
      polledStore("TestStore", compute, "1 minute").pipe(Scope.provide(scope)),
    );

    runtime.runFork(
      store.changes.pipe(
        Stream.runForEach((value) =>
          Effect.sync(() => heard.push(json(value))),
        ),
        Scope.provide(scope),
      ),
    );

    await settle(runtime);

    return { runtime, scope, store, source, heard };
  },
  act: async (app, a) => {
    if (a.op === "set") app.source.n = a.n;
    else if (a.op === "fail") app.source.failing = a.failing;
    else if (a.op === "tick") {
      await app.runtime.runPromise(TestClock.adjust("1 minute"));
      await settle(app.runtime);

      // A minute on, the store has polled: a working check stores the
      // current value.
      return {
        ok:
          app.source.failing ||
          json(await app.runtime.runPromise(app.store.get)) ===
            JSON.stringify({ n: app.source.n }),
      };
    } else {
      const ok = await app.runtime.runPromise(
        app.store.refresh.pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ),
      );

      await settle(app.runtime);

      return { ok };
    }

    await settle(app.runtime);

    return null;
  },
  observe: async (app) => ({
    heard: [...app.heard],
    stored: json(await app.runtime.runPromise(app.store.get)),
    lastComputed: app.source.lastComputed,
  }),
  close: async (app) => {
    await app.runtime.runPromise(Scope.close(app.scope, Exit.void));
    await app.runtime.dispose();
  },
});

export default test<Act, Record<string, never>, { store: typeof storeHost }>({
  id: "polled-store",
  maxSteps: 12,
  // A refresh can overlap the store's own poll.
  concurrency: 2,
  hosts: { store: storeHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: "set", n: 0 }),
      choice<Act>({ op: "set", n: 1 }),
      choice<Act>({ op: "set", n: 2 }),
      choice<Act>({ op: "fail", failing: true }),
      choice<Act>({ op: "fail", failing: false }),
      choice<Act>({ op: "refresh" }, 2),
      choice<Act>({ op: "tick" }, 2),
    ];
  },
  act(w, a) {
    w.hosts.store.send(a);
  },
  reply(_w, sent, reply) {
    if (sent.action.op === "tick" && isOutcome(reply))
      expect(reply.ok, "polls-every-minute").toEqual(true);
  },
  check(w) {
    const { heard, stored, lastComputed } = w.snapshots.store;

    expect(
      heard.every((value, index) => index === 0 || value !== heard[index - 1]),
      "heard-only-changes",
    ).toEqual(true);
    expect(heard.at(-1) ?? null, "watchers-heard-latest").toEqual(stored);
    expect(stored, "stored-is-latest-computed").toEqual(lastComputed);
  },
});
