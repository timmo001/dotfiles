import { hostname } from "node:os";
import { join } from "node:path";
import { Effect, FileSystem, Schema } from "effect";
import { writeFileAtomic } from "./atomicWrite.js";
import { CONFIG_DIR, HOME_DIR, displayPath } from "./paths.js";
import { plural } from "./runSummary.js";
import { notable, skip, warn } from "./updateSummary.js";
import type { RecapEntry } from "./updateSummary.js";

/** The peer public keys every device should trust, stowed from the private overlay. */
export const SSH_AUTHORIZED_KEYS_CONFIG_PATH = join(
  CONFIG_DIR,
  "dot",
  "ssh-authorized-keys.yml",
);

/** The SSH directory, which OpenSSH's StrictModes wants private to the user. */
export const SSH_DIR = join(HOME_DIR, ".ssh");

/** The user's SSH authorised keys file. */
export const SSH_AUTHORIZED_KEYS_PATH = join(SSH_DIR, "authorized_keys");

const SshAuthorizedKeysConfig = Schema.Struct({
  keys: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      /** The key's own hostname, where it isn't installed so a device never trusts itself twice. */
      host: Schema.optionalKey(Schema.String),
      key: Schema.String,
    }),
  ),
});

/** Failure to read the key list or to write the authorised keys file. */
class SshAuthorizedKeysError extends Schema.TaggedError<SshAuthorizedKeysError>()(
  "SshAuthorizedKeysError",
  { message: Schema.String },
) {}

/**
 * A key's identity: its type and blob, the first two whitespace-separated
 * tokens, ignoring any comment. Null for blank and comment lines.
 */
export const keyIdentity = (line: string): string | null => {
  const [type, blob] = line.trim().split(/\s+/);

  return type === undefined || blob === undefined || type.startsWith("#")
    ? null
    : `${type} ${blob}`;
};

/** The keys from `wanted` whose identity isn't in `existing`, once each. */
export const missingKeys = (
  existing: string,
  wanted: readonly string[],
): readonly string[] => {
  const seen = new Set(
    existing.split("\n").flatMap((line) => keyIdentity(line) ?? []),
  );

  return wanted.flatMap((key) => {
    const identity = keyIdentity(key);

    if (identity === null || seen.has(identity)) return [];

    seen.add(identity);

    return [key.trim()];
  });
};

/**
 * Append the listed peer keys this device doesn't trust yet to
 * `~/.ssh/authorized_keys`. Existing lines are never changed or removed, and
 * the file is only written, as a private regular file, when a key is added.
 */
export const syncSshAuthorizedKeys = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  if (!(yield* fs.exists(SSH_AUTHORIZED_KEYS_CONFIG_PATH)))
    return skip("SSH authorised keys skipped (no list)");

  const config = yield* fs.readFileString(SSH_AUTHORIZED_KEYS_CONFIG_PATH).pipe(
    Effect.flatMap((text) => Effect.try(() => Bun.YAML.parse(text))),
    Effect.flatMap(Schema.decodeUnknownEffect(SshAuthorizedKeysConfig)),
    Effect.mapError(
      (cause) =>
        new SshAuthorizedKeysError({
          message: `read ${displayPath(SSH_AUTHORIZED_KEYS_CONFIG_PATH)}: ${cause.message}`,
        }),
    ),
  );

  const localHost = hostname();

  const existing = (yield* fs.exists(SSH_AUTHORIZED_KEYS_PATH))
    ? yield* fs.readFileString(SSH_AUTHORIZED_KEYS_PATH).pipe(
        Effect.mapError(
          (cause) =>
            new SshAuthorizedKeysError({
              message: `read ${displayPath(SSH_AUTHORIZED_KEYS_PATH)}: ${cause.message}`,
            }),
        ),
      )
    : "";

  const added = missingKeys(
    existing,
    config.keys
      .filter((entry) => entry.host !== localHost)
      .map((entry) => {
        const trimmed = entry.key.trim();

        return trimmed.split(/\s+/).length === 2
          ? `${trimmed} ${entry.name}`
          : trimmed;
      }),
  );

  if (added.length === 0) return skip("SSH authorised keys already up to date");

  const separator = existing === "" || existing.endsWith("\n") ? "" : "\n";

  yield* fs.makeDirectory(SSH_DIR, { recursive: true, mode: 0o700 });
  yield* Effect.try({
    try: () =>
      writeFileAtomic(
        SSH_AUTHORIZED_KEYS_PATH,
        `${existing}${separator}${added.join("\n")}\n`,
        { mode: 0o600 },
      ),
    catch: (cause) =>
      new SshAuthorizedKeysError({
        message: `write ${displayPath(SSH_AUTHORIZED_KEYS_PATH)}: ${String(cause)}`,
      }),
  });

  return notable(
    `Added ${plural(added.length, "SSH authorised key")} to ${displayPath(SSH_AUTHORIZED_KEYS_PATH)}`,
  );
}).pipe(
  Effect.catch((error) =>
    Effect.succeed<RecapEntry>(
      warn(`SSH authorised keys not synced: ${error.message}`),
    ),
  ),
  Effect.withSpan("SshAuthorizedKeys.sync"),
);
