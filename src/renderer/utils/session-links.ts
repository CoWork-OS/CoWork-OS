/**
 * Links to sessions inside the app: cowork://tasks/<id>, the same form as a session's "Copy
 * link". An @-mentioned session is written this way, so the agent can read it (session_read)
 * and a click opens it here.
 */
const SESSION_HREF_RE =
  /^cowork:\/\/tasks\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export const OPEN_SESSION_EVENT = "cowork:open-session";

export interface OpenSessionRequest {
  taskId: string;
}

/** The session a link opens, or null when it isn't a session link. */
export function parseSessionHref(href: string | null | undefined): string | null {
  const match = SESSION_HREF_RE.exec(String(href || "").trim());
  return match ? match[1].toLowerCase() : null;
}

export function requestOpenSession(taskId: string): void {
  window.dispatchEvent(
    new CustomEvent<OpenSessionRequest>(OPEN_SESSION_EVENT, { detail: { taskId } }),
  );
}
