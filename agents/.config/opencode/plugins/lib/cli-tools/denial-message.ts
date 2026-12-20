import { Schema } from "effect";
import { wrapperVerdict } from "./env-permission";
import { type PermissionRule, evaluateRules } from "./permission-policy";
import { shellGuidance } from "./shell-steer";

/** A permission denial from the rules alone: no reason of its own, so the agent only hears "Permission denied". */
const RuleDenial = Schema.Struct({
  _tag: Schema.Literal("Permission.BlockedError"),
  permission: Schema.Literal("shell"),
  resources: Schema.Array(Schema.String),
  reason: Schema.optional(Schema.Undefined),
});

const isRuleDenial = Schema.is(RuleDenial);

/**
 * The message to show the agent instead of a bare "Permission denied: shell", when the cause of a failed shell call is
 * a rule denial and one of the commands the rules denied has a steer. Undefined leaves the failure as it was.
 *
 * @param cause The failed call's underlying error.
 * @param rules The agent's and session's rules, as the denial was judged under.
 */
export const denialMessage = (cause: unknown, rules: readonly PermissionRule[]): string | undefined => {
  try {
    if (!isRuleDenial(cause)) return undefined;

    for (const resource of cause.resources) {
      if (evaluateRules(rules, "shell", resource) !== "deny") continue;

      // Dumps of the environment and commands written in disguise carry their own message through the wrapper check.
      const wrapped = wrapperVerdict([resource], "ask", rules, () => undefined);

      if (wrapped?.effect === "deny" && wrapped.message !== undefined) return wrapped.message;

      const guidance = shellGuidance(resource);

      if (guidance !== undefined) return `\`${resource.trim()}\` is denied by the permission rules. ${guidance}`;
    }
  } catch {
    return undefined;
  }

  return undefined;
};
