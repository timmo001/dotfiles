/**
 * @file Blocks Chrome DevTools tools from delegated subagent sessions.
 */

import { Plugin } from "@opencode/plugin/effect";
import { Tool } from "@opencode/schema/tool";
import { Effect } from "effect";
import { audited } from "./lib/permission-audit/record";

const isChromeDevToolsTool = (tool: string) =>
  tool.startsWith("chrome-devtools_") || tool.startsWith("chrome_devtools_");

export default Plugin.define({
  id: "subagent-chrome-devtools-guard",
  effect: (context) =>
    Effect.gen(function* () {
      yield* context.tool.hook("execute.before", audited(context, "subagent-chrome-devtools-guard", (event) => {
        if (!isChromeDevToolsTool(event.tool)) return Effect.void;

        return context.session.get({ sessionID: event.sessionID }).pipe(
          Effect.map((session) => Boolean(session.parentID)),
          Effect.catch(() => Effect.succeed(true)),
          Effect.flatMap((blocked) =>
            blocked
              ? Effect.fail(
                  new Tool.Error({
                    message:
                      "Chrome DevTools tools are only allowed from top-level sessions for browser/UI debugging.",
                  }),
                )
              : Effect.void,
          ),
        );
      }));
    }),
});
