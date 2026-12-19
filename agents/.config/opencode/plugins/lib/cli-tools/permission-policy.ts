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

/**
 * Whether `input` matches the `*` and `?` pattern. `*` matches anything including `/`, and a trailing ` *`
 * also matches with no argument. Case-sensitive, as OpenCode is outside Windows.
 */
export const wildcardMatch = (input: string, pattern: string): boolean => {
  const normalized = input.replaceAll("\\", "/");

  let escaped = pattern
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");

  if (escaped.endsWith(" .*")) escaped = `${escaped.slice(0, -3)}( .*)?`;

  return new RegExp(`^${escaped}$`, "s").test(normalized);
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
