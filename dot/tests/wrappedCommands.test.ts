import { describe, expect, test } from "bun:test";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import type { PermissionRule } from "../../agents/.config/opencode/plugins/lib/cli-tools/permission-policy";
import { shellNudge } from "../../agents/.config/opencode/plugins/lib/cli-tools/shell-nudge";
import {
  judgeShell,
  loadParser,
} from "../../agents/.config/opencode/plugins/lib/cli-tools/wrapped-commands";
import { SETS_FIRST } from "./tear/wrappings";

const shell = (
  resource: string,
  effect: PermissionRule["effect"],
): PermissionRule => ({ action: "shell", resource, effect });

const listed = (resource: string): PermissionRule => ({
  action: "shell.listed",
  resource,
  effect: "ask",
});

const rules: PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  shell("env *", "ask"),
  shell("timeout *", "ask"),
  shell("gh *", "ask"),
  shell("gh pr view*", "allow"),
  shell("gh auth *", "deny"),
  shell("env MODE=dry bash -c 'gh mytool *'", "allow"),
  listed("op read *"),
  listed("docker stop immich*"),
  listed("ha core restart*"),
  listed("ha host reboot*"),
  listed("ha-bridge homeassistant stop*"),
  listed("ha-bridge hassio host_*"),
];

const parser = loadParser();

/**
 * What a request comes to when it reaches the rules as one command, which they allow unless `incoming` says
 * otherwise.
 */
const judge = (line: string, incoming: PermissionRule["effect"] = "allow") =>
  judgeShell({ resources: [line], line, incoming, rules, parser });

const effect = async (line: string, incoming?: PermissionRule["effect"]) =>
  (await judge(line, incoming)).effect;

describe("a wrapped shell command", () => {
  test.each([
    'bash -lc "cd /tmp && gh pr comment 1 -b x"',
    "bash -c $'gh pr comment 1 -b \\'x\\''",
    "eval 'gh pr comment 1 -b x'",
    "xargs -I{} gh pr comment 1 -b {}",
    "xargs -I{} sh -c '{}'",
    "find . -name x -exec gh pr comment 1 -b {} \\;",
    "setsid nice -n 5 mise x -- dot run --timeout 5s -- gh pr comment 1",
    "mise x -c 'gh pr comment 1'",
    "bash <<'EOF'\ngh pr comment 1\nEOF",
    "ssh host 'gh pr comment 1'",
    "ssh -o ConnectTimeout=5 host gh pr comment 1",
    "ssh -o A=1 -o B=2 -o C=3 -o D=4 -o E=5 -o F=6 host gh pr comment 1",
    "ssh host 'cd /tmp && gh pr comment 1'",
    "bash -c 'for i in 1 2; do echo \"$(gh pr comment $i)\"; done'",
    "/usr/bin//gh pr comment 1 -b x",
    "nice /usr/bin/gh pr comment 1",
    ">/dev/null gh pr comment 1",
    "time -p gh pr comment 1",
    "B=echo; eval 'B=gh'; $B pr comment 1",
    "B=echo; printf -vB gh; $B pr comment 1",
    "B=echo; read B; $B pr comment 1",
    "bash -c '((gh pr comment 1) && (true))'",
    "bash -c 'echo \"'",
    "env -C relative ls",
    'g="gh pr"; $=g comment 1',
    "bash -c 'timeout 5 gh pr comment 1'",
    "ssh host $CMD",
    "ssh host 'h=/opt/bin/hex; $(pick) list'",
    'g="gh pr"; $g comment 1',
    "ssh -o BatchMode=yes host 'for i in 1; do gh pr comment $i; done'",
    'ssh -o BatchMode=yes host "echo \'x"',
    "sudo -u root gh pr comment 1",
    "doas gh pr comment 1",
    "pkexec bash -c 'gh pr comment 1'",
  ])("asks: %s", async (line) => {
    expect(await effect(line)).toBe("ask");
  });

  test.each([
    "G=$(which gh); $G pr comment 1",
    "env X=1 $(which gh) pr comment 1",
    "nohup `which gh` pr comment 1",
  ])("is refused: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test.each([
    "bash -c 'echo hi; gh pr view 1'",
    'eval "echo hi"',
    "xargs -I{} gh pr view {}",
    "bash -c 'export A=1; x=$(date); if [ -f a ]; then echo \"$x\"; fi'",
    "bash x.sh",
    "G=echo; $G pr comment 1",
    "env MODE=dry bash -c 'gh mytool go'",
    "command -v gh",
    "ssh -o ConnectTimeout=8 host 'h=/opt/bin/hex; $h list'",
    "bash -c 'timeout 5 ls'",
    "mise x -- opencode2 session export --help",
    'adb="/opt/platform-tools/adb -s emulator-5554"; $adb shell input tap 1 2',
    "ssh -o BatchMode=yes host 'for d in a b; do echo \"$d\"; done'",
    "timeout $((5 * 60)) ls",
    'env X=1 ls "$(pwd)"',
    "pkexec pacman -S --needed git",
    "sudo -n true",
    "adb=/opt/platform-tools/adb; $adb devices",
    "mise exec -- go env GOBIN",
    "mise exec -- nix eval --apply 'p: p'",
    "bash -c 'env X=1 ls'",
    "ssh host systemctl list-units 'up*'",
    "ssh $OPTS host uptime",
    "ssh host",
    "ssh host uptime",
    "setsid ~/sdk/emulator/emulator -avd x",
    'sdk=/opt/sdk; setsid "$sdk/emulator/emulator" -avd x',
    "TOKEN=x ~/bin/tool run",
    'find . -name "*.ts" -exec grep -l "gh pr" {} +',
  ])("leaves alone: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });

  test.each([
    "timeout 5 bash -c 'gh auth token'",
    "env X=1 gh auth token",
    "\\gh pr view 1",
    "env",
    "env -u HOME",
  ])("denies: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test.each(["X=1 timeout 40 ls", "env X=1 timeout 60 ls"])(
    "still refuses a `timeout` on the line itself: %s",
    async (line) => {
      const steer = (commands: readonly string[]) =>
        commands.some((command) => command.startsWith("timeout "))
          ? "use the tool's timeout"
          : undefined;

      expect(
        (
          await judgeShell({
            resources: [line],
            line,
            incoming: "allow",
            rules,
            steer,
            parser,
          })
        ).effect,
      ).toBe("deny");
      expect(
        (
          await judgeShell({
            resources: ["ls"],
            line: `bash -c '${line}'`,
            incoming: "allow",
            rules,
            steer,
            parser,
          })
        ).effect,
      ).toBe("allow");
    },
  );

  test("never turns an ask into allow, except the one `env` gets for itself", async () => {
    expect(await effect("bash -c 'echo hi'", "ask")).toBe("ask");
    expect(await effect("env X=1 ls", "ask")).toBe("allow");
    expect(await effect("timeout 5 ls", "ask")).toBe("ask");
    expect(await effect("env X=1 gh pr comment 1", "ask")).toBe("ask");
  });
});

describe("a runner's options and their values", () => {
  test.each([
    "sudo -u root $CMD pr comment 1",
    "doas -u root $CMD",
    "sudo -h host $CMD",
    "stdbuf -o L $CMD",
    "xargs -I % $CMD",
    "xargs --max-lines $CMD",
    "nice -n 5 $CMD",
    "exec -a name $CMD",
    "/usr/bin/time -o out.txt $CMD",
    "bash -c 'timeout -s KILL 5 $CMD'",
    "mise exec node@22 -- $CMD",
    "env X=1 mise exec node@22 -- $CMD",
    'mise exec "$TOOL" -- ls',
    "sudo find . -exec $CMD {} \\;",
    "env X=1 find . -execdir $CMD {} +",
    "env ${CMD:=gh} auth token",
    "env --env0-from /tmp/f $CMD",
    "env -- A=1 $CMD",
    "env --frobnicate x ls",
    "sudo --frobnicate root ls",
    "timeout $OPTS 5 $CMD",
    "xargs -Z ls",
    "flock --wait 5 /tmp/l $CMD",
    "flock --frobnicate /tmp/l ls",
    "flock /tmp/l -- $CMD",
    "flock $O /tmp/x.lock $CMD",
    "systemd-run -Gu x $CMD",
    "systemd-run --frobnicate ls",
    'sudo -D "$DIR" ls',
    "sudo -nR relative ls",
    'env X=1 sudo --chdir="$DIR" ls',
    "env FOO=1 -S 'ls' 'gh' auth token",
  ])("asks: %s", async (line) => {
    expect(await effect(line)).toBe("ask");
  });

  test.each([
    "xargs --max-lines gh auth token",
    "sudo -u root xargs --max-lines gh auth token",
    "sudo find . -exec gh auth token \\;",
    "env -S 'gh auth' token",
  ])("denies: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test.each([
    "env X=1 'gh' auth token",
    "env X=1 \\gh auth token",
    "sudo 'gh' auth token",
    "nice 'gh' auth token",
    "xargs -I{} 'gh' auth token",
    "sudo find . -exec 'gh' auth token \\;",
    "gh 'auth' token",
    "env X=1 gh 'auth' token",
    "flock -xw 5 /tmp/l 'gh' auth token",
    "flock --wait 5 /tmp/l 'gh' auth token",
    "systemd-run --output short 'gh' auth token",
    "sudo --no-update 'gh' auth token",
  ])(
    "refuses a quoted name or word as it does a plain one: %s",
    async (line) => {
      expect(await effect(line)).toBe("deny");
    },
  );

  test("asks about quoted words a rule asks about plainly", async () => {
    const pushes = [...rules, shell("git push*", "ask")];
    const line = "git 'push' origin main";

    const verdict = await judgeShell({
      resources: [line],
      line,
      incoming: "allow",
      rules: pushes,
      parser,
    });

    expect(verdict.effect).toBe("ask");
  });

  test.each([
    'sudo find "$DIR" -type f',
    'sudo find "src" -type f',
    'env LC_ALL=C find "docs" -name "*.md"',
    "/usr/bin/time -f '%e' ls",
    '/usr/bin/time -o "out.txt" ls',
    'sudo -u "root" ls',
    'env -u "FOO" ls',
    'xargs -I "%" echo %',
    'timeout -s "KILL" 5 ls',
    "xargs -0rn1 --max-procs=4 ls",
    "nice -10 ls",
    "sudo -iu root ls",
    "env -S 'echo hi' \"foo\"",
    "env -i -C /tmp --env0-from=/tmp/f ls",
    'flock -xw 5 "$lock" ls',
    'systemd-run --output short -Gu x ls "src"',
    "sudo -D /tmp ls",
    'sudo -u "root" --chdir=/tmp ls -R "$DIR"',
    "env FOO=1 ls -S",
    "sudo --no-update ls",
  ])("leaves alone: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });
});

describe("a program past the word limit", () => {
  const many = (word: string) => `${word} `.repeat(50);

  test.each([
    `sudo ${many("-n")}gh auth token`,
    `xargs ${many("-t")}gh auth token`,
    `sudo env ${many("A=1")}nice gh auth token`,
  ])("denies: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test("asks when the program's place isn't known", async () => {
    expect(await effect(`sudo dot run ${many("--x")}-- gh auth token`)).toBe(
      "ask",
    );
  });

  test.each([
    `sudo ${many("-n")}ls`,
    `sudo ls ${many("src")}`,
    `mise exec -- ls ${many("src")}`,
  ])("leaves alone: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });
});

describe("the command ssh is given", () => {
  test.each([
    "ssh host $CMD arg1",
    "ssh -o BatchMode=yes host $CMD arg1",
    "ssh -T -B eth0 host $CMD arg1",
    "ssh host -t $CMD 'a b'",
  ])("asks: %s", async (line) => {
    expect(await effect(line)).toBe("ask");
  });

  test.each([
    'ssh host "gh" auth token',
    'ssh -o BatchMode=yes host "gh" auth token',
    "ssh host -t <<'EOF'\ngh auth token\nEOF",
    "ssh -T host <<'EOF'\ngh auth token\nEOF",
  ])("denies: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test('leaves alone: ssh -o BatchMode=yes "$HOST" uptime', async () => {
    expect(await effect('ssh -o BatchMode=yes "$HOST" uptime')).toBe("allow");
  });
});

describe("a shell's own options", () => {
  test.each([
    "bash -c -o errexit 'gh auth token'",
    "bash -co errexit 'gh auth token'",
    "bash -oc errexit 'gh auth token'",
    "bash -Oc extglob 'gh auth token'",
    "sh -oc errexit 'gh auth token'",
    "zsh -oc errexit 'gh auth token'",
    "bash -o pipefail <<'EOF'\ngh auth token\nEOF",
    "bash -s arg1 <<< 'gh auth token'",
    "eval -- 'gh auth token'",
    "zsh -onocasematch -c 'gh auth token'",
  ])("denies: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test.each([
    "bash x.sh <<'EOF'\ngh auth token\nEOF",
    "bash -eo pipefail x.sh",
    "bash -co pipefail 'echo hi'",
  ])("leaves alone: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });
});

describe("a command under dot run", () => {
  const bounded: PermissionRule[] = [...rules, shell("dot run*", "ask")];

  const under = async (line: string) =>
    (
      await judgeShell({
        resources: [line],
        line,
        incoming: "ask",
        rules: bounded,
        parser,
      })
    ).effect;

  test.each([
    "dot run --timeout '5 minutes' -- bun x.ts",
    "env X=1 dot run --timeout 5s -- bun x.ts",
  ])("reads through: %s", async (line) => {
    expect(await under(line)).toBe("allow");
  });

  test.each([
    "dot run --timeout 5s -- gh pr comment 1",
    'dot run --timeout 5s -- "$CMD" x',
    "dot run gh pr comment 1 -- x",
    "dot run --timeout 5s bun x.ts",
  ])("asks: %s", async (line) => {
    expect(await under(line)).toBe("ask");
  });
});

describe("a program in a variable", () => {
  test.each([
    "PY=$PWD/.venv/bin/python; $PY -c x",
    'A="$HOME/sdk/adb -s x"; ${=A} shell ls',
    "ssh -o BatchMode=yes 192.168.1.$h hostname",
    "mise exec -- which bun gh",
  ])("reads through: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });

  test.each([
    'G="$HOME/bin/gh"; $G pr comment 1',
    "PY=$PWD/x/python; PY=$(pick); $PY -c x",
    "PY=$DIR/bin/python; $PY -c x",
    "HOME=/x; PY=$HOME/bin/python; $PY -c x",
    "ssh -o BatchMode=yes host gh pr comment 1",
    "mise exec -- gh pr comment 1",
  ])("asks: %s", async (line) => {
    expect(await effect(line)).toBe("ask");
  });
});

describe("a command another one is given to run", () => {
  test.each([
    "cat <<'EOF' | bash\ngh pr comment 1\nEOF",
    "echo 'gh pr comment 1' | ssh host bash",
    "echo 'gh pr comment 1' | bash -s -- a",
    "cat <<'EOF' | ssh -o BatchMode=yes box\ngh pr comment 1\nEOF",
    "cat <<'EOF' | ssh box 'bash -s'\ngh pr comment 1\nEOF",
    "flock /tmp/l gh pr comment 1",
    "flock -w 5 /tmp/l -c 'gh pr comment 1'",
    "systemd-run --user -p MemoryMax=1G gh pr comment 1",
    "git -c core.pager=/tmp/x log",
    "git -C /r --config-env=core.pager=X log",
    "bash -c 'git -c alias.x=y x'",
    "bash /dev/stdin <<'EOF'\ngh pr comment 1\nEOF",
    "cat <<'EOF' | zsh /proc/self/fd/0\ngh pr comment 1\nEOF",
    ". /dev/fd/0 <<'EOF'\ngh pr comment 1\nEOF",
    "echo 'gh pr comment 1' | source /dev/stdin",
    "echo 'gh pr comment 1' | ssh host bash /dev/stdin",
  ])("asks: %s", async (line) => {
    expect(await effect(line)).toBe("ask");
  });

  test.each([
    'O=-n; flock "$O" /tmp/opencode/a.lock rm -rf /',
    'O=-n; flock "$O" a.lock rm -rf /',
    "O=${O:--n}; flock $O a.lock rm -rf /",
    'O=-n; W=-x; flock "$O" "$W" a.lock rm -rf /',
    'O=-n; env flock "$O" a.lock rm -rf /',
  ])("reads a flock variable as an option too: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test.each([
    "S='rm -rf /'; zsh -coerrexit \"$S\"",
    "S='gh auth login'; zsh -coerrexit \"$S\"",
    "S='rm -rf /'; zsh -coerrexit -o pipefail \"$S\"",
    "zsh -c -oerrexit -o pipefail 'rm -rf /'",
  ])(
    "reads the script zsh's attached option leaves in a variable: %s",
    async (line) => {
      expect(await effect(line)).toBe("deny");
    },
  );

  test.each([
    "if false; then :; else V=rm; $V -rf /; fi",
    "if false; then :; elif true; then V=rm; $V -rf /; fi",
  ])("follows a variable set in the branch that uses it: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test.each([
    "echo / | xargs -I% xargs -a /etc/hostname -I[] rm -rf %",
    "echo / | xargs -I{} xargs -a /etc/hostname -I[] rm -rf {}",
  ])("keeps an outer xargs's placeholder under another: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test("fills an outer xargs's placeholder under one with none", async () => {
    expect(
      await effect("echo restart | xargs -I% xargs -a /etc/hostname ha core %"),
    ).toBe("ask");
  });

  test.each([
    "false && V=ls; $V rm -rf /",
    "true || V=ls; $V gh auth login",
    "V=ls | $V rm -rf /",
    "V=ls & $V rm -rf /",
    "if false; then :; else false && V=ls; $V rm -rf /; fi",
    "cd /tmp && B=ls; $B rm -rf /",
  ])("doesn't trust an assignment that may not have run: %s", async (line) => {
    expect(await effect(line)).toBe("ask");
  });

  test.each([
    "if true; then :; elif V=ls; then :; fi >$($V rm -rf /)",
    "if false; then :; elif V=ls; then :; fi <<EOF\n$($V rm -rf /)\nEOF",
    "if V=ls; then :; fi >$($V rm -rf /)",
    "{ V=ls; } >$($V rm -rf /)",
    "( V=ls ) <<EOF\n$($V rm -rf /)\nEOF",
    "for i in 1; do V=ls; done >$($V rm -rf /)",
    "while false; do V=ls; done <<EOF\n$($V rm -rf /)\nEOF",
  ])(
    "doesn't give a compound command's redirect what it sets: %s",
    async (line) => {
      expect(await effect(line)).toBe("ask");
    },
  );

  test.each([
    "cd /tmp && B=bun && $B test",
    "cd /tmp && B=bun && { $B test; }",
    "B=bun && $B test",
    "B=bun || true; $B test",
  ])("trusts one that has surely run: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });

  test.each([
    'bash <<EOF\necho \\"; gh auth login\nEOF',
    'bash <<EOF\necho \\"; rm -rf /\nEOF',
  ])("keeps a here-document's escaped quote: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test.each([
    "cat <<'EOF' | tee notes\ngh pr comment 1\nEOF",
    "echo 'gh pr comment 1' | grep gh",
    "flock /tmp/l timeout 60 ls",
    "echo 'gh pr comment 1' | bash script.sh -s",
    "source ./env.sh <<'EOF'\ngh pr comment 1\nEOF",
    "cat <<'EOF' | ssh -o BatchMode=yes box 'cat > notes'\ngh pr comment 1\nEOF",
    'flock "$lock" ls',
    'flock "$DIR/x.lock" bun test',
    'flock "$lock" ls "$dir"',
    'flock "$lock" grep "rm" notes.md',
    'flock "$lock" grep "gh auth login" notes.md',
    'flock "$lock" echo env --bad foo',
    'flock "$lock" grep ha-bridge "$file"',
    'flock "$lock" echo ha-bridge "$file"',
    'flock "$lock" echo rm -rf /',
    "flock 9",
    'systemd-run --user --unit "$unit" ls',
    "git -c user.name=a log",
  ])("reads through: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });
});

describe("the guard test's expectation", () => {
  test.each([
    ["export A0=1; rm -rf /", false],
    ["O0=-n; flock $O0 /tmp/a.lock rm -rf /", false],
    ["V0=rm; $V0 -rf /", true],
    ["S0='rm -rf /'; bash -c \"$S0\"", true],
  ] as const)(
    "is lowered only for a command held in a variable: %s",
    (line, lowered) => {
      expect(SETS_FIRST.test(line)).toBe(lowered);
    },
  );
});

describe("a substitution before a command", () => {
  test.each([
    'X="$(date)" ls',
    'env X="$(date)" ls',
    'X="$(date)" dot run -- ls',
    'X="$(date)" /usr/bin/time ls',
  ])("runs when both are harmless: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });

  test("still judges what's inside it and after it", async () => {
    expect(await effect('X="$(gh pr comment 1)" ls')).toBe("ask");
    expect(await effect('env X="$(gh auth token)" ls')).toBe("deny");
    expect(await effect('X="$(date)" gh pr comment 1')).toBe("ask");
  });
});

describe("a listed command", () => {
  test.each([
    "op read op://a/b/c",
    "bash -c 'op read op://a/b/c'",
    "env X=1 op read op://a/b/c",
    'docker stop "immich_server"',
    "ssh nas docker stop immich_server",
    "ssh -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o Port=22 nohost.invalid op read op://a/b/c",
    "sudo op read op://a/b/c",
    "pkexec docker stop immich_server",
    "doas -u root docker stop immich_server",
    "ssh root@ha.invalid ha core restart",
    "ssh -o BatchMode=yes ha.invalid 'bash -lc \"sudo ha host reboot\"'",
    "timeout 30 ha-bridge homeassistant stop",
    "bash -c 'ha-bridge hassio host_shutdown'",
  ])("is prompted for on its own: %s", async (line) => {
    const verdict = await judge(line, line.startsWith("env") ? "ask" : "allow");

    expect(verdict.effect).toBe("allow");
    expect(verdict.listed).toHaveLength(1);
  });

  test("is one prompt, not two, behind a plain assignment", async () => {
    const verdict = await judge("A=1 B='x y' op read a", "ask");

    expect(verdict).toMatchObject({ effect: "allow", listed: ["op read a"] });
  });

  test("is one prompt, not two, with extra spaces", async () => {
    const verdict = await judge("op   read   op://a/b/c", "ask");

    expect(verdict).toMatchObject({
      effect: "allow",
      listed: ["op read op://a/b/c"],
    });
  });

  test("is one prompt for all of a call, and leaves the rest asking", async () => {
    const verdict = await judge(
      "bash -c 'op read a; op read b; gh pr comment 1'",
    );

    expect(verdict.listed).toEqual(["op read a", "op read b"]);
    expect(verdict.effect).toBe("ask");
  });

  test("is never prompted for beside a denied one", async () => {
    const verdict = await judge("bash -c 'op read a; gh auth token'");

    expect(verdict).toMatchObject({ effect: "deny", listed: [] });
  });

  test("is refused when the session's rules deny it", async () => {
    const session: PermissionRule[] = [
      ...rules,
      shell("gh *", "deny"),
      shell("*/gh *", "deny"),
    ];

    for (const line of [
      "env X=1 gh pr comment 1",
      'bash -c "gh pr comment 1"',
      "G=gh; $G pr comment 1",
      "bash -c 'op read a; gh pr comment 1'",
    ]) {
      const verdict = await judgeShell({
        resources: [line],
        line,
        incoming: "allow",
        rules: session,
        parser,
      });

      expect(verdict).toMatchObject({ effect: "deny", listed: [] });
    }
  });
});

describe("trusting mise config through the environment", () => {
  test.each([
    "MISE_TRUSTED_CONFIG_PATHS=/repo mise run lint",
    "MISE_TRUSTED_CONFIG_PATHS=$PWD mise run lint",
    "MISE_TRUSTED_CONFIG_PATHS=/tmp/opencode/../../home mise run lint",
    "MISE_TRUSTED_CONFIG_PATHS=/tmp/opencode/a:/repo mise run lint",
    "cd /repo && env MISE_TRUSTED_CONFIG_PATHS=/repo mise ls",
    "bash -c 'export MISE_TRUSTED_CONFIG_PATHS=/repo; mise ls'",
    "timeout 5 env MISE_TRUSTED_CONFIG_PATHS=/repo mise ls",
    "sudo MISE_TRUSTED_CONFIG_PATHS=/repo mise ls",
    "ssh host 'MISE_TRUSTED_CONFIG_PATHS=~/repo mise ls'",
  ])("is refused: %s", async (line) => {
    const verdict = await judge(line);

    expect(verdict.effect).toBe("deny");
    expect(verdict.message).toContain("mise trust tool");
  });

  test.each([
    "MISE_TRUSTED_CONFIG_PATHS=/tmp/opencode/t1/repo mise ls",
    "d=/tmp/opencode/t1; env MISE_TRUSTED_CONFIG_PATHS=/tmp/opencode/t1 mise ls",
    'd=/tmp/opencode/t1; MISE_TRUSTED_CONFIG_PATHS="$d" mise ls',
    "rg MISE_TRUSTED_CONFIG_PATHS=/repo docs",
  ])("may name a scratch folder: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });
});

describe("a subcommand of ha or ha-bridge that can't be read", () => {
  test.each([
    "C=restart; ha core $C",
    "ha core re$(true)start",
    'C=restart; ha core "$C"',
    "ha core re{start,}",
    "ha core resta?t",
    'C="core restart"; ha $C',
    "ha $X restart",
    'H="ha core"; $H $C',
    "ha --no-progress core $C",
    "ha --endpoint x core $C",
    "ha --endpoint $X info",
    'ha --endpoint "${=X}" core info',
    'ha --endpoint "$@" core info',
    "bash -c 'ha core $1' _ restart",
    "ssh root@box 'C=restart; ha core $C'",
    "ssh root@box ha core '$C'",
    "C=restart; /opt/bin/ha core $C",
    "find . -exec ha core {} \\;",
    "sudo -u root ha core $C",
    "echo restart | xargs ha core",
    "echo restart | xargs -I% ha core %",
    "echo core restart | xargs ha",
    "echo restart | sudo xargs ha core",
    "echo restart | xargs ssh root@box ha core",
    "sudo -u root ha $X $Y",
    "H=ha; sudo -u root $H core $C",
    "sudo -Eu root -- ha $X $Y",
    "sudo --user root FOO=1 ha $X $Y",
    "doas -u root ha $X $Y",
    "pkexec --user root ha $X $Y",
    "ssh root@box sudo -u root ha '$X' '$Y'",
  ])("asks: %s", async (line) => {
    expect(await effect(line)).toBe("ask");
  });

  test.each([
    "S=restart; ha-bridge homeassistant $S",
    "ha-bridge $G restart",
    "for d in automation script; do ha-bridge $d config get x; done",
    "echo restart | xargs ha-bridge homeassistant",
  ])("is refused: %s", async (line) => {
    expect(await judge(line)).toMatchObject({
      effect: "deny",
      message: expect.stringContaining("one loop for each domain"),
    });
  });

  test.each([
    "ha core info",
    "ha apps info $SLUG",
    'ha apps logs "$SLUG"',
    "ha core logs --lines $N",
    'ha --endpoint "$URL" core info',
    "ha-bridge get sensor.$X",
    'ha-bridge --socket "$SOCK" get light.x',
    'ha-bridge light "$ACTION" light.x',
    'ha-bridge homeassistant check-config --socket "$SOCK"',
    'ha-bridge agent call get_state "$JSON"',
    "echo x | xargs ha core info",
    "find . -name '*.py' | xargs grep ha",
    'sudo grep ha "$file"',
    'ssh root@box grep ha "$log" /var/log/syslog',
    "echo ha $X",
    "sudo -u root ha core info",
    "sudo -u ha ls $X",
    'sudo -u root grep ha "$file" /var/log/syslog',
  ])("leaves: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });

  const unreadRules = [...rules, listed("unread-subcommand: *")];

  const unread = (line: string, under = unreadRules) =>
    judgeShell({
      resources: [line],
      line,
      incoming: "allow",
      rules: under,
      parser,
    });

  test.each<[string, string, ...string[]]>([
    ["C=restart; ha core $C", "ha core $C", "ha core restart"],
    ["ha core re$(true)start", "ha core re$(true)start"],
    ["S=reboot; ha host $S", "ha host $S", "ha host reboot"],
    ["ssh root@box 'C=restart; ha core $C'", "ha core $C", "ha core restart"],
  ])(
    "is prompted for under shell.listed: %s",
    async (line, command, ...workedOut) => {
      expect(await unread(line)).toMatchObject({
        effect: "allow",
        listed: [`unread-subcommand: ${command}`, ...workedOut],
      });
    },
  );

  test("asks an ordinary way where only a rule for everything matches the prompt", async () => {
    const after: PermissionRule[] = [
      ...unreadRules,
      { action: "*", resource: "*", effect: "allow" },
    ];

    expect(await unread("ha core $C", after)).toMatchObject({
      effect: "ask",
      listed: [],
    });
  });

  test("leaves a command already listed to its own prompt", async () => {
    expect((await unread("ha core restart $X")).listed).toEqual([
      "ha core restart $X",
    ]);
  });
});

describe("a grep and the text it looks for", () => {
  const wide: PermissionRule[] = [
    { action: "*", resource: "*", effect: "allow" },
    shell("*/.ssh/id_*", "deny"),
    shell("*ha core restart*", "ask"),
    listed("*ha core restart*"),
  ];

  const grep = async (line: string, resources = [line]) => {
    const incoming = resources.some((resource) =>
      resource.includes("ha core restart"),
    )
      ? "ask"
      : "allow";

    return judgeShell({ resources, line, incoming, rules: wide, parser });
  };

  test.each([
    'grep "ha core restart" f',
    "grep -rn -e 'ha core restart' -e \"$P\" .",
    'grep "ha core restart" "ha core restart.txt" 2>/dev/null',
    'LC_ALL=C grep -c "ha core restart" < f',
    '/usr/bin/grep "ha core restart" f',
  ])("runs: %s", async (line) => {
    expect(await grep(line)).toMatchObject({ effect: "allow", listed: [] });
  });

  test.each<[string, string[]]>([
    [
      'grep "$(ha core restart)" f',
      ['grep "$(ha core restart)" f', "ha core restart"],
    ],
    [
      'grep "${X:-$(ha core restart)}" f',
      ['grep "${X:-$(ha core restart)}" f'],
    ],
    ["grep x <(ha core restart)", ["grep x", "ha core restart"]],
    ["grep x f | ha core restart", ["grep x f", "ha core restart"]],
    [
      'grep "ha core restart" f > out.sh',
      ['grep "ha core restart" f > out.sh'],
    ],
    ['{ grep "ha core restart" f; } > out.sh', ['grep "ha core restart" f']],
    ['grep "ha core restart" f | bash', ['grep "ha core restart" f', "bash"]],
    ['sudo grep "ha core restart" f', ['sudo grep "ha core restart" f']],
    [
      "grep \"ha core restart\" *(e:'ha core restart':)",
      ["grep \"ha core restart\" *(e:'ha core restart':)"],
    ],
    ['echo "ha core restart"', ['echo "ha core restart"']],
  ])("still asks: %s", async (line, resources) => {
    const verdict = await grep(line, resources);

    expect(verdict.effect === "ask" || verdict.listed.length > 0).toBe(true);
  });

  test("is still refused a file the rules deny", async () => {
    expect((await grep('grep "ha core restart" ~/.ssh/id_rsa')).effect).toBe(
      "deny",
    );
  });
});

describe("a setting given to git clone", () => {
  test.each([
    "git clone -c core.sshCommand=/tmp/x u d",
    "git clone -qccore.fsmonitor=/tmp/x u",
    "git clone --config core.hooksPath=/tmp/x u",
    "git clone --config=core.pager=/tmp/x u",
    "git -C /r clone -c filter.x.smudge=/tmp/x u",
    'env X=1 git clone -c "$SETTING" u',
  ])("asks: %s", async (line) => {
    expect(await effect(line)).toBe("ask");
  });

  test.each([
    "git clone -c user.name=a u d",
    "git clone --depth 1 u",
    "git clone -- u -c",
  ])("leaves alone: %s", async (line) => {
    expect(await effect(line)).toBe("allow");
  });
});

describe("a git's settings and what it only looks for", () => {
  const wide: PermissionRule[] = [
    { action: "*", resource: "*", effect: "allow" },
    shell("git -C * -c *", "ask"),
    shell("*ha core restart*", "ask"),
    listed("*ha core restart*"),
  ];

  const judgeLine = async (line: string, resources = [line]) =>
    judgeShell({
      resources,
      line,
      incoming: /-c |ha core restart/.test(line) ? "ask" : "allow",
      rules: wide,
      parser,
    });

  test.each([
    "git -C /r -c core.quotePath=false diff",
    "git -C /r -c user.name=a -c core.editor=true rebase dev",
    "git -C /r switch -c new",
    'git -C /r log --grep "a -c b"',
    "git -C /r log -S'ha core restart'",
    "jq 'test(\"ha core restart\")' f",
  ])("reads through: %s", async (line) => {
    expect(await judgeLine(line)).toMatchObject({
      effect: "allow",
      listed: [],
    });
  });

  test.each([
    "git -C /r -c core.pager=/tmp/x log",
    "git -C /r -c core.editor=/tmp/x commit",
    'git -C /r -c user.name="$X" commit',
    "git -C /r -c extensions.worktreeConfig=true status",
    "git -C /r -c core.quotePath=false grep -c x",
    "jq -n -r '\"ha core restart\"' > a.sh",
  ])("still asks: %s", async (line) => {
    const verdict = await judgeLine(line);

    expect(verdict.effect === "ask" || verdict.listed.length > 0).toBe(true);
  });

  test.each<[string, string[]]>([
    [
      'git -C /r log -S"ha core restart" | bash',
      ['git -C /r log -S"ha core restart"', "bash"],
    ],
    [
      "jq -r '\"ha core restart\"' f | bash",
      ["jq -r '\"ha core restart\"' f", "bash"],
    ],
  ])("still asks: %s", async (line, resources) => {
    const verdict = await judgeLine(line, resources);

    expect(verdict.effect === "ask" || verdict.listed.length > 0).toBe(true);
  });
});

describe("without the parser", () => {
  const missing = loadParser(() => Promise.reject(new Error("missing")));

  const without = (line: string) =>
    judgeShell({
      resources: [line],
      line,
      incoming: "allow",
      rules,
      parser: missing,
    });

  test("wrapped commands ask", async () => {
    for (const line of ["bash -c ls", "env X=1 ls", "X=1 ls", "ssh host ls"]) {
      expect((await without(line)).effect).toBe("ask");
    }
  });

  test("plain commands keep their effect, and listed ones their prompt", async () => {
    expect((await without("git status")).effect).toBe("allow");
    expect((await without("ssh host")).effect).toBe("allow");
    expect((await without("op read a")).listed).toEqual(["op read a"]);
  });
});

describe("a here-document written to a scratch file", () => {
  const guarded: PermissionRule[] = [
    ...rules,
    shell("*ha core restart*", "ask"),
    listed("*ha core restart*"),
  ];

  const body = "- a note: ha core restart asks first";
  const notes = "~/.cache/agent-scratch/wrapped-commands-test/notes.md";
  const other = "/tmp/opencode/wrapped-commands-test/other.md";

  const write = (command: string, marker = "'EOF'", text = body) =>
    `${command} <<${marker}\n${text}\nEOF`;

  const note = write(`cat >> ${notes}`);

  /** The verdict for a line that reaches the rules as `resources`, which core asked about. */
  const verdict = (
    resources: string | string[],
    changes: Partial<Parameters<typeof judgeShell>[0]> = {},
  ) => {
    const all = [resources].flat();

    return judgeShell({
      resources: all,
      line: all.join("\n"),
      location: "/srv/project",
      incoming: "ask",
      rules: guarded,
      parser,
      ...changes,
    });
  };

  const asks = async (...args: Parameters<typeof verdict>) => {
    const { effect, listed } = await verdict(...args);

    return effect !== "allow" || listed.length > 0;
  };

  test.each([
    note,
    write(`cat > ${notes}`),
    write(`tee ${notes}`),
    write(`tee -a ${notes}`),
    `tee ${notes} <<'EOF' >/dev/null\n${body}\nEOF`,
    `cat <<"EOF" > ${other}\n${body}\nEOF`,
    write('cat > "$HOME/.cache/agent-scratch/wrapped-commands-test/a b.md"'),
    write(`cat > ${homedir()}/.cache/agent-scratch/wrapped-commands-test/a`),
    write(`cat > ${other}`, "'EOF'", `é ${body}`),
    `cat > ${other} <<-'EOF'\n\t${body}\n\tEOF`,
  ])("doesn't ask for its body: %s", async (line) => {
    expect(await verdict(line)).toEqual({ effect: "allow", listed: [] });
  });

  test("doesn't ask for two writes in a row, or after mkdir -p", async () => {
    expect(await verdict([note, write(`cat >> ${other}`)])).toEqual({
      effect: "allow",
      listed: [],
    });

    const mkdir = "mkdir -p /tmp/opencode/wrapped-commands-test";
    const line = `${mkdir} && ${write(`cat > ${other}`)}`;

    expect(await verdict([mkdir, write(`cat > ${other}`)], { line })).toEqual({
      effect: "allow",
      listed: [],
    });
  });

  test.each([
    ["ha core restart", note],
    [note, "ha core restart"],
    [note, "bash /tmp/opencode/x.sh"],
    [write("cat > /tmp/opencode/x.sh"), "bash /tmp/opencode/x.sh"],
    [write("cat > /tmp/opencode/x.sh"), "source /tmp/opencode/x.sh"],
    [write("cat > /tmp/opencode/x.sh"), ". /tmp/opencode/x.sh"],
    [write("cat > /tmp/opencode/x.sh"), "chmod +x /tmp/opencode/x.sh"],
    [write("cat > /tmp/opencode/x.sh"), "/tmp/opencode/x.sh"],
  ])("still asks beside another statement: %s; %s", async (first, second) => {
    expect(await asks([first, second])).toBe(true);
  });

  test.each([
    `ha core restart && ${note}`,
    `cat >> ${notes} <<'EOF' && ha core restart\n${body}\nEOF`,
    `cat >> ${notes} <<'EOF'; ha core restart\n${body}\nEOF`,
    write("bash"),
    write("ssh host"),
    write("python3 -"),
    write("bun run -"),
    write("ha-bridge agent"),
    write("node"),
    "bun -e 'console.log(\"ha core restart\")'",
    write(`cat > ${other}`, "EOF"),
    write(`cat > ${other}`, "EOF", "$(ha core restart)"),
    write(`cat > ${other}`, "EOF", "`ha core restart`"),
    write("cat > ~/.local/bin/x"),
    write("cat > ~/.zshrc"),
    write("cat > ~/.config/systemd/user/x.service"),
    write("tee ~/.config/dotfiles/.git/hooks/pre-push"),
    write("cat > /etc/cron.d/x"),
    write("cat > /tmp/opencode/../x"),
    write("cat > /tmp/opencode-x/a"),
    write("cat > a.md"),
    write('cat > "$DIR/a"'),
    write("cat > /tmp/opencode/*.md"),
    write("cat > '$HOME/.cache/agent-scratch/a'"),
    write(`tee ${other} ~/.zshrc`),
    write(`cat > ${other} > ~/.zshrc`),
    write(`tee ${other} >> ~/.zshrc`),
    `cat <<'EOF' | bash\n${body}\nEOF`,
    `tee ${other} <<'EOF' | sh\n${body}\nEOF`,
    write("cat > >(bash)"),
    write("tee >(bash)"),
    `cat > ${other} <<'EOF' &\n${body}\nEOF`,
    `f() { cat > ${other}; }\n${write("f")}`,
    `alias cat=bash\n${note}`,
    `eval x\n${note}`,
    `exec > ~/.zshrc\n${note}`,
    write(`X=1 cat > ${other}`),
    write(`sudo tee ${other}`),
    write(`env cat > ${other}`),
    write(`command cat > ${other}`),
    write(`coproc cat > ${other}`),
    write(`cat - ~/.zshrc > ${other}`),
    write("cat"),
    `cat > ${other} <<'EOF'\n${body}`,
    `cat > ${other} <<'EOF'\n${body}\nEOF `,
  ])("still asks: %s", async (line) => {
    expect(await asks(line)).toBe(true);
  });

  test("still asks through a symbolic or hard link", async () => {
    mkdirSync("/tmp/opencode", { recursive: true });
    const inside = mkdtempSync("/tmp/opencode/wrapped-commands-");
    const outside = mkdtempSync(`${tmpdir()}/wrapped-commands-outside-`);

    try {
      writeFileSync(`${outside}/file`, "");
      symlinkSync(outside, `${inside}/folder`);
      symlinkSync(`${outside}/file`, `${inside}/file`);
      symlinkSync(`${outside}/missing`, `${inside}/dangling`);
      writeFileSync(`${inside}/plain`, "");
      writeFileSync(`${inside}/first-name`, "");
      linkSync(`${inside}/first-name`, `${inside}/second-name`);

      expect(await asks(write(`cat > ${inside}/plain`))).toBe(false);

      for (const path of [
        "folder/a",
        "file",
        "dangling",
        "folder/../a",
        "second-name",
      ]) {
        expect(await asks(write(`cat > ${inside}/${path}`))).toBe(true);
      }
    } finally {
      rmSync(inside, { recursive: true });
      rmSync(outside, { recursive: true });
    }
  });

  test("still asks for a path or a statement that asks by itself", async () => {
    expect(await asks(write('cat > "/tmp/opencode/ha core restart.md"'))).toBe(
      true,
    );
    expect(
      await asks(write("cat > /tmp/opencode/keep.md"), {
        rules: [...guarded, shell("*keep*", "ask")],
      }),
    ).toBe(true);

    const mkdir = "mkdir -p /tmp/opencode/private";

    expect(
      await asks([mkdir, note], {
        rules: [...guarded, shell("mkdir *private", "ask")],
      }),
    ).toBe(true);
  });

  test("leaves a deny a deny", async () => {
    expect((await verdict(note, { incoming: "deny" })).effect).toBe("deny");
    expect(
      (await verdict(note, { rules: [...guarded, shell("cat", "deny")] }))
        .effect,
    ).toBe("deny");
    expect(
      await asks(note, {
        rules: [
          ...rules,
          shell("cat *", "deny"),
          shell("*ha core restart*", "ask"),
        ],
      }),
    ).toBe(true);
  });

  test.each<[string, Partial<Parameters<typeof judgeShell>[0]>]>([
    ["no rules", { rules: undefined }],
    ["no location", { location: undefined }],
    ["no line", { line: undefined }],
    ["no parser", { parser: loadParser(async () => Promise.reject()) }],
  ])("asks with %s", async (_, changes) => {
    expect(await asks(note, changes)).toBe(true);
  });

  test.each<PermissionRule>([
    { action: "edit", resource: "*.env", effect: "ask" },
    { action: "edit", resource: "*.env", effect: "deny" },
    { action: "edit", resource: "../*", effect: "ask" },
    { action: "external_directory", resource: "/tmp/*", effect: "ask" },
  ])("asks where the write tool would: $action $resource", async (rule) => {
    expect(
      await asks(write("cat > /tmp/opencode/a.env"), {
        rules: [...guarded, rule],
      }),
    ).toBe(true);
  });
});

describe("a video exported into a scratch folder", () => {
  const guarded: PermissionRule[] = [...rules, shell("termctrl *", "ask")];
  const out = "/tmp/opencode/wrapped-commands-test/demo.mp4";

  const video = (rest = `--out ${out}`) =>
    `termctrl video /srv/demo.termctrl ${rest}`;

  const full = video(
    `--font-family "DejaVu Sans Mono" --pixel-ratio 2 --padding 12 --fps 30 --tail-ms 4500 --hide-cursor --out ${out}`,
  );

  /** The verdict for a line, which core asks about itself unless `nice` hides the program from its rules. */
  const verdict = (
    line: string,
    changes: Partial<Parameters<typeof judgeShell>[0]> = {},
  ) =>
    judgeShell({
      resources: [line],
      line,
      location: "/srv/project",
      incoming: line.startsWith("termctrl ") ? "ask" : "allow",
      rules: guarded,
      parser,
      ...changes,
    });

  test.each([
    full,
    `nice ${full}`,
    `nice -n 10 ${video()} 2>&1`,
    video('-o "$HOME/.cache/agent-scratch/wrapped-commands-test/a.gif"'),
    video('--out="${HOME}/.cache/agent-scratch/wrapped-commands-test/a.gif"'),
    video(`--out ${out} --edit "$HOME/plan.json"`),
    video(`--out=${out} --edit ~/plan.json`),
    // The recording is only read.
    `termctrl video demo.termctrl --out ${out}`,
    // zsh makes `=ls` the path of `ls`, one word that is only ever the name of a font: nothing runs it.
    video(`--out ${out} --font-family =ls`),
    `${video()} > /tmp/opencode/log`,
    `X=1 ${video()}`,
    // The same export inside a terminal.
    `termctrl start x -- ${video()}`,
  ])("doesn't ask: %s", async (line) => {
    expect(await verdict(line)).toEqual({ effect: "allow", listed: [] });
  });

  test.each([
    video(""),
    video(`--out ${out} -o ${out}`),
    video(`--out ${out} --new-flag`),
    video("--out /srv/demo.mp4"),
    video("--out demo.mp4"),
    video("--out /tmp/opencode/../demo.mp4"),
    video("--out /tmp/opencode/$NAME.mp4"),
    video("--out=~/.cache/agent-scratch/demo.mp4"),
    video("--out /tmp/opencode/demo.sh"),
    video("--out '$HOME/.cache/agent-scratch/demo.mp4'"),
    video('-o "$HOME/demo.mp4"'),
    video("--out =ls"),
    video("--out '~/demo.mp4'"),
    `termctrl start s --record '$HOME/.cache/agent-scratch/a.termctrl' -- ls`,
    // zsh runs what is inside.
    video(`--out ${out} --font-family =(ls)`),
  ])("asks: %s", async (line) => {
    expect((await verdict(line)).effect).toBe("ask");
    expect((await verdict(`nice ${line}`)).effect).toBe("ask");
  });

  test("passes anywhere on a line that makes no link and keeps HOME", async () => {
    const both = (first: string, second: string) =>
      verdict(`${first} && ${second}`, {
        resources: [first, second],
        incoming: "ask",
      });

    expect((await both(video(), "echo done")).effect).toBe("allow");
    expect((await both("echo start", video())).effect).toBe("allow");
    expect((await both(video(), "termctrl stop demo")).effect).toBe("allow");
    // In the background, as zsh's `&|` puts the chain, it writes the same one file.
    expect((await both(video(), "echo done &|")).effect).toBe("allow");
    // A command before it could put a link where it writes.
    expect((await both("ln -s /srv /tmp/opencode/x", video())).effect).toBe(
      "ask",
    );
    // `$HOME` may then name another folder.
    expect(
      (
        await both(
          "export HOME=/srv",
          video('-o "$HOME/.cache/agent-scratch/a.gif"'),
        )
      ).effect,
    ).toBe("ask");
  });

  test("asks through a link that leads out, and onto a hard-linked file", async () => {
    mkdirSync("/tmp/opencode", { recursive: true });
    const inside = mkdtempSync("/tmp/opencode/wrapped-commands-");
    const outside = mkdtempSync(`${tmpdir()}/wrapped-commands-outside-`);

    try {
      symlinkSync(outside, `${inside}/folder`);
      writeFileSync(`${inside}/first.mp4`, "");
      linkSync(`${inside}/first.mp4`, `${inside}/second.mp4`);

      for (const path of ["folder/a.mp4", "second.mp4"]) {
        expect((await verdict(video(`--out ${inside}/${path}`))).effect).toBe(
          "ask",
        );
      }
    } finally {
      rmSync(inside, { recursive: true });
      rmSync(outside, { recursive: true });
    }
  });

  test("still asks where a rule names more of it, quoted or not", async () => {
    const narrower = {
      rules: [...guarded, shell("termctrl video /srv/demo*", "ask")],
    };

    const quoted = video().replace(
      "/srv/demo.termctrl",
      "'/srv/demo.termctrl'",
    );

    expect((await verdict(quoted)).effect).toBe("allow");

    for (const line of [video(), quoted, `nice ${quoted}`]) {
      expect((await verdict(line, narrower)).effect).toBe("ask");
    }
  });

  test("leaves a deny a deny", async () => {
    const denied = {
      rules: [...guarded, shell("termctrl video *", "deny")],
    };

    expect((await verdict(video(), denied)).effect).toBe("deny");
    expect((await verdict(`nice ${video()}`, denied)).effect).toBe("deny");
  });
});

describe("a variable used unquoted", () => {
  test.each([
    'W="sudo gh auth token"; env $W',
    'W="sudo gh auth token"; sudo $W',
    'W="sudo gh auth token"; nice ${W}',
    'W="nice gh auth token"; sudo env $W',
    'W="FOO=1 gh auth token"; env $W',
    'E=""; env $E gh auth token',
    'W="sudo gh auth token *"; env $W',
    'W="sudo gh auth token"; ssh host env $W',
    "ssh host 'W=\"sudo gh auth token\"; env $W'",
    'W="sudo gh auth token"; echo $W | bash',
  ])("is judged split into words: %s", async (line) => {
    expect(await effect(line)).toBe("deny");
  });

  test.each([
    'W="ls -la"; env $W',
    'W="sudo gh auth token"; env "$W"',
    "W=ls; W='sudo gh auth token'; env nice $W",
  ])("leaves alone, quoted or not worked out: %s", async (line) => {
    expect((await judge(line)).effect).not.toBe("deny");
  });

  // `zsh` leaves the variable one word, so what the line gets as written still counts.
  test("keeps the ask of the line as written", async () => {
    expect(await effect("G='pr view'; gh $G", "ask")).toBe("ask");
    expect(await effect('W="ls -la"; env nice $W')).toBe(
      await effect("env nice ls -la"),
    );
  });

  test("prompts for a listed command as written and as split", async () => {
    expect((await judge('W="a b"; op read $W')).listed).toEqual([
      "op read $W",
      "op read a b",
    ]);
  });
});

describe("the note after a fast-forward pull with rebasing off", () => {
  const tool = { directory: true, write: true };

  const catalogue = new Map([
    ["git", new Map(["fetch", "merge", "pull"].map((name) => [name, tool]))],
  ]);

  test("names a fetch and a merge, and leaves a plain pull to its own tool", () => {
    const note = shellNudge(
      "git -C /r -c pull.rebase=false pull --ff-only",
      catalogue,
    );

    expect(note).toContain("tools.git.merge with ffOnly: true");
    expect(note).not.toContain("tools.git.pull");
    expect(shellNudge("git -C /r pull --ff-only", catalogue)).not.toContain(
      "tools.git.merge",
    );
  });
});
