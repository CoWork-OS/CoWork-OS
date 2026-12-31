/**
 * Actions on the session on screen (rename, pin, fork, copy…), published by the session view
 * so the command menu can offer them. Only actions that are available right now are listed.
 */

export interface SessionCommand {
  id: string;
  title: string;
  keywords?: string[];
  shortcut?: string;
  run: () => void;
}

/** Also run by its keyboard shortcut. */
export const OPEN_IN_EDITOR_COMMAND = "session-open-in-editor";

let current: readonly SessionCommand[] = [];
const listeners = new Set<() => void>();

/** Replaces the published actions; an empty list when no session is open. */
export function publishSessionCommands(commands: readonly SessionCommand[]): void {
  if (commands === current) return;
  current = commands;
  for (const listener of listeners) listener();
}

export function getSessionCommands(): readonly SessionCommand[] {
  return current;
}

export function subscribeSessionCommands(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Runs the published action with this id; false when it is no longer offered. */
export function runSessionCommand(id: string): boolean {
  const command = current.find((entry) => entry.id === id);
  if (!command) return false;
  command.run();
  return true;
}
