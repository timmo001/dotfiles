/**
 * `dot reload shell` stops a workspace command stuck on a shell menu by
 * reading `/proc/<pid>/cmdline`. The command is `dot workspace setup` or
 * `dot workspace relayout`, so the second word is `workspace`.
 */
import { expect, test } from "bun:test";
import { isWorkspaceMutationHolder } from "../../src/lib/workspaceMutationLock.js";

const dot = "/home/user/.local/bin/dot";

test("workspace setup and relayout are the mutation holders", () => {
  expect(isWorkspaceMutationHolder([dot, "workspace", "setup"])).toBe(true);
  expect(
    isWorkspaceMutationHolder([dot, "workspace", "setup", "--mode=work"]),
  ).toBe(true);
  expect(
    isWorkspaceMutationHolder([dot, "workspace", "setup", "--mode", "work"]),
  ).toBe(true);
  expect(isWorkspaceMutationHolder([dot, "workspace", "relayout"])).toBe(true);
  expect(
    isWorkspaceMutationHolder([dot, "workspace", "relayout", "--edit"]),
  ).toBe(true);
});

test("other commands that can share a process table are left alone", () => {
  expect(isWorkspaceMutationHolder([dot, "reload", "shell"])).toBe(false);
  expect(isWorkspaceMutationHolder([dot, "plannotator", "inbox"])).toBe(false);
  expect(isWorkspaceMutationHolder([dot, "workspace"])).toBe(false);
  expect(
    isWorkspaceMutationHolder(["/usr/bin/bash", "workspace", "relayout"]),
  ).toBe(false);
  expect(isWorkspaceMutationHolder([])).toBe(false);
});
