/**
 * Tear property test for the MCP sync's JSON formatter
 * (dot/src/mcp/sync/formatJson.ts), which promises Prettier's output so the
 * generated configs stay diff-clean. A failure prints a replay token:
 * `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { gen, property, type Gen } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { format } from "prettier";
import type { JsonValue } from "../../src/lib/schema.js";
import { formatJson } from "../../src/mcp/sync/formatJson.js";

const text = gen.stringOf(gen.constantFrom("a", "b", "-", " ", "é"), {
  maxLength: 30,
});

const primitive: Gen<JsonValue> = gen.oneOf(
  gen.constant(null),
  gen.bool(),
  gen.int({ min: -5, max: 100_000 }),
  text,
);

const objectOf = (inner: Gen<JsonValue>): Gen<JsonValue> =>
  gen
    .uniqueArray(gen.constantFrom("command", "args", "env", "url", "x"), {
      minLength: 1,
      maxLength: 4,
    })
    .flatMap((keys) =>
      gen
        .tuple(...keys.map(() => inner))
        .map((values) =>
          Object.fromEntries(keys.map((key, index) => [key, values[index]])),
        ),
    );

// Shapes MCP configs use: non-empty objects of anything, and arrays of
// primitives or objects. Arrays inside arrays and empty objects inside arrays
// lay out differently from Prettier (`[[1]]`, `[{}]`), but configs never
// hold them.
const config: Gen<JsonValue> = gen.recursive<JsonValue>(primitive, (inner) =>
  gen.oneOf(
    objectOf(inner),
    gen.array(gen.oneOf(primitive, objectOf(inner)), { maxLength: 6 }),
  ),
);

propTest(
  "formatJson matches Prettier for config shapes",
  property(config, async (value) => {
    expect(formatJson(value)).toBe(
      await format(JSON.stringify(value, null, 2), { parser: "json" }),
    );
  }),
);

// Each string's length is worked out from a target width a few columns either
// side of 80, so the `args` line lands on the wrapping boundary.
propTest(
  "formatJson wraps an args list exactly where Prettier does",
  property(
    gen.int({ min: 1, max: 6 }),
    gen.int({ min: 0, max: 2 }),
    gen.int({ min: -2, max: 2 }),
    async (count, depth, offset) => {
      // `"args": ` after the indent, then the quoted strings and `", "`.
      const fixed = 2 * (depth + 1) + 8 + 2 + 4 * count - 2;
      const length = Math.max(0, Math.round((80 + offset - fixed) / count));
      let value: JsonValue = { args: Array(count).fill("a".repeat(length)) };

      for (let level = 0; level < depth; level += 1) value = { x: value };

      expect(formatJson(value)).toBe(
        await format(JSON.stringify(value, null, 2), { parser: "json" }),
      );
    },
  ),
);
