import { expect, test } from "bun:test";

import { unitDescription } from "../lib/cli-tools/tool";

test("a unit's description ends in the session's ID, and nothing else gets in", () => {
  const plain = "Code Mode job mise.run";

  expect(unitDescription(plain, "ses_abc123XYZ")).toBe(`${plain} ses_abc123XYZ`);

  for (const id of ["", "ses_", "abc123", "ses_a_b", "ses_a b", "ses_abc\n", "xses_abc"]) {
    expect(unitDescription(plain, id)).toBe(plain);
  }
});
