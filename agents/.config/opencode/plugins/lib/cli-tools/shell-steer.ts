import { type PermissionRule, evaluateRules } from "./permission-policy";
import { type CodeModeCatalogue, coveringTools } from "./shell-nudge";

/** The message for a command written with quotes, escapes or `$'...'` around its name. */
export const DISGUISED_MESSAGE =
  "Write the command name plainly (`git`, not `'git'`, `\\git` or `$'git'`): the permission rules match a command by its name, so a quoted or escaped name is refused rather than run.";

/** What to do for an `ha-bridge` call whose subcommand can't be read, as in a loop over domains. */
export const UNREAD_BRIDGE_MESSAGE =
  "`ha-bridge`'s subcommand can't be read here. Write the domain and subcommand out, with one loop for each domain.";

/** What to do instead of reading secrets, as the message says for each way of trying. */
export const SECRETS_MESSAGE =
  "Secrets aren't readable from the shell. Read `.env.example`, or list the setting names only (names, never values), or ask the coordinator.";

/** A word that names a program by what `mise which` prints for it, with or without a fallback, capturing its name. */
const MISE_WHICH =
  /^"?(?:\$\(|`)\s*(?:command\s+)?mise\s+(?:[^\n;&|()`]*?\s)?which\s+(?:[^\s;&|()`]+\s+)*?([\w.+-]+)(?:\s+2>\s*[^\s;&|()`]+)?(?:\s*\|\|[^()`]*)?\s*[)`]"?$/;

/** The same for `which` and `command -v`, which look on the PATH the name would be run from. */
const WHICH = /^"?(?:\$\(|`)\s*(which|command\s+-v)\s+([\w.+-]+)(?:\s+2>\s*[^\s;&|()`]+)?\s*[)`]"?$/;

/** The program a word names by what looking it up prints, and what looked it up. */
export const lookedUp = (word: string): { readonly name: string; readonly by: string } | undefined => {
  const mise = MISE_WHICH.exec(word)?.[1];

  if (mise !== undefined) return { name: mise, by: "mise which" };

  const [, by, name] = WHICH.exec(word) ?? [];

  return by === undefined || name === undefined ? undefined : { name, by };
};

/** The message for a program named by looking it up, rather than by its name. */
export const miseWhichMessage = (name: string, by = "mise which"): string => {
  const refused = `Don't run a program by \`$(${by} ${name})\`:`;

  // The name runs a wrapper that goes back to the real server's folders, so a scratch one needs the program's path.
  return name === "opencode2"
    ? `${refused} call \`opencode2\` for the real server. For a scratch one, run \`mise which opencode2\` on its own and write out the path it prints.`
    : `${refused} call \`${name}\` directly, or \`mise exec -- ${name}\` if it isn't found.`;
};

const SECRET_PATH =
  /\.env(?:rc)?(?:\.(?!example$)[\w.-]+)?$|\.dev\.vars$|\.(?:pem|key|p12|pfx)$|\/\.(?:aws|ssh|gnupg|kube)\/|\/\.docker\/config\.json$|\/\.config\/gh\/hosts\.yml$|\/\.local\/share\/opencode\/mcp-auth\.json$/;

const SECRET_NAME = /AUTH|BEARER|COOKIE|CREDENTIAL|KEY|PASS|PRIVATE|SECRET|SESSION|TOKEN/;
const READERS = new Set(["cat", "head", "tail", "less", "more", "bat"]);
const GH_API_METHOD = /(?:^|\s)(?:-X\S*|--method(?:=\S*)?)(?=\s|$)/g;

const words = (resource: string): string[] =>
  resource
    .trim()
    .split(/\s+/)
    .map((word) => word.replaceAll(/^['"]|['"]$/g, ""));

/** Whether a command reads a secrets file, or prints a secret variable or the whole environment. */
const readsSecret = (resource: string): boolean => {
  // A heredoc's body is data fed to the command, not files it reads, so only the command's own line counts.
  const line = resource.includes("<<") ? (resource.split("\n", 1)[0] ?? "") : resource;
  const [first = "", ...rest] = words(line);

  if (READERS.has(first)) return rest.some((word) => SECRET_PATH.test(word));

  if (first === "printenv") {
    return (
      rest.length === 0 ||
      rest.some((word) => word.startsWith("-") || (SECRET_NAME.test(word) && word !== "OPENCODE_SESSION_ID"))
    );
  }

  return false;
};

interface Steer {
  readonly matches: (resource: string) => boolean;
  readonly message: string;
}

/** Shell commands with a proper route, and the message the agent gets for each. */
const GUIDANCE: readonly Steer[] = [
  { matches: readsSecret, message: SECRETS_MESSAGE },
  {
    matches: (resource) => /^rg\s.*--pre(?:=|\s|$)/.test(resource),
    message: "Don't run `rg --pre`: it runs another command over every file. Use the grep tool, or plain `rg`.",
  },
  {
    matches: (resource) => /^gh\s+api\s/.test(resource) && (resource.match(GH_API_METHOD)?.length ?? 0) > 1,
    message:
      "Give `gh api` one method only (`-X` or `--method`, once). For writes, use the typed gh tools through `execute`, such as `tools.gh.pr_comment`.",
  },
  {
    matches: (resource) => /^git\s+-C\s+\/tmp\/opencode\/remote-changes\//.test(resource),
    message:
      "Follow the remote-change-diff skill's steps exactly: run only the `git -C <dir> ...` forms it lists (add, commit, diff, and `diff --output=<dir>-<n>.diff`) against `/tmp/opencode/remote-changes/<date>-<slug>`, with no extra git options such as `-c`, `--git-dir` or `--exec-path`.",
  },
  {
    matches: (resource) => /^git\s.*\s--output(?:=|\s|$)/.test(resource),
    message:
      "Write it as `git diff` or `git show` with `--output=<path>` and no quotes, `$` or `git -C` (use the shell tool's `workdir`), into `/tmp/opencode/<task>/` or `~/.cache/agent-scratch/<task>/`. For anything else, redirect with `>`.",
  },
];

const STEERS: readonly Steer[] = [
  {
    matches: (resource) => /^timeout\s/.test(resource),
    message:
      "Don't wrap commands in `timeout`. Use the shell tool's `timeout` parameter (milliseconds; a foreground command that outlasts it moves to the background) or `background: true`, or run `dot run --timeout 30s -- <command>` to kill the whole process group at a deadline.",
  },
  {
    matches: (resource) => /^git(\s+-C\s+\S+)?\s+(commit|ci)(\s|$)/.test(resource),
    message:
      "Don't run `git commit`. Commit with the `dot_git_commit` tool (`dot git commit`), following the dot-git-commit skill.",
  },
  ...GUIDANCE,
];

/** What to try instead of a command the rules deny, when it is one of the known bad attempts. */
export const shellGuidance = (command: string): string | undefined =>
  GUIDANCE.find(({ matches }) => matches(command.trim()))?.message;

const shorten = (text: string): string => (text.length > 80 ? `${text.slice(0, 77)}...` : text);

/** The message that sends a command Code Mode covers to its tool, or undefined when none does. */
const redirect = (resources: readonly string[], catalogue: CodeModeCatalogue): string | undefined => {
  const covered = resources.flatMap((resource) => {
    const tools = coveringTools(resource, catalogue);

    return tools.length > 0 ? [{ resource, tools }] : [];
  });

  if (covered.length === 0) return undefined;

  const names = [...new Set(covered.flatMap(({ tools }) => tools.map((tool) => `\`${tool.path}\``)))].join(", ");
  const commands = covered.map(({ resource }) => `\`${shorten(resource.trim())}\``).join(", ");

  const directory = covered.some(({ tools }) => tools.some((tool) => tool.directory))
    ? " Pass the repository as `directory` where the tool takes one."
    : "";

  const writes = covered.some(({ tools }) => tools.some((tool) => tool.write))
    ? " The tool still asks the user before it writes anything."
    : "";

  return `${commands} would ask for approval in the shell. Code Mode covers it: call ${names} through \`execute\` instead.${writes}${directory}`;
};

export interface SteerOptions {
  /** The rules the request was judged under, so only the commands that ask are looked at. */
  readonly rules?: readonly PermissionRule[];
  /** The Code Mode tools each CLI has; without it nothing is redirected to a tool. */
  readonly catalogue?: CodeModeCatalogue;
}

/**
 * The message for a shell permission request that asks and has a proper route, or undefined. The
 * resources are the parsed commands of the request, so a pipeline is checked stage by stage.
 */
export const shellSteer = (
  action: string,
  resources: readonly string[],
  { rules, catalogue }: SteerOptions = {},
): string | undefined => {
  if (action !== "shell") return undefined;

  // A request can ask for a reason other than its commands, such as the directory they run in: then no command
  // is the one to redirect. Without the rules, only a request of one command is known to be what asked.
  const scope =
    rules === undefined
      ? resources.length === 1
        ? resources
        : []
      : resources.filter((resource) => evaluateRules(rules, "shell", resource) === "ask");

  for (const resource of scope) {
    const steer = STEERS.find(({ matches }) => matches(resource.trim()));

    if (steer !== undefined) return steer.message;
  }

  return catalogue === undefined ? undefined : redirect(scope, catalogue);
};
