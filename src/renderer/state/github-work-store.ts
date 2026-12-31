import { useSyncExternalStore } from "react";
import type { GitHubProject, GitHubWork } from "../../shared/github-work";
import { hasHostMethods } from "../host/browser-capabilities";

interface GitHubSnapshot {
  /** Empty in the browser app, in a guest's window and without a project on GitHub. */
  projects: readonly GitHubProject[];
  work: GitHubWork | null;
  loading: boolean;
  /** The app itself couldn't answer. What GitHub refused is in `work`. */
  failed: boolean;
}

const EMPTY: GitHubSnapshot = { projects: [], work: null, loading: false, failed: false };
let snapshot = EMPTY;
const listeners = new Set<() => void>();

function publish(change: Partial<GitHubSnapshot>): void {
  snapshot = { ...snapshot, ...change };
  for (const listener of listeners) listener();
}

const available = () =>
  hasHostMethods("listGitHubProjects", "readGitHubWork") &&
  typeof window.electronAPI?.listGitHubProjects === "function" &&
  typeof window.electronAPI.readGitHubWork === "function";

/** Asks GitHub, unless the last answer is fresh. What was listed stays while it does. */
export async function loadGitHubWork(force = false): Promise<void> {
  if (!available() || snapshot.loading) return;
  publish({ loading: true, failed: false });
  try {
    publish({ work: await window.electronAPI.readGitHubWork({ force }), loading: false });
  } catch {
    publish({ loading: false, failed: true });
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Which projects are on GitHub is read again for each visit; the last answer shows meanwhile.
  if (listeners.size === 1 && available())
    void window.electronAPI
      .listGitHubProjects()
      .then((projects) => Array.isArray(projects) && publish({ projects }))
      .catch(() => undefined);
  return () => listeners.delete(listener);
}

/** Open pull requests and issues of the person's projects, once {@link loadGitHubWork} ran. */
export function useGitHubWork(): GitHubSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot);
}
