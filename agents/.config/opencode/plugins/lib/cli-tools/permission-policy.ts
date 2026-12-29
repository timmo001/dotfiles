/**
 * @file Evaluates permission rules the way OpenCode does, for plugin hooks that have to judge a resource
 * the request didn't name. Copied from OpenCode v2.6.4: `Wildcard.match` is packages/core/src/util/wildcard.ts,
 * and `evaluate`, `evaluateAll` and the last-match-wins search are packages/core/src/permission/policy.ts
 * (`matchLast`, `evaluate`, `evaluateAll`). Check them against the source when OpenCode is updated.
 */

/** A permission rule: an action pattern, a resource pattern and the effect when both match. */
export interface PermissionRule {
  readonly action: string;
  readonly resource: string;
  readonly effect: "allow" | "ask" | "deny";
}

/** What a request resolves to. */
export type PermissionEffect = PermissionRule["effect"];

/** `*` as any run of characters, found piece by piece so that a long input can't make it backtrack. */
const glob = (input: string, pattern: string): boolean => {
  const [first = "", ...rest] = pattern.split("*");
  const last = rest.pop();

  if (last === undefined) return input === first;

  if (input.length < first.length + last.length || !input.startsWith(first) || !input.endsWith(last)) return false;

  let at = first.length;

  for (const part of rest) {
    const found = input.indexOf(part, at);

    if (found < 0) return false;

    at = found + part.length;
  }

  return at <= input.length - last.length;
};

/**
 * Whether `input` matches the `*` and `?` pattern. `*` matches anything including `/`, and a trailing ` *`
 * also matches with no argument. Case-sensitive, as OpenCode is outside Windows.
 */
export const wildcardMatch = (input: string, pattern: string): boolean => {
  const normalized = input.replaceAll("\\", "/");
  const wanted = pattern.replaceAll("\\", "/");

  if (wanted.includes("?")) {
    let escaped = wanted
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\?/g, ".");

    if (escaped.endsWith(" .*")) escaped = `${escaped.slice(0, -3)}( .*)?`;

    return new RegExp(`^${escaped}$`, "s").test(normalized);
  }

  return glob(normalized, wanted) || (wanted.endsWith(" *") && glob(normalized, wanted.slice(0, -2)));
};

/** The effect of the last rule matching the action and resource, or `ask` when none matches. */
export const evaluateRules = (
  rules: readonly PermissionRule[],
  action: string,
  resource: string,
): PermissionEffect =>
  rules.findLast((rule) => wildcardMatch(action, rule.action) && wildcardMatch(resource, rule.resource))?.effect ??
  "ask";

/** The strictest effect of several resources: `deny` over `ask` over `allow`. */
export const strictest = (effects: readonly PermissionEffect[]): PermissionEffect =>
  effects.includes("deny") ? "deny" : effects.includes("ask") ? "ask" : "allow";
