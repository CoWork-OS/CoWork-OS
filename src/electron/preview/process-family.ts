import { execFile } from "node:child_process";

export interface FamilyMember {
  pid: number;
  /** With the pid, tells a process from a later one that got the same number. */
  startedAt: string;
}

/** `ps -axo pid=,ppid=,pgid=,lstart=` prints one process per line. */
export function parseProcessFamily(output: string, root: number): FamilyMember[] {
  const all = output.split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    return match
      ? [
          {
            pid: Number(match[1]),
            parent: Number(match[2]),
            group: Number(match[3]),
            startedAt: match[4]!,
          },
        ]
      : [];
  });
  // Its group too: a process whose parent has ended is no longer below the root.
  const found = new Set(
    all.filter(({ pid, group }) => pid === root || group === root).map(({ pid }) => pid),
  );
  for (let before = -1; before !== found.size;) {
    before = found.size;
    for (const { pid, parent } of all) if (found.has(parent)) found.add(pid);
  }
  return all.filter(({ pid }) => found.has(pid)).map(({ pid, startedAt }) => ({ pid, startedAt }));
}

function listProcesses(): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      "ps",
      ["-axo", "pid=,ppid=,pgid=,lstart="],
      { timeout: 4_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: "C" } },
      (error, stdout) => resolve(error ? "" : stdout),
    );
  });
}

/**
 * A program and everything it started. A task runner such as Turborepo gives each task a process
 * group of its own, so the program's own group is not enough.
 */
export async function processFamily(root: number): Promise<FamilyMember[]> {
  if (process.platform === "win32") return [];
  return parseProcessFamily(await listProcesses(), root);
}

/** Ends those of a family that outlived their program. */
export async function endSurvivors(family: FamilyMember[], graceMs = 1_000): Promise<void> {
  const signal = async (name: NodeJS.Signals) => {
    const now = new Set(
      (await listProcesses()).split("\n").map((line) => line.trim().replace(/\s+/g, " ")),
    );
    const alive = family.filter(({ pid, startedAt }) => {
      const started = startedAt.replace(/\s+/g, " ");
      return [...now].some((line) => line.startsWith(`${pid} `) && line.endsWith(` ${started}`));
    });
    for (const { pid } of alive) {
      try {
        process.kill(pid, name);
      } catch {
        // It ended in the meantime.
      }
    }
    return alive.length;
  };
  if (family.length === 0 || (await signal("SIGTERM")) === 0) return;
  await new Promise((resolve) => setTimeout(resolve, graceMs));
  await signal("SIGKILL");
}
