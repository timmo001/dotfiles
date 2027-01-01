/** The commit subjects for saved app-written files, named after this machine. */
import { hostname } from "os";
import {
  countSettingsChange,
  describeSettingsChange,
  type SettingsChange,
} from "./appWrittenSettings.js";
import { currentOmarchyHost } from "./omarchyHost.js";

/** The machine's name as the Inbox line says it, such as `Station` or `Desktop`. */
export function machineName(): string {
  const raw =
    currentOmarchyHost() ?? hostname().split(".")[0] ?? "this machine";

  const name = raw.replace(/^arch-/, "");

  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The name of the app a file belongs to: its top-level directory, without a machine suffix such as `--desktop`. */
const appName = (file: string) =>
  (file.includes("/") ? (file.split("/")[0] ?? file) : file).replace(
    /--.*$/,
    "",
  );

/** Where a subject should stay under, as dot git commit warns above it. */
const SUBJECT_AIM = 60;

/**
 * The commit subject for one file's change: its summary when that fits, else
 * how many settings changed, and never ending in a full stop (the gateway
 * refuses one). The full list goes in the Inbox line.
 */
export function commitSubject(file: string, change: SettingsChange): string {
  const head = `Save ${machineName()}'s ${appName(file)}: `;
  const summary = describeSettingsChange(change).replace(/[.\s]+$/, "");
  const count = countSettingsChange(change);

  return head.length + summary.length <= SUBJECT_AIM
    ? `${head}${summary}`
    : `${head}${count} ${count === 1 ? "setting" : "settings"} changed`;
}

/**
 * The commit subject for a file that only changed in its volatile fields.
 * GitHub skips CI for a whole push when the newest commit says `[skip ci]`.
 */
export const churnSubject = (file: string) =>
  `Save ${machineName()}'s ${appName(file)} sync state [skip ci]`;
