import { describe, expect, test } from "bun:test";
import { type Client, leftover } from "../src/commands/AgentScreen.js";

const newTab: Client = {
  address: "0x1",
  class: "chromium",
  pid: 100,
  title: "New Tab - Chromium",
  fullscreen: 0,
  monitor: 3,
  workspace: { name: "agent-1" },
};

const appWindow: Client = {
  ...newTab,
  address: "0x2",
  class: "chrome-www.twitch.tv__-Default",
  title: "Twitch",
};

const decide = (
  window: Client,
  others: readonly Client[],
  {
    claimed = [window.address],
    tookOver = false,
    inUse = false,
    agentTabs = false,
  } = {},
) =>
  leftover(window, {
    windows: [window, ...others],
    claimed,
    taken: tookOver ? [window.address] : [],
    inUse,
    agentTabs,
  });

describe("a window left on a desk", () => {
  test("is closed when Chromium has an app window too", () => {
    expect(decide(newTab, [appWindow])).toBe("close");
  });

  test("is kept on AGENT when it's Chromium's last window", () => {
    expect(decide(newTab, [{ ...appWindow, pid: 200 }])).toBe("park");
  });

  test("is left when a page could be behind its New Tab", () => {
    expect(decide(newTab, [appWindow], { agentTabs: true })).toBe("leave");
  });

  test("is left while the user is in it", () => {
    expect(decide(newTab, [appWindow], { inUse: true })).toBe("leave");
  });

  test("is left when no agent claimed it, as your tabs could be in it", () => {
    expect(decide(newTab, [appWindow], { claimed: [] })).toBe("leave");
  });

  test("is left once you've taken it over", () => {
    expect(decide(newTab, [appWindow], { tookOver: true })).toBe("leave");
  });

  test("is left when it shows anything else", () => {
    expect(
      decide({ ...newTab, title: "New Tab - Example - Chromium" }, [appWindow]),
    ).toBe("leave");
    expect(decide(appWindow, [newTab])).toBe("leave");
  });
});
