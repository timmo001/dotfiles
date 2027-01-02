/**
 * @file Exposes everyday CLIs and Effect clients as typed Code Mode tools, and judges wrapped shell commands (`bash -c`, `ssh`, `xargs` and the like) by the permission rules.
 */

import { resolve } from "node:path";
import { Plugin } from "@opencode/plugin/effect";
import type { PermissionEvaluation } from "@opencode/plugin/effect/permission";
import { Tool } from "@opencode/schema/tool";
import { Effect, Option, Result, Schema } from "effect";
import { argRecord, stringArg } from "../lib/guard-paths";
import { blockedCommandLine, loadProtectedFiles } from "./env-protection";
import { ghJobs } from "./lib/cli-tools/gh";
import { registeredCatalogue } from "./lib/cli-tools/catalogue";
import { gitNamespace } from "./lib/cli-tools/git";
import { externalDirectory } from "./lib/cli-tools/external-directory";
import { hyprctlNamespace } from "./lib/cli-tools/hyprctl";
import { loadAgentTools, loadDotTools } from "./lib/cli-tools/dot";
import { jobsNamespace } from "./lib/cli-tools/jobs";
import { denialMessage } from "./lib/cli-tools/denial-message";
import { markAgentMade, markMovedAsTheirs, newWorktrees } from "./lib/cli-tools/agent-worktrees";
import { removalLoses } from "./lib/cli-tools/git-saved";
import { askedMessage } from "./lib/cli-tools/asked-message";
import { type AskedPart, judgeShell, LISTED_ACTION, loadParser, type ShellVerdict } from "./lib/cli-tools/wrapped-commands";
import { miseNamespace } from "./lib/cli-tools/mise";
import { omarchyNamespace } from "./lib/cli-tools/omarchy";
import { opencode2Namespace } from "./lib/cli-tools/opencode2";
import {
  aubeNamespace,
  bunNamespace,
  npmNamespace,
  pnpmNamespace,
  yarnNamespace,
} from "./lib/cli-tools/package-managers";
import { pacmanNamespace } from "./lib/cli-tools/pacman";
import { type PermissionRule, strictest } from "./lib/cli-tools/permission-policy";
import { pitchforkNamespace } from "./lib/cli-tools/pitchfork";
import { type CodeModeCatalogue, type CodeModeTool, shellNudge } from "./lib/cli-tools/shell-nudge";
import { shellSteer } from "./lib/cli-tools/shell-steer";
import { readDenied, sqliteNamespace } from "./lib/cli-tools/sqlite";
import { systemdNamespace } from "./lib/cli-tools/systemd";
import {
  CliInput,
  type CliNamespace,
  type CliTool,
  type CliToolAccess,
  type ClientNamespace,
  type ClientTool,
  type Namespace,
  runCliOutput,
  type ShellLine,
  strictToolInput,
} from "./lib/cli-tools/tool";
import { blockedDenial, recordDenial as recordRuleDenial } from "./lib/permission-audit/prompts";
import { callFields, claimRefusal, hinted, refused } from "./lib/permission-audit/record";

/** A tool result's content with a note for the agent added at the end. */
const withNote = (content: Tool.Result["content"], note: string) =>
  Array.isArray(content)
    ? [...content, { type: "text" as const, text: note }]
    : Schema.is(Schema.String)(content)
      ? `${content}\n\n${note}`
      : note;

/** CLIs, besides dot, whose Code Mode tools come from their own `agent tools --json`. */
const manifestCommands = [
  {
    command: "files",
    description:
      "The files R2 bucket: public/ served at files.timmo.dev, private/ only through R2. List, read, download, upload, link to and delete files.",
  },
] as const;

/** What a typed tool hands the shell hook in place of a shell call's line: only plugins set a request's metadata. */
const TypedRequest = Schema.Struct({
  typedLine: Schema.Struct({ line: Schema.String, directory: Schema.String, swaps: Schema.Array(Schema.String) }),
});

const decodeTypedRequest = Schema.decodeUnknownOption(TypedRequest);

export default Plugin.define({
  id: "cli-tools",
  effect: (context) =>
    Effect.gen(function* () {
      const dotTools = yield* loadDotTools.pipe(Effect.result);
      const protectedFiles = yield* loadProtectedFiles;
      const parser = loadParser();

      if (Result.isFailure(dotTools))
        yield* Effect.logWarning(`cli-tools: no dot tools: ${dotTools.failure.message}`);

      // CLIs that describe their own tools with `agent tools --json`, loaded when installed.
      const manifestNamespaces = yield* Effect.forEach(
        manifestCommands.filter((entry) => Bun.which(entry.command) !== null),
        (entry) =>
          loadAgentTools(entry.command).pipe(
            Effect.map(({ tools, jobs }) => ({
              namespace: { kind: "cli", command: entry.command, description: entry.description, tools } as const,
              jobs,
            })),
            Effect.tapError((error) =>
              Effect.logWarning(`cli-tools: no ${entry.command} tools: ${error.message}`),
            ),
            Effect.option,
          ),
        { concurrency: "unbounded" },
      ).pipe(Effect.map((loaded) => loaded.flatMap((entry) => (Option.isSome(entry) ? [entry.value] : []))));

      const ownNamespaces: readonly Namespace[] = [
        {
          kind: "cli",
          command: "dot",
          description:
            "The dot dotfiles CLI: tracked repositories, pull request queues, sessions, services, Herdr, skills and machine health.",
          tools: Result.isSuccess(dotTools) ? dotTools.success.tools : [],
        },
        ...manifestNamespaces.map((entry) => entry.namespace),
        systemdNamespace,
        hyprctlNamespace,
        pitchforkNamespace,
        miseNamespace,
        pnpmNamespace,
        bunNamespace,
        npmNamespace,
        aubeNamespace,
        yarnNamespace,
        omarchyNamespace,
        gitNamespace,
        sqliteNamespace,
        opencode2Namespace,
        pacmanNamespace,
      ];

      const namespaces: readonly Namespace[] = [
        ...ownNamespaces,
        jobsNamespace([
          ...ownNamespaces.filter((namespace): namespace is ClientNamespace => namespace.kind === "client"),
          ...ownNamespaces.flatMap((namespace): CliNamespace[] => {
            if (namespace.kind !== "cli") return [];

            if (namespace.command === "dot")
              return [Result.isSuccess(dotTools) ? { ...namespace, tools: dotTools.success.jobs } : namespace];

            const manifest = manifestNamespaces.find((entry) => entry.namespace.command === namespace.command);

            return [manifest === undefined ? namespace : { ...namespace, tools: manifest.jobs }];
          }),
          ghJobs,
        ]),
      ];

      // OpenCode's prompt only shows the action for plugin permissions, so the action names the
      // tool and what it acts on; rules match it with `<namespace>.write *`.
      const assertWrite = (
        namespace: string,
        access: CliToolAccess,
        call: Tool.Context,
        target: string,
        resource: string,
        command: string,
        alwaysAsk = false,
      ) => {
        if (access !== "write") return Effect.void;

        return context.permission
          .assert({
            sessionID: call.sessionID,
            agent: call.agent,
            action: `${namespace}.write ${target}`,
            resources: [resource],
            // An empty save list keeps "always" from being stored, so the next call asks again.
            save: alwaysAsk ? [] : [resource],
            metadata: { command },
            source: { type: "tool", messageID: call.messageID, id: call.id },
          })
          // Logged here too: a Code Mode program can catch the refusal, so its call never fails.
          .pipe(Effect.tapError((error) => recordRuleDenial(context, call, error)));
      };

      const sessionDirectory = (call: Tool.Context) =>
        context.session.get({ sessionID: call.sessionID }).pipe(
          Effect.map((session) => session.location.directory),
          Effect.mapError(
            (error) => new Tool.Error({ message: "Could not read the session's directory", error }),
          ),
        );

      // Notes for the agent about calls redirected to another namespace's tool, by Code Mode call:
      // the tools a Code Mode program calls share its execute call's ID.
      const redirectNotes = new Map<Tool.CallID, string[]>();

      // The shell's rules on a command a typed tool runs: the same request a shell call makes, which the hook below
      // judges line and all, after the secrets guard that reads shell calls.
      const assertShell = (shell: ShellLine, call: Tool.Context) =>
        Effect.gen(function* () {
          const blocked = blockedCommandLine(shell.line, shell.directory, protectedFiles);

          if (blocked !== undefined) return yield* Effect.fail(new Tool.Error({ message: blocked }));

          yield* context.permission
            .assert({
              sessionID: call.sessionID,
              agent: call.agent,
              action: "shell",
              resources: [shell.command],
              save: shell.swaps.length > 0 ? [] : [shell.command],
              metadata: { command: shell.line, typedLine: shell },
              source: { type: "tool", messageID: call.messageID, id: call.id },
            })
            .pipe(
              Effect.tapError((error) => recordRuleDenial(context, call, error)),
              Effect.catch((error) =>
                Effect.gen(function* () {
                  const rules = yield* readRules(call);

                  const message =
                    rules === undefined
                      ? undefined
                      : yield* Effect.promise(() => denialMessage(error.error, rules, parser));

                  return yield* Effect.fail(message === undefined ? error : new Tool.Error({ message, error: error.error }));
                }),
              ),
            );
        });

      // A call working outside the session's directory asks core's `external_directory` request, as a shell call does.
      const assertDirectory = (directory: string, base: string, call: Tool.Context) =>
        Effect.gen(function* () {
          const resource = yield* Effect.promise(() => externalDirectory(directory, base));

          if (resource === undefined) return;

          yield* context.permission
            .assert({
              sessionID: call.sessionID,
              agent: call.agent,
              action: "external_directory",
              resources: [resource],
              save: [resource],
              metadata: {},
              source: { type: "tool", messageID: call.messageID, id: call.id },
            })
            .pipe(Effect.tapError((error) => recordRuleDenial(context, call, error)));
        });

      const executeClient = (namespace: ClientNamespace, tool: ClientTool) => {
        return (input: CliInput, call: Tool.Context) =>
          Effect.gen(function* () {
            const directory = yield* sessionDirectory(call);

            // Before preparing, which can already read the directory.
            if (tool.directory === true && Schema.is(Schema.String)(input.directory))
              yield* assertDirectory(input.directory, directory, call);

            const prepared = yield* tool.prepare(input, { directory, sessionID: call.sessionID });

            if (prepared.directory !== undefined) yield* assertDirectory(prepared.directory, directory, call);

            if (prepared.reads !== undefined) {
              const rules = yield* readRules(call);

              if (rules === undefined || readDenied(rules, prepared.reads, directory))
                return yield* Effect.fail(
                  new Tool.Error({
                    message:
                      rules === undefined
                        ? "Could not read the permission rules, so nothing was read"
                        : `The read rules deny ${prepared.reads.at(-1)}`,
                  }),
                );
            }

            const permission = prepared.redirect ?? prepared.permission;
            const owner = permission?.namespace ?? namespace.command;
            const name = permission?.tool ?? tool.name;
            const target = prepared.resource === undefined ? name : `${name} ${prepared.resource}`;

            if (prepared.shell !== undefined) yield* assertShell(prepared.shell, call);

            yield* assertWrite(
              owner,
              prepared.access ?? tool.access,
              call,
              target,
              `${owner}_${target}`,
              prepared.summary,
              tool.alwaysAsk || prepared.permission?.alwaysAsk,
            );

            const output = yield* prepared.run;
            const { redirect } = prepared;

            if (redirect !== undefined) {
              const note = `cli-tools: ${namespace.command}.${tool.name} ran tools.${redirect.namespace}.${redirect.tool}(${JSON.stringify(redirect.input)}) instead, since ${redirect.reason}. Call that directly next time.`;

              redirectNotes.set(call.id, [...(redirectNotes.get(call.id) ?? []), note]);
              yield* hinted(context, call.sessionID, {
                agent: call.agent,
                call: call.id,
                action: `${namespace.command}.${tool.name}`,
                refusedBy: "cli-tools",
                message: note,
              });
            }

            return { output };
          });
      };

      const execute = (namespace: CliNamespace, tool: CliTool) => {
        const id = `${namespace.command}_${tool.name}`;

        return (input: CliInput, call: Tool.Context) =>
          Effect.gen(function* () {
            const invocation = yield* tool.invocation(input);
            const commandLine = [namespace.command, ...invocation.args].join(" ");

            if (invocation.cwd !== undefined)
              yield* assertDirectory(invocation.cwd, yield* sessionDirectory(call), call);

            yield* assertWrite(
              namespace.command,
              tool.access,
              call,
              tool.name,
              id,
              invocation.cwd === undefined ? commandLine : `${commandLine} (in ${invocation.cwd})`,
              tool.alwaysAsk,
            );

            const output = yield* runCliOutput(namespace.command, invocation.args, {
              cwd: invocation.cwd ?? (yield* sessionDirectory(call)),
              stdin: invocation.stdin,
              timeout: tool.timeout,
              json: tool.json,
              exitCodes: tool.exitCodes,
              // Like the shell tool, so commands such as `dot session status` can find the session.
              env: { OPENCODE_SESSION_ID: call.sessionID },
            });

            return { output };
          });
      };

      const enabled = yield* Effect.forEach(
        namespaces,
        (namespace) =>
          namespace.kind === "cli"
            ? Effect.succeed(namespace.tools.length > 0 && Bun.which(namespace.command) !== null)
            : namespace.available,
        { concurrency: "unbounded" },
      );

      const clientToolsEnabled = yield* Effect.forEach(
        namespaces,
        (namespace, index) =>
          namespace.kind === "client" && enabled[index]
            ? Effect.filter(namespace.tools, (tool) => tool.available ?? Effect.succeed(true), {
                concurrency: "unbounded",
              })
            : Effect.succeed([]),
        { concurrency: "unbounded" },
      );

      const toolOptions = (namespace: Namespace, tool: CliTool | ClientTool) => {
        const base = { namespace: namespace.command, codemode: { pinned: tool.pinned } } as const;

        return tool.access === "write" ? { ...base, permission: `${namespace.command}.write` } : base;
      };

      const decodeInput = Schema.decodeUnknownEffect(CliInput);

      const invalidInput = (error: Schema.SchemaError) =>
        new Tool.Error({ message: `Invalid input: ${error.message}` });

      yield* context.tool.transform((draft) => {
        namespaces.forEach((namespace, index) => {
          if (!enabled[index]) return;

          draft.namespace({ name: namespace.command, description: namespace.description });

          if (namespace.kind === "client") {
            for (const tool of clientToolsEnabled[index] ?? []) {
              const run = executeClient(namespace, tool);
              draft.add({
                name: tool.name,
                description: tool.description,
                input: strictToolInput(tool.input),
                output: Schema.Unknown,
                options: toolOptions(namespace, tool),
                execute: (input, call) =>
                decodeInput(input).pipe(
                  Effect.mapError(invalidInput),
                  Effect.flatMap((decoded) => run(decoded, call)),
                ),
              });
            }

            return;
          }

          for (const tool of namespace.tools) {
            const run = execute(namespace, tool);
            draft.add({
              name: tool.name,
              description: tool.description,
              input: strictToolInput(tool.input),
              output: tool.json ? Schema.Unknown : Schema.String,
              options: toolOptions(namespace, tool),
              execute: (input, call) =>
                decodeInput(input).pipe(
                  Effect.mapError(invalidInput),
                  Effect.flatMap((decoded) => run(decoded, call)),
                ),
            });
          }
        });
      });

      // What this plugin knows about its own tools that a registration doesn't say: whether each takes a directory.
      const known: CodeModeCatalogue = namespaces.reduce((map, namespace, index) => {
        if (!enabled[index]) return map;

        const tools = namespace.kind === "client" ? (clientToolsEnabled[index] ?? []) : namespace.tools;

        return map.set(
          namespace.command,
          new Map([
            ...(map.get(namespace.command) ?? []),
            ...tools.map((tool): [string, CodeModeTool] => [
              tool.name,
              { directory: tool.directory ?? false, write: tool.access === "write" },
            ]),
          ]),
        );
      }, new Map<string, ReadonlyMap<string, CodeModeTool>>());

      // Every Code Mode tool OpenCode has registered, from every plugin, read when it's needed: other plugins
      // register theirs after this one, so a list made now would miss them.
      const listed = context.tool.list().pipe(Effect.map((registered) => registeredCatalogue(registered, known)));

      // The agent's and session's rules as core layers them, for judging a command the request didn't name.
      // Undefined when they can't be read: the hook then keeps the effect it was given.
      const readRules = (event: { readonly sessionID: Tool.Context["sessionID"]; readonly agent?: Tool.Context["agent"] }) =>
        Effect.gen(function* () {
          const session = yield* context.session.get({ sessionID: event.sessionID });
          const agentID = event.agent ?? session.agent;

          if (agentID === undefined) return undefined;

          const { data } = yield* context.agent.get({ agentID });
          const rules: readonly PermissionRule[] = [...data.permissions, ...(session.permissions ?? [])];

          return rules;
        }).pipe(Effect.catchCause(() => Effect.succeed(undefined)));

      // Each shell call's command line, for what the resources leave out, where it runs, and what was approved
      // for it.
      const calls = new Map<
        string,
        { readonly line: string; readonly workdir: string; readonly approved: Set<string>; readonly adds: readonly string[] }
      >();

      const decodeShellInput = Schema.decodeUnknownOption(Schema.Struct({ command: Schema.String }));
      const isUpkeepRun = Schema.is(Schema.Struct({ upkeep: Schema.Struct({ run: Schema.String }) }));

      yield* context.tool.hook("execute.before", (event) =>
        Effect.gen(function* () {
          if (event.tool !== "shell" && event.tool !== "bash") return;

          const input = decodeShellInput(event.input);

          if (Option.isNone(input)) return;

          // A call that is stopped never reaches execute.after, so the oldest make way.
          if (calls.size >= 200) calls.delete(calls.keys().next().value ?? "");

          const line = input.value.command;
          const workdir = stringArg(argRecord(event.input).workdir);

          // Looked at before the line runs, to mark only the worktrees it makes.
          const adds = !line.includes("worktree")
            ? []
            : yield* context.session.get({ sessionID: event.sessionID }).pipe(
                Effect.map((session) => resolve(session.location.directory, workdir)),
                Effect.tap((directory) => Effect.promise(() => markMovedAsTheirs(line, directory))),
                Effect.map((directory) => newWorktrees(line, directory)),
                Effect.orElseSucceed((): readonly string[] => []),
              );

          calls.set(event.id, { line, workdir, approved: new Set(), adds });
        }),
      );

      // Commands wrapped in `env`, `bash -c`, `xargs` and the like reach the rules as one resource, so their own
      // rules never run on them: judge every command the line runs. A command that would only ask, with a proper
      // route, is denied with that route: the agent retries instead of waiting on a prompt. One the rules list
      // under `shell.listed` gets a prompt of its own, raised here, after every deny. Requests the rules
      // themselves deny never reach this hook, so they carry no message.
      // Each denial goes in the audit log once.
      const recordDenial = (event: PermissionEvaluation) =>
        claimRefusal(event.sessionID, event.source?.id, event.action, event.resources)
          ? refused(context, event.sessionID, {
              agent: event.agent,
              call: event.source?.id,
              action: event.action,
              resources: event.resources,
              refusedBy: "cli-tools",
              message: event.message,
            })
          : Effect.void;

      yield* context.permission.hook("evaluate", (event) =>
        Effect.gen(function* () {
          if (event.action !== "shell" || event.effect === "deny") return;

          const rules = yield* readRules(event);
          const catalogue = yield* listed;

          // A typed tool's request carries its own line. Its calls share their `execute` call's ID.
          const typed = Option.getOrUndefined(decodeTypedRequest(event.metadata))?.typedLine;

          const call =
            typed !== undefined
              ? { line: typed.line, workdir: typed.directory, approved: new Set<string>() }
              : calls.get(event.source?.id ?? "");

          const incoming = event.effect;

          const location =
            call === undefined
              ? undefined
              : yield* context.session.get({ sessionID: event.sessionID }).pipe(
                  Effect.map((session) => session.location.directory),
                  Effect.orElseSucceed(() => undefined),
                );

          // A `~` in the workdir is left unread.
          const directory =
            call === undefined || location === undefined || call.workdir.startsWith("~")
              ? undefined
              : resolve(location, call.workdir);

          const asked: AskedPart[] = [];

          const verdict: ShellVerdict = yield* Effect.tryPromise(() =>
            judgeShell({
              resources: event.resources,
              line: call?.line,
              directory,
              location,
              incoming,
              rules,
              steer: (commands, rules) => shellSteer(event.action, commands, { rules, catalogue }),
              loses: removalLoses,
              report: (part) => asked.push(part),
              parser,
            }),
          ).pipe(
            // Reading the line and git's answers have their own, shorter limits, whose verdicts are more exact.
            Effect.timeout("45 seconds"),
            Effect.orElseSucceed((): ShellVerdict => ({ effect: strictest([incoming, "ask"]), listed: [] })),
          );

          // A variable that changes what runs makes an ask of what the rules would let go.
          const swaps = verdict.effect === "allow" ? (typed?.swaps ?? []) : [];
          const effect = swaps.length > 0 ? "ask" : verdict.effect;

          event.effect = effect;
          // A prompt shows its message, so an ask says which part of the line it is for.
          event.message =
            swaps.length > 0
              ? `${swaps.join(", ")} can change what this runs.`
              : (verdict.message ?? (verdict.effect === "ask" ? askedMessage(asked) : undefined));

          // An Upkeep run has nobody to answer for rules that can't be read, so it is refused.
          if (rules === undefined && verdict.effect === "ask") {
            const metadata = yield* context.session.get({ sessionID: event.sessionID }).pipe(
              Effect.map((session) => session.metadata),
              Effect.orElseSucceed(() => undefined),
            );

            if (isUpkeepRun(metadata)) {
              event.effect = "deny";
              event.message = "The permission rules of this run couldn't be read, so the command is refused.";
              yield* recordDenial(event);

              return;
            }
          }

          const unapproved = verdict.listed.filter((command) => !call?.approved.has(command));

          if (unapproved.length === 0) {
            if (verdict.effect === "deny") yield* recordDenial(event);

            return;
          }

          // Denied until approved, so that whatever stops the prompt leaves the command refused.
          event.effect = "deny";

          yield* context.permission
            .assert({
              sessionID: event.sessionID,
              agent: event.agent,
              source: event.source,
              action: LISTED_ACTION,
              resources: unapproved,
              // As in `assertWrite`: nothing is saved, so the next call asks again.
              save: [],
              metadata: { required: true },
            })
            .pipe(
              Effect.matchEffect({
                onFailure: (error) =>
                  Effect.suspend(() => {
                    event.message = error.message;

                    // A rejected prompt is already an answer in the log; only a deny rule is a refusal.
                    if (blockedDenial(error) !== undefined) return recordDenial(event);

                    claimRefusal(event.sessionID, event.source?.id, event.action, event.resources);

                    return Effect.void;
                  }),
                onSuccess: () =>
                  Effect.sync(() => {
                    event.effect = effect;

                    for (const command of unapproved) call?.approved.add(command);
                  }),
              }),
            );
        }),
      );

      // A shell command the rules deny only says "Permission denied: shell". When one of the denied commands has a
      // steer, the agent gets that text instead. Only the message changes: the failure keeps its type and its
      // underlying denial, and anything unexpected leaves it as it was.
      yield* context.tool.hook("execute.after", (event) =>
        Effect.gen(function* () {
          if (event.tool !== "shell" && event.tool !== "bash") return;

          // A line can fail after its `git worktree add` worked, so this doesn't depend on the status.
          for (const path of calls.get(event.id)?.adds ?? []) markAgentMade(path);

          calls.delete(event.id);

          if (event.status !== "error") return;

          const rules = yield* readRules(event);

          if (rules === undefined) return;

          const cause = event.error.error;
          const message = yield* Effect.promise(() => denialMessage(cause, rules, parser));

          if (message === undefined) return;

          event.error = new Tool.Error({
            message,
            error: event.error.error,
            metadata: event.error.metadata,
          });
        }),
      );

      // Background shells are how long runs stay out of the foreground, so they keep the shell.
      yield* context.tool.hook("execute.after", (event) =>
        Effect.gen(function* () {
          if (event.tool !== "shell" && event.tool !== "bash") return;

          if (event.status !== "completed") return;

          const args = argRecord(event.input);

          if (args.background === true) return;

          const workdir = stringArg(args.workdir);

          // A workdir other than the session's needs the tool's directory input to run there.
          const directory =
            workdir === ""
              ? undefined
              : yield* context.session.get({ sessionID: event.sessionID }).pipe(
                  Effect.map(({ location }) => {
                    const resolved = resolve(location.directory, workdir);

                    return resolved === resolve(location.directory) ? undefined : resolved;
                  }),
                  Effect.orElseSucceed(() => undefined),
                );

          const nudge = shellNudge(stringArg(args.command), yield* listed, directory);

          if (nudge === undefined) return;

          event.result = { ...event.result, content: withNote(event.result.content, nudge) };

          yield* hinted(context, event.sessionID, { ...callFields(event), refusedBy: "cli-tools", message: nudge });
        }),
      );

      yield* context.tool.hook("execute.after", (event) =>
        Effect.sync(() => {
          if (event.tool !== "execute") return;

          const notes = redirectNotes.get(event.id);

          if (notes === undefined) return;

          redirectNotes.delete(event.id);

          if (event.status !== "completed") return;

          event.result = { ...event.result, content: withNote(event.result.content, notes.join("\n")) };
        }),
      );
    }),
});
