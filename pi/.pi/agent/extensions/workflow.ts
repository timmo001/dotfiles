import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const execFileAsync = promisify(execFile);

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

function isRecord(value: JsonValue): value is { [key: string]: JsonValue } {
	return value instanceof Object && !Array.isArray(value);
}

function isString(value: JsonValue): value is string {
	return Object.prototype.toString.call(value) === "[object String]";
}

function parseSpaceId(source: string): string | undefined {
	const parsed: JsonValue = JSON.parse(source);

	if (!isRecord(parsed) || !isRecord(parsed.labels)) return undefined;

	const value = parsed.labels["herdr.space"];

	return isString(value) ? value : undefined;
}

const buildContinuationPrompt = (reason: "manual" | "threshold" | "overflow") =>
	`Compaction has completed (${reason}). Reconstruct the active task from the summary and retained context, reconcile it with the current worktree, then immediately continue the next unfinished step. Briefly state the recovered context before continuing. Do not wait for another user prompt unless the task is genuinely ambiguous or blocked.`;

const runCmd = async (command: string, ...args: string[]) =>
	execFileAsync(command, args, {
		cwd: process.cwd(),
		env: process.env,
	});

export default function workflow(pi: ExtensionAPI) {
	const pendingTimers = new Set<ReturnType<typeof setTimeout>>();

	pi.on("session_compact", (event) => {
		if (event.reason === "overflow" && event.willRetry) return;

		const timer = setTimeout(() => {
			pendingTimers.delete(timer);
			pi.sendUserMessage(buildContinuationPrompt(event.reason), {
				deliverAs: "followUp",
			});
		}, 0);

		pendingTimers.add(timer);
	});

	pi.on("session_shutdown", () => {
		for (const timer of pendingTimers) clearTimeout(timer);
		pendingTimers.clear();
	});

	pi.registerCommand("research-tab", {
		description: "Open a background Pi research tab in the current Herdr space",
		handler: async (args, ctx) => {
			const topic = args.trim();
			const terminalId = process.env.HC_TERMINAL_ID;

			if (!topic) {
				ctx.ui.notify("Usage: /research-tab <topic>", "warning");

				return;
			}

			if (!terminalId) {
				ctx.ui.notify("Research tabs require Pi to run inside herdr-core (hc)", "error");

				return;
			}

			try {
				const spaceId = parseSpaceId((await runCmd("hc", "get", terminalId, "--json")).stdout);
				const prompt = `Research this topic using primary sources. Return concise findings with citations, material caveats, and the smallest useful next step. Do not modify files.\n\nTopic: ${topic}`;
				const tabName = `Research: ${topic.slice(0, 48)}`;

				if (spaceId) {
					await runCmd(
						"herdr-app",
						"do",
						"tab.new",
						JSON.stringify({
							space: spaceId,
							name: tabName,
							folder: process.cwd(),
							argv: ["pi"],
							task: prompt,
							focus: false,
						}),
					);
					ctx.ui.notify(`Research started in background tab: ${tabName}`, "info");
				} else {
					const name = `research_${Date.now().toString(36)}`;
					await runCmd(
						"hc",
						"run",
						"--bg",
						"--name",
						name,
						"--cwd",
						process.cwd(),
						"pi",
						prompt,
					);
					ctx.ui.notify(`Research started in background terminal: ${name}`, "info");
				}
			} catch (error) {
				ctx.ui.notify(
					error instanceof Error ? `Could not start research tab: ${error.message}` : "Could not start research tab",
					"error",
				);
			}
		},
	});
}
