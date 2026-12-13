/**
 * Tear property tests for the commit gateway's subject guard,
 * `validateCommitMessage`. A failure prints a replay token:
 * `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { validateCommitMessage } from "../../src/git/commands/Commit.js";

const word = gen.stringOf(gen.constantFrom("a", "b", "z", "1", "-", "'"), {
  minLength: 1,
  maxLength: 6,
});

/** A subject the guard accepts: a few plain words. */
const subject = gen
  .array(word, { minLength: 2, maxLength: 5 })
  .map((words) => `Fix ${words.join(" ")}`);

const position = gen.int({ min: 0, max: 40 });

// Strictly inside the subject: the guard trims whitespace, controls included,
// from both ends.
const insert = (text: string, at: number, inserted: string) => {
  const index = Math.max(1, Math.min(at, text.length - 1));

  return `${text.slice(0, index)}${inserted}${text.slice(index)}`;
};

propTest(
  "plain subjects pass the guard",
  property(subject, (text) => {
    expect(validateCommitMessage(text).errors).toEqual([]);
  }),
);

propTest(
  "a control character anywhere in the subject is refused",
  property(
    subject,
    position,
    // C0 controls, DEL and C1 controls are all Unicode control characters.
    gen.oneOf(
      gen.int({ min: 0x00, max: 0x1f }),
      gen.constant(0x7f),
      gen.int({ min: 0x80, max: 0x9f }),
    ),
    (text, at, code) => {
      expect(
        validateCommitMessage(insert(text, at, String.fromCharCode(code))).ok,
      ).toBe(false);
    },
  ),
);

propTest(
  "an em-dash or one of its look-alikes is refused",
  property(
    subject,
    position,
    gen.constantFrom("—", "–", "―", "‒", "⸺", "⸻", "﹘"),
    (text, at, dash) => {
      expect(validateCommitMessage(insert(text, at, ` ${dash} `)).ok).toBe(
        false,
      );
    },
  ),
);
