/** @file What a permission prompt says about why it is there, in the request's `message`. */
import type { AskedPart } from "./wrapped-commands";

const MOST_PARTS = 5;
const MOST_TEXT = 300;

const line = (text: string): string => {
  const flat = text.replace(/\s*\n\s*/g, " ⏎ ").trim();

  return flat.length > MOST_TEXT ? `${flat.slice(0, MOST_TEXT - 1)}…` : flat;
};

const NO_RULE = "Reason: no rule allows it";

/**
 * Two lines for each part that asks, first `Asked by: <part>`, then `Rule: <pattern>` or `Reason: <words>`.
 * Upkeep reads them to put the part first on its card, so keep the form, with any count line last.
 */
export const askedMessage = (asked: readonly AskedPart[]): string | undefined => {
  const parts = new Map<string, string>();

  for (const { part, rule, reason } of asked) {
    const key = line(part);
    const why = reason === undefined ? (rule === undefined ? NO_RULE : `Rule: ${rule}`) : `Reason: ${reason}`;
    const existing = parts.get(key);

    // The first said of a part stays: a reason names more than the rule behind it, and either beats no rule.
    if (existing === undefined || (existing === NO_RULE && why !== NO_RULE)) parts.set(key, why);
  }

  if (parts.size === 0) return undefined;

  const entries = [...parts];
  const lines = entries.slice(0, MOST_PARTS).map(([part, why]) => `Asked by: ${part}\n${why}`);

  if (entries.length > MOST_PARTS) lines.push(`And ${entries.length - MOST_PARTS} more`);

  return lines.join("\n");
};
