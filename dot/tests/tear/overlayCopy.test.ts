/**
 * `dot overlay copy` must never show a window that wasn't asked for, show one
 * while a monitor still has it, or silence sound you're listening to.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { join } from "node:path";
import {
  type CopyClient,
  copiedClients,
  type CopyMonitor,
  type CopyTarget,
  pageAddress,
  planCopy,
} from "../../src/lib/overlayCopy.js";

// The extension's own matching, loaded by path as it sits outside this package
const { tabFor }: Extension = await import(
  join(import.meta.dir, "../../../chromium-extension/src/copiedTab.ts")
);

interface Extension {
  readonly tabFor: (
    page: { title: string; width: number; height: number },
    tabs: readonly {
      id: number;
      title: string;
      width: number;
      height: number;
      focused: boolean;
    }[],
  ) => number | undefined;
}

const client = gen.record({
  address: gen.oneOf(
    gen.constant("0x1"),
    gen.constant("0x2"),
    gen.constant("0x3"),
  ),
  class: gen.oneOf(gen.constant("mpv"), gen.constant("chromium")),
  pid: gen.int({ min: 10, max: 13 }),
  workspace: gen.int({ min: 1, max: 4 }),
  mapped: gen.bool(),
  floating: gen.bool(),
});

const scene = gen.record({
  clients: gen.array(client, { maxLength: 6 }),
  // What each of two real monitors and the media screen's output shows
  active: gen.array(gen.int({ min: 1, max: 4 }), {
    minLength: 3,
    maxLength: 3,
  }),
  workspaceTarget: gen.bool(),
  id: gen.int({ min: 1, max: 4 }),
});

interface Scene {
  readonly clients: readonly {
    readonly address: string;
    readonly class: string;
    readonly pid: number;
    readonly workspace: number;
    readonly mapped: boolean;
    readonly floating: boolean;
  }[];
  readonly active: readonly number[];
  readonly workspaceTarget: boolean;
  readonly id: number;
}

const build = (value: Scene) => {
  const clients: CopyClient[] = value.clients.map((each, index) => ({
    ...each,
    title: "t",
    hidden: false,
    pinned: false,
    fullscreen: 0,
    focusHistoryID: index,
    monitor: 0,
    workspace: { id: each.workspace },
    at: [0, 0],
    size: [800, 600],
  }));

  const monitors: CopyMonitor[] = ["HA", "HB", "OVERLAY"].map((name, id) => ({
    id,
    name,
    x: id * 2000,
    y: 0,
    width: 1920,
    height: 1080,
    scale: 1,
    transform: 0,
    focused: id === 0,
    reserved: [0, 0, 0, 0],
    activeWorkspace: { id: value.active[id] ?? 1 },
    specialWorkspace: {},
  }));

  const target: CopyTarget = value.workspaceTarget
    ? { kind: "workspace", id: value.id }
    : { kind: "window", address: `0x${Math.min(value.id, 3)}` };

  return { clients, monitors, target };
};

propTest(
  "a copy shows only what was asked for, and only while no monitor has it",
  property(scene, (value) => {
    const { clients, monitors, target } = build(value);

    const plan = planCopy(target, clients, monitors, {
      place: "bottom-left",
      size: 24,
      opacity: 0.8,
      padding: 24,
      pinned: "",
    });

    if (!plan) return;

    for (const piece of plan.windows) {
      const shown = clients.filter(
        (each) => each.address === piece.address && each.mapped,
      );

      expect(
        shown.some((each) =>
          target.kind === "window"
            ? each.address === target.address
            : each.workspace.id === target.id,
        ),
      ).toBe(true);
    }

    const first = copiedClients(target, clients)[0];

    expect(plan.shown).toBe(
      !value.active.slice(0, 2).includes(first?.workspace.id ?? 0),
    );
  }),
);

const tabs = gen.array(
  gen.record({
    title: gen.oneOf(
      gen.constant("a"),
      gen.constant("a - b"),
      gen.constant("c"),
    ),
    url: gen.oneOf(
      gen.constant("https://one.test/"),
      gen.constant("https://two.test/"),
      gen.constant("chrome://newtab/"),
    ),
    active: gen.bool(),
  }),
  { maxLength: 4 },
);

propTest(
  "a window's address comes from the tab naming it, and never a guess",
  property(tabs, (open) => {
    const address = pageAddress(
      { class: "chromium", title: "a - b - Chromium" },
      open,
    );

    if (address === undefined) return;

    // "a - b" is the fuller title, so "a" only counts without one
    const named = open.filter(
      (each) => each.title !== "c" && !each.url.startsWith("chrome:"),
    );

    const title = named.some((each) => each.title === "a - b") ? "a - b" : "a";
    const could = named.filter((each) => each.title === title);

    const pages = new Set<string>(could.map((each) => each.url));

    const front = new Set<string>(
      could.filter((each) => each.active).map((each) => each.url),
    );

    expect(pages.has(address)).toBe(true);

    if (pages.size > 1) expect([...front]).toEqual([address]);
  }),
);

const tab = gen.record({
  title: gen.oneOf(gen.constant("a"), gen.constant("b")),
  width: gen.int({ min: 1, max: 2 }),
  focused: gen.bool(),
});

propTest(
  "a tab is muted only when it is the one it could be, and not in front of you",
  property(gen.array(tab, { maxLength: 4 }), (tabs) => {
    const open = tabs.map((each, id) => ({ ...each, id, height: 1 }));
    const chosen = tabFor({ title: "a - Chromium", width: 1, height: 1 }, open);

    if (chosen === undefined) return;

    const found = open[chosen];
    const others = open.filter((each) => each.title === "a" && !each.focused);

    expect(found?.title).toBe("a");
    expect(found?.focused).toBe(false);

    if (others.length > 1)
      expect(others.filter((each) => each.width === 1)).toHaveLength(1);
  }),
);
