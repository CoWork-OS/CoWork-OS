import type { PullRequestTarget } from "../../../shared/pull-request-review";
import { hasHostMethods } from "../../host/browser-capabilities";
import { ownSessionId } from "../../state/session-windows-store";

const eventName = "cowork:open-pull-request";
let requested: PullRequestTarget | null = null;

/** Only the app's main window reads pull requests. Elsewhere their links lead to the web. */
export const canReviewPullRequests = (): boolean =>
  ownSessionId === null &&
  hasHostMethods("readPullRequest", "readPullRequestFiles") &&
  typeof window.electronAPI?.readPullRequest === "function";

/** Shows a pull request in Work, from anywhere in the app. */
export function openPullRequest(target: PullRequestTarget): void {
  requested = target;
  window.dispatchEvent(new Event(eventName));
}

/** The pull request asked for last, once: Work may open only after the request. */
export function takeRequestedPullRequest(): PullRequestTarget | null {
  const target = requested;
  requested = null;
  return target;
}

export function listenForPullRequest(show: () => void): () => void {
  window.addEventListener(eventName, show);
  return () => window.removeEventListener(eventName, show);
}
