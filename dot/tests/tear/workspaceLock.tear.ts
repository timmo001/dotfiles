/**
 * Model test for dot/src/lib/workspaceMutationLock.ts with real processes.
 *
 * Each process runs tests/tear/lockHolder.ts. Steps start processes (up to two
 * at once), let holders release, or SIGKILL them as a crash would. At rest the
 * lock must have at most one holder, and be free exactly when nobody holds it.
 *
 *   bunx tear test tests/tear/workspaceLock.tear.ts --runs 30
 */
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import type { Subprocess } from "bun";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";

type Proc = 1 | 2 | 3;

const PROCS: readonly Proc[] = [1, 2, 3];

type Act =
  | { readonly op: "start"; readonly p: Proc }
  | { readonly op: "release"; readonly p: Proc }
  | { readonly op: "kill"; readonly p: Proc };

type Reply = "held" | "busy" | null;

interface Snap {
  readonly holders: readonly Proc[];
  readonly free: boolean;
}

interface Lock {
  readonly path: string;
  readonly holders: Map<Proc, Subprocess<"pipe", "pipe", "inherit">>;
}

const HOLDER = join(import.meta.dir, "lockHolder.ts");

/** Whether nothing holds the lock, asked of the kernel. */
const lockFree = (path: string) =>
  Bun.spawnSync(["flock", "--exclusive", "--nonblock", path, "true"])
    .exitCode === 0;

/** Wait briefly for the lock to come free after its holder exits. */
const settle = async (path: string) => {
  for (let attempt = 0; attempt < 50 && !lockFree(path); attempt += 1)
    await Bun.sleep(20);
};

const firstLine = async (stream: ReadableStream<Uint8Array>) => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";

  while (!text.includes("\n")) {
    const { value, done } = await reader.read();

    if (done) break;
    text += decoder.decode(value, { stream: true });
  }

  reader.releaseLock();

  return text.split("\n")[0] ?? "";
};

const lockHost = host<Lock, Act, Reply, Snap>({
  open: () => ({
    path: join(mkdtempSync(join(tmpdir(), "tear-wslock-")), "workspace.lock"),
    holders: new Map(),
  }),
  act: async (lock, a) => {
    if (a.op === "start") {
      const child = Bun.spawn(["bun", HOLDER, lock.path], {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
      });

      const line = await firstLine(child.stdout);

      if (line === "held") {
        lock.holders.set(a.p, child);

        return "held";
      }

      await child.exited;

      return "busy";
    }

    const child = lock.holders.get(a.p);

    if (!child) return null;

    lock.holders.delete(a.p);

    if (a.op === "release") await child.stdin.end();
    else child.kill("SIGKILL");

    await child.exited;
    await settle(lock.path);

    return null;
  },
  observe: (lock) => ({
    holders: [...lock.holders.keys()].sort((a, b) => a - b),
    free: lockFree(lock.path),
  }),
  close: async (lock) => {
    for (const child of lock.holders.values()) child.kill("SIGKILL");
    await Promise.all([...lock.holders.values()].map((child) => child.exited));
    rmSync(dirname(lock.path), { recursive: true, force: true });
  },
});

export default test<Act, Record<string, never>, { lock: typeof lockHost }>({
  id: "workspace-mutation-lock-processes",
  maxSteps: 8,
  concurrency: 2,
  hosts: { lock: lockHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const holders = new Set(w.snapshots.lock?.holders ?? []);

    return PROCS.flatMap((p) =>
      holders.has(p)
        ? [choice<Act>({ op: "release", p }), choice<Act>({ op: "kill", p })]
        : [choice<Act>({ op: "start", p }, 2)],
    );
  },
  act(w, a) {
    w.hosts.lock.send(a);
  },
  check(w) {
    const { holders, free } = w.snapshots.lock;

    expect(holders.length <= 1, "single-holder").toEqual(true);
    expect(free, "free-without-holder").toEqual(holders.length === 0);
  },
});
