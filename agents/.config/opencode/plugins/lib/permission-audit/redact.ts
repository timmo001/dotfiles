// Copied from timmo001/upkeep at commit 4871a064c28d3b110c3b1511324c3b27ddcde48d. Keep it standalone: no imports.

/**
 * Hides the secrets a command, script or message carries, before any of it is
 * stored or shown. Names, headers and addresses stay, so what's being passed
 * is still plain.
 */

export const redacted = "[redacted]";

/** A value that only names where a secret comes from, or is already hidden. */
const reference = /^(?:\\?["'])?(?:\$|`|<|\{|\[redacted\]|\*\*\*|~\/|\.\.?\/)/;

/** The same, for a value that may hold several `name=value` parts. */
const referenced =
  /^(?:(?:[\w.-]+=)?(?:\$\([^)]*\)|\$\{[^}]*\}|\$\w+|`[^`]*`|<[^<>]*>|\{\{?[^{}]*\}\}?|\[redacted\]|\*{3,}|\.{3}|\u2026|%s)[\s;,]*)+$/;

/** A type or an empty value, as code writes where a secret would go. */
const keyword =
  /^(?:string|str|number|boolean|bool|bytes|object|unknown|undefined|null|none|nil|true|false|required|optional)$/i;

const identifier = /^[A-Za-z_$][\w$]*[?!]?$/;

const member = /^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)+\??$/;

/** `sys.argv[1]`, or `os.environ[` where its quoted key follows. */
const indexed = /^[A-Za-z_$][\w$.?]*\[(?:.*\])?$/;

/** A backslash at a line's end that carries the word on to the next. */
const carried = String.raw`\\\r?\n(?=[^\s"'])`;

/** What separates two words, a carried line included. */
const gap = String.raw`(?:[ \t]|\\\r?\n)`;

const word = String.raw`(?:${carried}|\\(?![\r\n"'])|[^\s;&|()"',}\\])+`;

// Nothing that opens with a space or a separator: that quote closed something
const quoted = String.raw`"(?![\s;&|)\],])(?:\\[\s\S]|[^"\\\n])*"|'(?![\s;&|)\],])[^'\n]*'|\\"(?:\\(?!")[^\n]|[^"\\\n])*\\"`;

const value = `(${quoted}|${word})`;

/** A token's characters, a carried line among them. */
const chars = (body: string, least: number) =>
  String.raw`(?:${body}|${carried}){${least},}`;

const prefixed = new RegExp(
  String.raw`(?<![A-Za-z0-9_-])(?:${[
    `(?:upk|ghp|gho|ghs|ghu|ghr|github_pat)_${chars("[A-Za-z0-9_-]", 8)}`,
    `sk-${chars("[A-Za-z0-9_-]", 16)}`,
    `(?:sk|rk)_(?:live|test)_${chars("[A-Za-z0-9]", 10)}`,
    `whsec_${chars("[A-Za-z0-9]", 16)}`,
    `glpat-${chars("[A-Za-z0-9_.-]", 16)}`,
    `npm_${chars("[A-Za-z0-9]", 30)}`,
    `hf_${chars("[A-Za-z0-9]", 30)}`,
    `(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])`,
    `(?:xox[abprs]|xapp)-${chars("[A-Za-z0-9-]", 8)}`,
    `AIza${chars("[A-Za-z0-9_-]", 30)}`,
    String.raw`eyJ${chars("[A-Za-z0-9_-]", 8)}\.${chars("[A-Za-z0-9_-]", 8)}\.${chars("[A-Za-z0-9_-]", 8)}`,
  ].join("|")})`,
  "g",
);

const webhook =
  /((?:hooks\.slack\.com\/(?:services|workflows|triggers)|discord(?:app)?\.com\/api\/webhooks\/\d+)\/)[A-Za-z0-9/_-]+/g;

const privateKey =
  /(-----BEGIN [A-Z ]*PRIVATE KEY-----)(?=\s|\\n)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g;

const headerName =
  "(?:authorization|x-api-key|x-goog-api-key|x-auth-token|private-token|cookie)";

const scheme = String.raw`((?:(?:bearer|basic|token|digest|apikey)[ \t]+)?)`;

const schemeOnly = /^(?:bearer|basic|token|digest|apikey)$/i;

/** `-H "Cookie: …"`: the whole value, up to the quote that opened the header. */
const quotedHeader = new RegExp(
  String.raw`(\\?["'])([\w-]*?${headerName}:[ \t]*)${scheme}((?:(?!\1|\\[rn])(?:\\[\s\S]|[^\\\r\n]))+)`,
  "gi",
);

/** `"Cookie": "…"`: the whole quoted value. */
const headerString = new RegExp(
  String.raw`(${headerName}(?:\\?["'])?\]?[ \t]*[:=][ \t]*)(\\?["'])(?![\s;&|)\],+])${scheme}((?:(?!\2)(?:\\[\s\S]|[^\\\r\n]))+)(?=\2)`,
  "gi",
);

/** A header on a line of its own: the rest of the line, short of a quote it didn't open. */
const headerLine = new RegExp(
  String.raw`(^[ \t]*(?:[<>*+-][ \t]+)?|\\n)([\w-]*?${headerName}:[ \t]*)${scheme}((?:"[^"\r\n]*"|'[^'\r\n]*'|\\\r?\n|\\(?![rn"'])|[^\r\n"'\\])+)`,
  "gim",
);

/** A header written bare: only the one word after it. */
const headerWord = new RegExp(
  String.raw`(${headerName}(?:\\?["'])?\]?)([ \t]*[:=]${gap}*)${scheme}((?:${carried}|[^\s"',;&|>$\x60<[\\{}()])+)`,
  "gi",
);

const codeLine =
  /^(?:[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*|\[[^\]]*\]|\([^()]*\))+[,;]?|[A-Za-z_$][\w$]*[,;]|(?:string|str|number|bytes|boolean)\b[ |\w[\]<>.]*[,;]?)$/;

/** Whether a header's value names a secret, or is too little to be one. */
const bare = (held: string) =>
  held.length < 3 || schemeOnly.test(held) || referenced.test(held);

const bearer = new RegExp(
  String.raw`(\bBearer[ \t]+)(?:[A-Za-z0-9._~+/=-]|${carried}){16,}`,
  "g",
);

/** A password may hold a raw `@`, so it runs to the last one before the host. */
const userinfo =
  /(\b[a-z][a-z0-9+.-]{0,40}:\/\/[^\s/:@'"]*:)((?:[^\s/@'"$]+|(?=@[^\s/@'"$?#]*@))(?:@[^\s/@'"$?#]*)*)@/gi;

/** Each run of a program, up to where the shell would end it. */
const run = (program: string) =>
  new RegExp(
    String.raw`(?<![\w-])(?:${program})(?![\w-])(?:\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'[^']*'|[^\n;|&"'\\])*`,
    "g",
  );

const curl = run("curl");

const curlUser = new RegExp(
  String.raw`((?<=\s)(?:-[A-Za-z]*[uU]|--(?:proxy-)?user)(?:=|${gap}*))(?:(["'])([^:"'\n]*:)((?:\\[\s\S]|(?!\2)[^\\\n])+)|([^\s:'"]+:)((?:${carried}|\\(?![\r\n])|[^\s'"\\;&|()<>])+))`,
  "g",
);

const curlCookie = new RegExp(
  String.raw`((?<=\s)(?:-[A-Za-z]*b${gap}*|--cookie(?:=|${gap}+)))(?:(["'])((?:\\[\s\S]|(?!\2)[^\\\n])+)\2|((?:${carried}|[^\s"'\\;&|()<>])+))`,
  "g",
);

const mysql = run("(?:mysql|mariadb)(?:dump|admin|import|-dump|-admin)?");

const attachedPassword = new RegExp(String.raw`((?<=\s)-p)${value}`, "g");

const sshpass = run("sshpass");

const sshpassPassword = new RegExp(
  String.raw`^(sshpass(?:${gap}+-(?:[ve]|[fdP]${gap}*\S+))*${gap}+-p${gap}*)${value}`,
);

const redis = run("redis-cli");

const redisPassword = new RegExp(String.raw`((?<=\s)-a${gap}+)${value}`, "g");

const login = run(
  String.raw`(?:docker|podman|nerdctl|buildah|skopeo|helm\s+registry)\s+login`,
);

const loginPassword = new RegExp(
  String.raw`((?<=\s)-p(?:=|${gap}*))${value}`,
  "g",
);

/** `-u user:password` anywhere else, where digits alone are a group's id. */
const userFlag = /((?:\s-u|\s--user)\s+["']?[^\s:'"$]+:)([^\s'"$]+)/g;

const aws = new RegExp(
  String.raw`((?:aws_(?:secret_access_key|session_token)(?:\\?["'])?\]?[ \t]*[=:]${gap}*|configure\s+set\s+(?:\S+\.)?aws_(?:secret_access_key|session_token)${gap}+|--(?:secret-access-key|session-token)(?:=|${gap}+)))${value}`,
  "gi",
);

/**
 * A variable in capitals, as the environment names them: any value typed out is
 * hidden. `PASS` alone only with `=`, since a test run prints `PASS: 12`.
 */
const variable = new RegExp(
  String.raw`\b((?=[A-Z0-9_]*?(?<![A-Z0-9])(?:TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY)(?![A-Z0-9]))[A-Z][A-Z0-9_]*|[A-Z][A-Z0-9_]*_(?:KEY|PASS)|PGPASSWORD|SSHPASS|MYSQL_PWD|PASS(?=["']?[ \t]*=))(["']?[ \t]*[=:]${gap}*)${value}`,
  "g",
);

/** A file's path or name, which is all a `_FILE` or `_PATH` variable holds. */
const path = /^\\?["']?(?:[^"'\n]*\/|[\w.-]+\.[A-Za-z]{1,5}\\?["']?$)/;

/** A key or query parameter named for a secret, in any case. */
const keyed = new RegExp(
  String.raw`((?:token|secret|password|passwd|passphrase|api[_-]?key|access[_-]?key|client[_-]?secret)(?:\\?["'])?\]?)([ \t]*[=:]${gap}*)${value}`,
  "gi",
);

const flagged = new RegExp(
  String.raw`(--(?:(?:client|access|auth|refresh|api|app|db|admin|root|user|bot|http|ftp|proxy)-)?(?:token|secret|password|passphrase|api-key|secret-key)${gap}+|--oauth2-bearer(?:=|${gap}+))${value}`,
  "gi",
);

/** Whether an unquoted value after `=` or `:` reads as code rather than as a secret typed out. */
const code = (join: string, held: string, after: string) =>
  reference.test(held) ||
  keyword.test(held) ||
  indexed.test(held) ||
  /^[([]/.test(after) ||
  (member.test(held) && (join !== "=" || !/\d/.test(held))) ||
  (identifier.test(held) && !/\d/.test(held) && /^[,)]/.test(after));

const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Whether what's after a name for a secret is the secret, typed out. */
const typed = (
  name: string,
  join: string,
  held: string,
  before: string,
  after: string,
) => {
  if (reference.test(held)) return false;

  const inside = /^(\\?["'])([\s\S]*)\1$/.exec(held)?.[2];

  if (inside !== undefined) return inside.length >= 6;

  if (held.length < 6 || held.startsWith("/") || code(join, held, after))
    return false;

  // `token=token` passes a variable on
  const full = (/[\w-]*$/.exec(before)?.[0] ?? "") + name;

  if (plain(held) === plain(full)) return false;

  if (/\d/.test(held)) return true;

  // A YAML or header line, not a type or a word in a sentence
  if (join.includes(":"))
    return (
      /(?:^|\n|\\n|["'])[ \t]*(?:(?:[-*+>#]|export)[ \t]+)?[\w.-]*$/.test(
        before,
      ) && /^[ \t]*(?:$|[\r\n"'#]|\\n)/.test(after)
    );

  return !(/\s/.test(join) && identifier.test(held));
};

const keep = (all: string, name: string, held: string) =>
  reference.test(held) ? all : `${name}${redacted}`;

const header = (text: string) =>
  text
    .replace(
      quotedHeader,
      (all, open: string, name: string, kind: string, held: string) => {
        const trimmed = held.trimEnd();

        return bare(trimmed)
          ? all
          : `${open}${name}${kind}${redacted}${held.slice(trimmed.length)}`;
      },
    )
    .replace(
      headerString,
      (all, name: string, open: string, kind: string, held: string) =>
        bare(held.trim()) || keyword.test(held)
          ? all
          : `${name}${open}${kind}${redacted}`,
    )
    .replace(
      headerLine,
      (all, start: string, name: string, kind: string, held: string) => {
        const trimmed = held.trimEnd();

        return bare(trimmed) ||
          /^["'[{]/.test(trimmed) ||
          (kind === "" && codeLine.test(trimmed))
          ? all
          : `${start}${name}${kind}${redacted}${held.slice(trimmed.length)}`;
      },
    )
    .replace(
      headerWord,
      (
        all,
        name: string,
        join: string,
        kind: string,
        held: string,
        at: number,
        whole: string,
      ) =>
        held.length < 4 ||
        schemeOnly.test(held) ||
        code(join, held, whole.slice(at + all.length)) ||
        // `session=$SESSION` is a name and where its value comes from
        (held.endsWith("=") &&
          /^[$\x60<{]/.test(whole.slice(at + all.length))) ||
        (kind === "" && /\s/.test(join) && /^[A-Za-z_]+$/.test(held))
          ? all
          : `${name}${join}${kind}${redacted}`,
    );

const programs = (text: string) =>
  text
    .replace(curl, (command) =>
      command
        .replace(
          curlUser,
          (
            all,
            flag: string,
            open: string | undefined,
            user: string | undefined,
            held: string | undefined,
            bareUser: string | undefined,
            bareHeld: string | undefined,
          ) => {
            if (reference.test(held ?? bareHeld ?? "")) return all;

            return open === undefined
              ? `${flag}${bareUser}${redacted}`
              : `${flag}${open}${user}${redacted}`;
          },
        )
        .replace(
          curlCookie,
          (
            all,
            flag: string,
            open: string | undefined,
            held: string | undefined,
            word: string | undefined,
          ) => {
            const cookie = held ?? word ?? "";

            // Without an `=`, curl reads it as the name of a file
            return !cookie.includes("=") || referenced.test(cookie)
              ? all
              : `${flag}${open ?? ""}${redacted}${open ?? ""}`;
          },
        ),
    )
    .replace(mysql, (command) => command.replace(attachedPassword, keep))
    .replace(sshpass, (command) => command.replace(sshpassPassword, keep))
    .replace(redis, (command) => command.replace(redisPassword, keep))
    .replace(login, (command) => command.replace(loginPassword, keep));

export const redactSecrets = (text: string): string =>
  programs(
    header(
      text
        .replace(privateKey, `$1\n${redacted}\n$2`)
        .replace(prefixed, redacted)
        .replace(webhook, `$1${redacted}`),
    )
      .replace(bearer, `$1${redacted}`)
      .replace(userinfo, `$1${redacted}@`),
  )
    .replace(userFlag, (all, name: string, held: string) =>
      /^\d+$/.test(held) ? all : keep(all, name, held),
    )
    .replace(
      aws,
      (all, name: string, held: string, at: number, whole: string) =>
        code(" ", held, whole.slice(at + all.length))
          ? all
          : `${name}${redacted}`,
    )
    .replace(
      variable,
      (
        all,
        name: string,
        join: string,
        held: string,
        at: number,
        whole: string,
      ) =>
        reference.test(held) ||
        held === '""' ||
        held === "''" ||
        (/_(?:FILE|PATH)$/.test(name) && path.test(held)) ||
        (/[\s:]/.test(join) &&
          (keyword.test(held) ||
            member.test(held) ||
            indexed.test(held) ||
            /^[([]/.test(whole.slice(at + all.length))))
          ? all
          : `${name}${join}${redacted}`,
    )
    .replace(
      keyed,
      (
        all,
        name: string,
        join: string,
        held: string,
        at: number,
        whole: string,
      ) =>
        typed(
          name,
          join,
          held,
          whole.slice(Math.max(0, at - 200), at),
          whole.slice(at + all.length, at + all.length + 200),
        )
          ? `${name}${join}${redacted}`
          : all,
    )
    .replace(flagged, (all, name: string, held: string) =>
      // `--secret id=npm,src=…` says where a secret is read from
      /^(?:-|\/|(?:id|type)=)/.test(held) ||
      reference.test(held) ||
      held.length < 6
        ? all
        : `${name}${redacted}`,
    );
