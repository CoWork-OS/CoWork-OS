import { createContext, useContext } from "react";
import type { SecondOpinionStartInput, SecondOpinionView } from "../../shared/second-opinion";
import type { SessionModel } from "./reviewers";

/** What the side panel shows: the question to fill in, or one review. */
export type SecondOpinionPanelState =
  | { kind: "ask"; eventId: string; question: string }
  | { kind: "review"; id: string };

/** Stays the same object while reviews change, so a reply's buttons don't redraw with them. */
export interface SecondOpinionActions {
  taskId: string;
  session: SessionModel;
  /** Opens the question form in the side panel. */
  ask(eventId: string, question?: string): void;
  open(id: string): void;
  close(): void;
  /** Starts a review and shows it. Rejects with a sentence for the person. */
  start(input: Omit<SecondOpinionStartInput, "taskId">): Promise<void>;
  refresh(): void;
}

/** Null where a second opinion is not offered. */
export const SecondOpinionActionsContext = createContext<SecondOpinionActions | null>(null);
export const SecondOpinionReviewsContext = createContext<readonly SecondOpinionView[]>([]);

export const useSecondOpinionActions = () => useContext(SecondOpinionActionsContext);
export const useSecondOpinionReviews = () => useContext(SecondOpinionReviewsContext);
