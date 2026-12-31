/** Which chats are open in a running Claude Code, by the notes each one keeps while it runs. */
import * as fs from "node:fs/promises";
import * as path from "node:path";

const MAX_NOTES = 500;
const MAX_NOTE_BYTES = 64 * 1024;

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // It runs, for another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Conversation ids. Empty when the program keeps no such notes. */
export async function openClaudeChats(claudeDir: string): Promise<Set<string>> {
  const dir = path.join(claudeDir, "sessions");
  const names = await fs.readdir(dir).catch(() => []);
  const open = new Set<string>();
  await Promise.all(
    names
      .filter((name) => /^\d+\.json$/.test(name))
      .slice(0, MAX_NOTES)
      .map(async (name) => {
        const file = path.join(dir, name);
        try {
          const stat = await fs.lstat(file);
          if (!stat.isFile() || stat.size > MAX_NOTE_BYTES) return;
          const note = JSON.parse(await fs.readFile(file, "utf8")) as Record<string, unknown>;
          const pid = Number.parseInt(name, 10);
          if (typeof note?.sessionId === "string" && pid > 0 && isRunning(pid)) {
            open.add(note.sessionId);
          }
        } catch {
          // Written at this moment, or something else.
        }
      }),
  );
  return open;
}
