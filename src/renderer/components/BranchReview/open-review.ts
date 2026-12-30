export type BranchReviewView = "patch" | "opinion" | "repositories" | "release" | "compare";
export interface OpenReview {
  taskId: string;
  workspaceId: string;
  /** Which repository to open, when the session works in several. */
  repository?: string;
  view: BranchReviewView;
  section?: "remote" | "exports" | "note" | "limited";
  reviewId?: string;
}
const show = "cowork:open-branch-review";
export function openBranchReview(request: OpenReview) {
  window.dispatchEvent(new CustomEvent(show, { detail: request }));
}
export function listenForBranchReview(callback: (request: OpenReview) => void) {
  const receive = (event: Event) => callback((event as CustomEvent<OpenReview>).detail);
  window.addEventListener(show, receive);
  return () => window.removeEventListener(show, receive);
}
