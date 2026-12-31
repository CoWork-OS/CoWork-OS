import { useState } from "react";
import type { AgentHistoryUsage, FoundProject, FoundProjects } from "../../../shared/onboarding";
import { formatLimitAge } from "../../claude-code/limits-text";
import { showProjectsInSidebar } from "../../utils/sidebar-shown-projects";

const RECENT_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TICKED = 10;

/** Ticked to begin with: what was worked on in the last month, and not too many of them. */
export function initialChoice(projects: readonly FoundProject[], now: number): Set<string> {
  return new Set(
    projects
      .filter((project) => now - project.lastUsedAt < RECENT_MS)
      .slice(0, MAX_TICKED)
      .map((project) => project.path),
  );
}

function limitName(minutes: number): string {
  if (minutes === 10_080) return "weekly limit";
  return minutes % 1440 === 0
    ? `${minutes / 1440}-day limit`
    : `${Math.round(minutes / 60)}-hour limit`;
}

/** "Codex: 12 sessions in the last 7 days, weekly limit 40% used (2 hours ago)" */
export function describeUsage(usage: AgentHistoryUsage, now: number): string {
  const count = usage.sessionsLastWeek;
  const parts = [`${count.toLocaleString()} session${count === 1 ? "" : "s"} in the last 7 days`];
  for (const limit of usage.limits ?? []) {
    if (limit.resetsAt !== undefined && limit.resetsAt <= now) continue;
    parts.push(
      `${limitName(limit.windowMinutes)} ${Math.round(limit.percent)}% used (${formatLimitAge(limit.recordedAt, now)})`,
    );
  }
  // Codex is named because its row is called ChatGPT.
  return `${usage.agent === "codex" ? "Codex: " : ""}${parts.join(", ")}`;
}

/** The search for projects on the first screen. Nothing is read before `find`. */
export function useFindProjects() {
  const [found, setFound] = useState<FoundProjects | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<"finding" | "adding" | null>(null);
  const [error, setError] = useState("");

  const run = async <T>(what: "finding" | "adding", action: () => Promise<T>) => {
    setBusy(what);
    setError("");
    try {
      return await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      return null;
    } finally {
      setBusy(null);
    }
  };

  const find = (includeUsage: boolean) =>
    run("finding", async () => {
      const result = await window.electronAPI.findProjects!({ includeUsage });
      setFound(result);
      setChosen(initialChoice(result.projects, Date.now()));
    });

  /** Adds the ticked folders. False when that failed, with the reason in `error`. */
  const add = async (): Promise<boolean> => {
    if (chosen.size === 0) return true;
    const ids = await run("adding", () =>
      window.electronAPI.addFoundProjects!({ paths: [...chosen] }),
    );
    if (!ids) return false;
    showProjectsInSidebar(ids);
    setFound(
      (known) =>
        known && {
          ...known,
          projects: known.projects.filter((project) => !chosen.has(project.path)),
          alreadyAdded: known.alreadyAdded + ids.length,
        },
    );
    setChosen(new Set());
    return true;
  };

  return { found, chosen, setChosen, busy, error, find, add };
}
