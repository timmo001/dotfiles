import { realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/** A path with its links followed, or only tidied when nothing is there. */
const real = (path: string) => realpath(path).catch(() => resolve(path));

/**
 * Where `directory` really is when that is outside `base`, as the `external_directory` rules name it, and
 * undefined when it is `base` or inside it. Links are followed on both sides, so neither a link out of the
 * project nor a sibling sharing its prefix (`/tmp/foo2` beside `/tmp/foo`) counts as inside.
 */
export const externalDirectory = async (directory: string, base: string): Promise<string | undefined> => {
  // Not joined, which would drop a `..` before the link ahead of it is followed.
  const [target, root] = await Promise.all([
    real(isAbsolute(directory) ? directory : `${base}/${directory}`),
    real(base),
  ]);

  const inner = relative(root, target);
  const inside = inner !== ".." && !inner.startsWith(`..${sep}`) && !isAbsolute(inner);

  return inside ? undefined : join(target, "*");
};
