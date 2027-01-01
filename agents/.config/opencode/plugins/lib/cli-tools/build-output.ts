/** @file Which ignored paths a build or an install made, and so can make again. */

/** Only tools make these directories, so what's ignored in one can be made again. */
const TOOL_DIRECTORIES = new Set([
  "node_modules",
  "bower_components",
  "coverage",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".astro",
  ".output",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".vite",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
  ".venv",
  ".gradle",
  ".blume",
  ".blume-verify",
  ".blood",
  ".hutch",
]);

/** Builds write to these, but hand-kept files turn up in them too, so they're looked through. */
const BUILD_DIRECTORIES = new Set(["build", "dist", "out", "target"]);

const BUILD_FILE = /(?:\.(?:tsbuildinfo|pyc)|(?:^|\/)(?:\.coverage|mise\.lock))$/;

/** Secrets, databases and keys, which a build directory's name doesn't vouch for. */
const HAND_KEPT =
  /(?:^|\/)(?:\.env(?:\.[^/]*)?|id_(?:rsa|dsa|ecdsa|ed25519)|[^/]*\.(?:env|(?:db|db3|sqlite|sqlite3)(?:-wal|-shm|-journal)?|key|pem|p12|pfx|ppk|jks|keystore))$/;

/** Whether an ignored path can be made again. A path ending in a slash is a directory. */
export const isBuildOutput = (path: string) => {
  const parents = path.split("/").slice(0, -1);

  return (
    BUILD_FILE.test(path) ||
    // Husky writes these again on install, and mise its lock files.
    /(?:^|\/)(?:\.husky\/_|\.mise\/locks)\//.test(path) ||
    parents.some((part) => TOOL_DIRECTORIES.has(part) || part.endsWith(".egg-info")) ||
    // A directory is listed to look inside it, where one still listed as a directory is a repository.
    (!path.endsWith("/") && !HAND_KEPT.test(path) && parents.some((part) => BUILD_DIRECTORIES.has(part)))
  );
};
