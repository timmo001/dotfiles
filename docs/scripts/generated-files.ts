// How the reference generators write their pages. With --check they write
// nothing, and instead name each file that differs from what they would write.
import { readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const checking = process.argv.includes('--check');

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function stale(file: string): void {
  console.error(
    `${path.relative(repoRoot, file)} is out of date: run \`mise run docs:gen\` and commit the result`,
  );
  process.exitCode = 1;
}

export async function writeGenerated(file: string, content: string): Promise<void> {
  if (!checking) return writeFile(file, content);
  if ((await readFile(file, 'utf8').catch(() => undefined)) !== content) stale(file);
}

export async function removeGenerated(file: string): Promise<void> {
  if (!checking) return unlink(file);
  stale(file);
}
