/**
 * A workspace's setup for new task worktrees: untracked files to copy from the main checkout
 * (such as `.env`), and a setup command the agent runs first (such as `npm install`). Kept in
 * app settings, never read from the repository, so a cloned repo can't set it.
 */
export interface WorktreeSetupRecipe {
  /** Paths relative to the repository root, e.g. `.env` or `apps/web/.env.local`. */
  copyFiles?: string[];
  /** One command, run by the agent in the new worktree before its work. */
  setupCommand?: string;
}

export const MAX_RECIPE_COPY_FILES = 20;
export const MAX_RECIPE_COMMAND_CHARS = 500;
/** Files larger than this aren't copied. */
export const MAX_RECIPE_COPY_BYTES = 1024 * 1024;

/**
 * A safe relative file path inside the repository, or null: no absolute paths, no `..`, nothing
 * under `.git`, `.cowork` or the worktrees folder.
 */
export function normalizeRecipePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "");
  if (!trimmed || trimmed.length > 300 || /\p{Cc}|\p{Cf}/u.test(trimmed)) return null;
  if (trimmed.startsWith("/") || /^[A-Za-z]:/.test(trimmed) || trimmed.endsWith("/")) return null;
  const parts = trimmed.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  const first = parts[0].toLowerCase();
  if (first === ".git" || first === ".cowork" || first === ".cowork-worktrees") return null;
  if (parts.some((part) => part.toLowerCase() === ".git")) return null;
  return parts.join("/");
}

/** The copy list, one path per line or entry: cleaned, each once, at most 20. */
export function normalizeRecipeCopyFiles(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/\r?\n|,/)
      : [];
  const out: string[] = [];
  for (const entry of raw) {
    const path = normalizeRecipePath(entry);
    if (path && !out.includes(path)) out.push(path);
    if (out.length >= MAX_RECIPE_COPY_FILES) break;
  }
  return out;
}

/** The setup command: one line, no control characters, at most 500 characters. */
export function normalizeRecipeCommand(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\p{Cc}|\p{Cf}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_RECIPE_COMMAND_CHARS);
}

export function normalizeRecipe(value: unknown): WorktreeSetupRecipe | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const copyFiles = normalizeRecipeCopyFiles(record.copyFiles);
  const setupCommand = normalizeRecipeCommand(record.setupCommand);
  if (copyFiles.length === 0 && !setupCommand) return null;
  return { ...(copyFiles.length ? { copyFiles } : {}), ...(setupCommand ? { setupCommand } : {}) };
}

/** What the agent reads in a new worktree that has a setup command. */
export function worktreeSetupPromptNote(command: string | undefined): string {
  const cleaned = normalizeRecipeCommand(command);
  if (!cleaned) return "";
  return `- Setup: before other work in this worktree, run its setup command once with run_command: \`${cleaned}\`. Skip it if you already ran it in this task. If it fails, say so and continue only if the task doesn't depend on it.`;
}
