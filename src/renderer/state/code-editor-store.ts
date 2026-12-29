import { useSyncExternalStore } from "react";
import type { CodeEditorState, CodeEditorTarget } from "../../shared/code-editors";
import { isBrowserHost } from "../host/browser-capabilities";

/** The app shows `detail` as a notice: the reason an editor didn't open. */
export const CODE_EDITOR_PROBLEM_EVENT = "cowork:code-editor-problem";
const REFRESH_MS = 30_000;

const NONE: CodeEditorState = { editors: [], chosen: null, current: null };
let snapshot = NONE;
let readAt = -Infinity;
const listeners = new Set<() => void>();

function show(state: CodeEditorState): void {
  if (JSON.stringify(state) === JSON.stringify(snapshot)) return;
  snapshot = state;
  for (const listener of listeners) listener();
}

/** Editors come and go rarely: a surface that names one asks again when it appears. */
function refresh(): void {
  const api = window.electronAPI;
  // The app in a browser would start the editor on another computer.
  if (isBrowserHost() || typeof api?.getCodeEditors !== "function") return;
  if (Date.now() - readAt < REFRESH_MS) return;
  readAt = Date.now();
  // A guest's window may not start programs here, and is refused.
  void Promise.resolve(api.getCodeEditors())
    .then((state) => Array.isArray(state?.editors) && show(state))
    .catch(() => undefined);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  refresh();
  return () => listeners.delete(listener);
}

/** The installed code editors and the one "Open in …" uses. */
export function useCodeEditors(): CodeEditorState {
  const read = () => snapshot;
  return useSyncExternalStore(subscribe, read, read);
}

function reason(error: unknown): string {
  const text = error instanceof Error ? error.message : "";
  // Electron puts the channel in front of the main process's own words.
  return (
    text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "") ||
    "Couldn't open the editor."
  );
}

function problem(error: unknown): void {
  window.dispatchEvent(new CustomEvent(CODE_EDITOR_PROBLEM_EVENT, { detail: reason(error) }));
}

export async function chooseCodeEditor(id: string | null): Promise<void> {
  try {
    show(await window.electronAPI.chooseCodeEditor(id));
  } catch (error) {
    problem(error);
  }
}

export async function openInCodeEditor(target: CodeEditorTarget): Promise<void> {
  try {
    await window.electronAPI.openInCodeEditor(target);
  } catch (error) {
    problem(error);
  }
}
