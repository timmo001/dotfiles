/** Shell commands that have a proper route: where each is steered, and the message the agent gets. */
const STEERS: readonly { readonly pattern: RegExp; readonly message: string }[] = [
  {
    pattern: /^timeout\s/,
    message:
      "Don't wrap commands in `timeout`. Use the shell tool's `timeout` parameter (milliseconds; a foreground command that outlasts it moves to the background) or `background: true`, or run `dot run --timeout 30s -- <command>` to kill the whole process group at a deadline.",
  },
  {
    pattern: /^git(\s+-C\s+\S+)?\s+(commit|ci)(\s|$)/,
    message:
      "Don't run `git commit`. Commit with the `dot_git_commit` tool (`dot git commit`), following the dot-git-commit skill, and only when the user has asked for a commit.",
  },
];

/**
 * The message for a shell permission request whose command has a proper route, or undefined. The
 * resources are the parsed commands of the request, so a pipeline is checked stage by stage.
 */
export const shellSteer = (action: string, resources: readonly string[]): string | undefined => {
  if (action !== "shell") return undefined;

  for (const resource of resources) {
    const steer = STEERS.find(({ pattern }) => pattern.test(resource.trim()));

    if (steer !== undefined) return steer.message;
  }

  return undefined;
};
