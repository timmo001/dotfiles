/** @file Which running systemd units a session started itself. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Every process in a control group and the groups below it. */
const processesIn = (group: string): readonly string[] => [
  ...readFileSync(join(group, "cgroup.procs"), "utf8").split("\n").filter((pid) => pid !== ""),
  ...readdirSync(group, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => processesIn(join(group, entry.name))),
];

/**
 * Whether a session started everything in the control group at `group`. Each command an agent runs has its session's
 * ID in its environment, and so has what it starts, such as a `systemd-run --scope`.
 */
export const startedBy = (group: string, sessionID: string, proc = "/proc"): boolean => {
  try {
    const processes = processesIn(group);

    return (
      processes.length > 0 &&
      processes.every((pid) =>
        readFileSync(join(proc, pid, "environ"), "utf8").split("\0").includes(`OPENCODE_SESSION_ID=${sessionID}`),
      )
    );
  } catch {
    return false;
  }
};
