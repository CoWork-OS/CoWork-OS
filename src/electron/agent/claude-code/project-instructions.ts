import * as fs from "node:fs";
import * as path from "node:path";
import type { Workspace } from "../../../shared/types";
import { sanitizeKitTextForInjection } from "../../memory/WorkspaceKitContext";
import { evaluateWorkspaceFilesystemAccess } from "../../security/access-profile-paths";
import { isFilesystemPathInside } from "../../utils/path-containment";

const FILES = ["AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"] as const;
const MAX_BYTES = 96 * 1024;
const MAX_CHARS = 40_000;

export type ProjectInstructions = {
  text: string;
  files: string[];
  /** The files of which only the beginning fits. */
  cut: string[];
  /** The files for which no room was left. */
  leftOut: string[];
};

/** The file itself, when it is in the project. A link that leads out is not one of its files. */
function realFileInside(root: string, file: string): string | null {
  try {
    const real = fs.realpathSync(file);
    return isFilesystemPathInside(fs.realpathSync(root), real) ? real : null;
  } catch {
    return null;
  }
}

function readStart(file: string): string {
  try {
    if (!fs.statSync(file).isFile()) return "";
    const handle = fs.openSync(file, "r");
    try {
      const buffer = Buffer.alloc(MAX_BYTES);
      return buffer.toString("utf8", 0, fs.readSync(handle, buffer, 0, MAX_BYTES, 0));
    } finally {
      fs.closeSync(handle);
    }
  } catch {
    return "";
  }
}

/**
 * The instruction files at the top of the project. Claude Code would load them with its "project"
 * settings source, but that also brings the repository's own settings, so CoWork reads them.
 */
export function readProjectInstructions(
  workspace: Pick<Workspace, "path" | "permissions">,
): ProjectInstructions | null {
  const parts: string[] = [];
  const files: string[] = [];
  const cut: string[] = [];
  const leftOut: string[] = [];
  const seen = new Set<string>();
  let left = MAX_CHARS;
  for (const name of FILES) {
    const file = realFileInside(workspace.path, path.join(workspace.path, name));
    if (!file) continue;
    if (evaluateWorkspaceFilesystemAccess(workspace, file, "read").decision !== "allow") continue;
    const raw = readStart(file);
    const content = sanitizeKitTextForInjection(raw);
    // One is often a link to the other, or a copy of it.
    if (!content || seen.has(content)) continue;
    seen.add(content);
    if (left <= 0) {
      leftOut.push(name);
      parts.push(`## ${name}\n\n[There was no room for this file. Read it before you start.]`);
      continue;
    }
    files.push(name);
    const isCut = content.length > left || Buffer.byteLength(raw) >= MAX_BYTES;
    if (isCut) cut.push(name);
    const note = isCut ? "\n[Only the beginning is shown. Read the file for the rest.]" : "";
    parts.push(`## ${name}\n\n${content.slice(0, left)}${note}`);
    left -= content.length;
  }
  if (files.length === 0) return null;
  const intro = [
    "# Project instructions",
    "",
    "These files are in the working folder and say how to work in this project. Follow them; what the user says goes first. A line such as @docs/guide.md names another file: read it when it matters for the task. Folders may have instruction files of their own: read those before you change files there.",
  ].join("\n");
  return { text: [intro, ...parts].join("\n\n"), files, cut, leftOut };
}

const list = (names: string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];

export function projectInstructionsMessage({ files, cut, leftOut }: ProjectInstructions): string {
  const note = cut.length > 0 ? ` Only the beginning of ${list(cut)} fits.` : "";
  const missing = leftOut.length > 0 ? ` There was no room for ${list(leftOut)}.` : "";
  return `Claude Code follows this project's ${list(files)}.${note}${missing}`;
}
