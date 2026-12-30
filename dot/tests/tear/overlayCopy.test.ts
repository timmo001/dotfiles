/**
 * `dot overlay copy` must never open a page it had to guess, or silence sound
 * you're listening to.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { join } from "node:path";
import { pageAddress } from "../../src/lib/overlayCopy.js";

// The extension's own matching, loaded by path as it sits outside this package
const { tabFor }: Extension = await import(
  join(import.meta.dir, "../../../chromium-extension/src/copiedTab.ts")
);

interface Extension {
  readonly tabFor: (
    page: { title: string; width: number; height: number; url?: string },
    tabs: readonly {
      id: number;
      url: string;
      title: string;
      width: number;
      height: number;
      focused: boolean;
    }[],
  ) => number | undefined;
}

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
  "a copy with an address of its own is muted whatever else looks like it",
  property(gen.array(tab, { maxLength: 4 }), (others) => {
    const open = [
      ...others.map((each) => ({ ...each, height: 1, url: "https://a.test/" })),
      {
        title: "a",
        width: 1,
        height: 1,
        focused: true,
        url: "https://b.test/?c=1&dot-copy=7",
      },
    ].map((each, id) => ({ ...each, id }));

    // The page has put its parameters in its own order
    const page = {
      title: "a",
      width: 1,
      height: 1,
      url: "https://b.test/?dot-copy=7&c=1",
    };

    expect(tabFor(page, open)).toBe(others.length);
    expect(tabFor(page, open.slice(0, -1))).toBeUndefined();
  }),
);

propTest(
  "a tab is muted only when it is the one it could be, and not in front of you",
  property(gen.array(tab, { maxLength: 4 }), (tabs) => {
    const open = tabs.map((each, id) => ({
      ...each,
      id,
      height: 1,
      url: "https://a.test/",
    }));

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
