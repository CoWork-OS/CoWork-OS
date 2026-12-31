const OPEN = "cowork-open-session-window";

/** Asks the app to give a session its own window; it saves and leaves the session first. */
export const requestSessionWindow = (taskId: string): void => {
  window.dispatchEvent(new CustomEvent<string>(OPEN, { detail: taskId }));
};

export function listenForSessionWindow(listener: (taskId: string) => void): () => void {
  const heard = (event: Event) => listener((event as CustomEvent<string>).detail);
  window.addEventListener(OPEN, heard);
  return () => window.removeEventListener(OPEN, heard);
}
