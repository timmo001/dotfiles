import type { CodeModeCatalogue, CodeModeTool } from "./shell-nudge";

/** The parts of a registered tool the catalogue reads: OpenCode's `Tool.Info` has them all. */
export interface RegisteredTool {
  readonly name: string;
  readonly options?: {
    readonly namespace?: string;
    readonly permission?: string;
    readonly codemode?: unknown;
  };
}

/** Code Mode reaches a tool as `tools.<namespace>.<name>`, with characters outside `[a-zA-Z0-9_-]` turned into `_`. */
const toolName = (name: string): string => name.replaceAll(/[^a-zA-Z0-9_-]/g, "_");

/**
 * The Code Mode tools every plugin has registered, by namespace, for the shell redirects that name them. `known`
 * adds what this plugin can say that a registration can't (whether a tool takes a directory). `jobs` is a shell
 * builtin here, not the jobs namespace.
 */
export const registeredCatalogue = (
  registered: readonly RegisteredTool[],
  known: CodeModeCatalogue,
  skip: ReadonlySet<string> = new Set(["jobs"]),
): CodeModeCatalogue => {
  const catalogue = new Map<string, Map<string, CodeModeTool>>();

  for (const tool of registered) {
    const namespace = tool.options?.namespace;

    if (namespace === undefined || skip.has(namespace) || tool.options?.codemode === false) continue;

    const name = toolName(tool.name);
    const tools = catalogue.get(namespace) ?? new Map<string, CodeModeTool>();

    tools.set(name, {
      directory: known.get(namespace)?.get(name)?.directory ?? false,
      write: tool.options?.permission?.endsWith(".write") ?? false,
    });
    catalogue.set(namespace, tools);
  }

  return catalogue;
};
