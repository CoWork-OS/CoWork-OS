import * as fs from "node:fs/promises";
import * as path from "node:path";

/** Folders a tool makes again from tracked files: installed packages and tool caches. */
const REBUILDABLE_FOLDERS = new Set([
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
  ".nox",
  ".turbo",
  ".parcel-cache",
  ".gradle",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".angular",
  ".nyc_output",
  "coverage",
]);
const REBUILDABLE_FILE =
  /^(?:\.DS_Store|Thumbs\.db|\.eslintcache|\.stylelintcache|.+\.(?:tsbuildinfo|pyc))$/;
/** CoWork's own scratch folder. Its other folders can hold results. */
const SCRATCH = ".cowork/tmp";
const MAX_COMPARED_BYTES = 1024 * 1024;
/** Entries looked at before a folder counts as something to keep. */
const MAX_ENTRIES = 300;
/** Entries a person's answer can cover. A checkout with more is theirs to clear out. */
const MAX_STATED_ENTRIES = 50_000;

async function sameFile(copy: string, original: string, size: number): Promise<boolean> {
  if (size > MAX_COMPARED_BYTES) return false;
  try {
    const stat = await fs.lstat(original);
    if (!stat.isFile() || stat.size !== size) return false;
    const [a, b] = await Promise.all([fs.readFile(copy), fs.readFile(original)]);
    return a.equals(b);
  } catch {
    return false;
  }
}

/**
 * The ignored files that would be gone with a checkout, relative to it. Left out is what costs
 * nothing: installed packages, caches, and files the project folder has too, such as an `.env`
 * copied from there. Build output stays in the list, because nobody can tell it from a result.
 */
export async function checkoutLeftovers(
  project: string,
  checkout: string,
  ignored: readonly string[],
): Promise<string[]> {
  let budget = MAX_ENTRIES;
  const look = async (relative: string): Promise<string[]> => {
    const name = path.posix.basename(relative);
    const full = path.join(checkout, ...relative.split("/"));
    const stat = await fs.lstat(full).catch(() => null);
    // Only the link goes, never what it points to.
    if (!stat || stat.isSymbolicLink()) return [];
    if (!stat.isDirectory()) {
      if (REBUILDABLE_FILE.test(name)) return [];
      const original = path.join(project, ...relative.split("/"));
      return stat.isFile() && (await sameFile(full, original, stat.size)) ? [] : [relative];
    }
    if (REBUILDABLE_FOLDERS.has(name) || relative === SCRATCH) return [];
    const children = await fs.readdir(full).catch(() => null);
    if (!children) return [`${relative}/`];
    budget -= children.length;
    if (budget < 0) return [`${relative}/`];
    const found: string[] = [];
    for (const child of children.sort()) found.push(...(await look(`${relative}/${child}`)));
    // One name says more than a list of everything in it, except for CoWork's own folder.
    return found.length > 1 && relative !== ".cowork" ? [`${relative}/`] : found;
  };
  const left: string[] = [];
  for (const entry of ignored) left.push(...(await look(entry.replace(/\/+$/, ""))));
  return left;
}

/**
 * Changes when any file below these entries is added, removed or written. The entries can be
 * folders, whose names alone would hide that. Null when there is too much to look through.
 */
export async function leftoversState(
  checkout: string,
  entries: readonly string[],
): Promise<string[] | null> {
  const state: string[] = [];
  const queue = entries.map((entry) => entry.replace(/\/+$/, ""));
  for (let relative = queue.pop(); relative !== undefined; relative = queue.pop()) {
    if (state.length >= MAX_STATED_ENTRIES) return null;
    const full = path.join(checkout, ...relative.split("/"));
    const stat = await fs.lstat(full, { bigint: true });
    if (stat.isDirectory()) {
      state.push(`${relative}/`);
      for (const child of await fs.readdir(full)) queue.push(`${relative}/${child}`);
    } else state.push(`${relative}\0${stat.size}\0${stat.mtimeNs}\0${stat.ctimeNs}`);
  }
  return state.sort();
}

/** "a", "a and b", "a, b and 3 more". */
export function nameFiles(files: readonly string[]): string {
  if (files.length <= 1) return files[0] ?? "";
  if (files.length === 2) return `${files[0]} and ${files[1]}`;
  return `${files[0]}, ${files[1]} and ${files.length - 2} more`;
}
