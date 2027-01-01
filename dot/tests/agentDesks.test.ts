import { describe, expect, test } from "bun:test";
import {
  type Client,
  idleDesks,
  type Monitor,
} from "../src/commands/AgentScreen.js";

const output = (id: number, name: string, focused = false): Monitor => ({
  id,
  name,
  x: 0,
  y: 0,
  width: 2560,
  height: 1440,
  scale: 1.6,
  focused,
  activeWorkspace: { name: name.toLowerCase() },
});

const newTab = (monitor: number): Client => ({
  address: `0x${monitor}`,
  class: "chromium",
  pid: 100,
  title: "New Tab - Chromium",
  fullscreen: 0,
  monitor,
  workspace: { name: "agent-1" },
});

describe("desks given back", () => {
  test("are the ones showing nothing or only a New Tab", () => {
    const outputs = [
      output(1, "AGENT"),
      output(2, "AGENT-1"),
      output(3, "AGENT-2"),
      output(4, "AGENT-3"),
    ];

    const page = { ...newTab(4), title: "Notes - Chromium" };

    expect(idleDesks(outputs, [newTab(3), page, newTab(4)])).toEqual([
      "AGENT-1",
      "AGENT-2",
    ]);
  });

  test("leave out the one you're on", () => {
    expect(idleDesks([output(2, "AGENT-1", true)], [])).toEqual([]);
  });
});
