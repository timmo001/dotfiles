type Session = {
  id: string;
  title?: string;
  location?: { directory?: string };
};

type Message = {
  type?: string;
  content?: Array<{ type?: string; text?: string }>;
};

type CommandOptions = {
  cwd?: string;
  stdin?: string;
};

type SessionsResponse = { data: Session[] };

type MessagesResponse = { data: Message[] };

type AnnotationDecision = { decision?: string };

type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

function isRecord(value: JsonValue): value is { [key: string]: JsonValue } {
  return value instanceof Object && !Array.isArray(value);
}

function isString(value: JsonValue): value is string {
  return Object.prototype.toString.call(value) === "[object String]";
}

function isSession(value: JsonValue): value is JsonValue & Session {
  return (
    isRecord(value) &&
    isString(value.id) &&
    (value.title === undefined || isString(value.title)) &&
    (value.location === undefined ||
      (isRecord(value.location) &&
        (value.location.directory === undefined ||
          isString(value.location.directory))))
  );
}

function isMessage(value: JsonValue): value is JsonValue & Message {
  return (
    isRecord(value) &&
    (value.type === undefined || isString(value.type)) &&
    (value.content === undefined ||
      (Array.isArray(value.content) &&
        value.content.every(
          (part) =>
            isRecord(part) &&
            (part.type === undefined || isString(part.type)) &&
            (part.text === undefined || isString(part.text)),
        )))
  );
}

export function opencodeBinary(home = process.env.HOME): string {
  if (!home) throw new Error("HOME is required to locate the OpenCode wrapper");

  return `${home}/.local/bin/opencode2`;
}

const opencode = opencodeBinary();

async function run(
  command: string,
  args: string[],
  options: CommandOptions = {},
): Promise<string> {
  const child = Bun.spawn([command, ...args], {
    cwd: options.cwd,
    stdin: options.stdin === undefined ? "ignore" : "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });

  if (options.stdin !== undefined && child.stdin) {
    void child.stdin.write(options.stdin);
    void child.stdin.end();
  }

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  if (exitCode !== 0) {
    throw new Error(stderr.trim() || `${command} exited ${exitCode}`);
  }

  if (stderr) process.stderr.write(stderr);

  return stdout.trim();
}

function parseSessions(source: string): SessionsResponse {
  const value: JsonValue = JSON.parse(source);

  if (
    !isRecord(value) ||
    !Array.isArray(value.data) ||
    !value.data.every(isSession)
  ) {
    throw new Error("Invalid OpenCode sessions response");
  }

  return { data: value.data };
}

function parseMessages(source: string): MessagesResponse {
  const value: JsonValue = JSON.parse(source);

  if (
    !isRecord(value) ||
    !Array.isArray(value.data) ||
    !value.data.every(isMessage)
  ) {
    throw new Error("Invalid OpenCode messages response");
  }

  return { data: value.data };
}

function parseDecision(source: string): AnnotationDecision {
  const value: JsonValue = JSON.parse(source);

  if (
    !isRecord(value) ||
    (value.decision !== undefined && !isString(value.decision))
  ) {
    throw new Error("Invalid Plannotator decision response");
  }

  return { decision: value.decision };
}

function paneTitle(value: string | undefined): string {
  return (value || "").replace(/^OC\s*\|\s*/, "").replace(/…$/, "").trim();
}

export function resolveSession(
  sessions: Session[],
  directory: string,
  terminalTitle?: string,
): Session {
  const directoryMatches = sessions.filter(
    (session) => session.location?.directory === directory,
  );

  if (directoryMatches.length === 1) return directoryMatches[0];

  const title = paneTitle(terminalTitle);

  const titleMatches = title
    ? directoryMatches.filter((session) => session.title?.startsWith(title))
    : [];

  if (titleMatches.length === 1) return titleMatches[0];

  throw new Error(
    directoryMatches.length === 0
      ? `No active OpenCode session found for ${directory}`
      : `Multiple active OpenCode sessions found for ${directory}`,
  );
}

export function lastAssistantText(messages: Message[]): string {
  for (const message of messages) {
    if (message.type !== "assistant") continue;

    const text = (message.content || [])
      .filter((part) => part.type === "text" && part.text)
      .map((part) => part.text)
      .join("\n")
      .trim();

    if (text) return text;
  }

  throw new Error(
    "No assistant response found in the active OpenCode session",
  );
}

async function sessions(): Promise<Session[]> {
  return parseSessions(await run(opencode, ["api", "get", "/api/session"]))
    .data;
}

async function deliverToTerminal(
  terminal: string,
  message: string,
): Promise<void> {
  if (!message) return;
  await run("hc", ["send", terminal, message]);
}

function flag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);

  return index === -1 ? undefined : process.argv[index + 1];
}

async function lastResponse(cwd: string, session: Session): Promise<string> {
  const messages = parseMessages(
    await run(opencode, [
      "api",
      "get",
      `/api/session/${session.id}/message`,
    ]),
  ).data;

  return run(
    "plannotator",
    ["annotate-last", "--stdin", "--gate", "--json"],
    { cwd, stdin: lastAssistantText(messages) },
  );
}

// Started by the dot-plannotator mod in herdr-app through `hc run --cwd`,
// so the working directory is the agent's and replies go back through hc.
async function main(): Promise<void> {
  const mode = process.argv[2];
  const terminal = flag("terminal") ?? process.env.HC_TERMINAL_ID;

  if ((mode !== "review" && mode !== "last") || !terminal) {
    throw new Error(
      "Usage: runner.ts review|last --terminal <t> [--session <id>]",
    );
  }

  const cwd = process.cwd();

  if (mode === "review") {
    const feedback = await run("plannotator", ["review"], { cwd });

    if (feedback !== "Review session closed without feedback.") {
      await deliverToTerminal(terminal, feedback);
    }

    return;
  }

  const id = flag("session");
  const session = id ? { id } : resolveSession(await sessions(), cwd);
  const response = await lastResponse(cwd, session);

  if (parseDecision(response).decision !== "dismissed") {
    await deliverToTerminal(terminal, response);
  }
}

if (import.meta.main) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    Bun.spawnSync(["notify-send", "Plannotator", message]);
    process.exit(1);
  });
}
