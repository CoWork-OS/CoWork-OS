import { createContext } from "react";
import type { VisualCheckSummary } from "../../../shared/visual-checks";

export type VisualStep = Pick<VisualCheckSummary, "route" | "gesture" | "expected">;
export type VisualCheckRequest = { taskId: string; step?: VisualStep };

export const VisualReviewContext = createContext<((step?: VisualStep) => void) | undefined>(
  undefined,
);

// Renderer navigation only. An open request carries no URL or permission to capture a screen.
const eventName = "cowork:open-visual-check";
type Request = VisualCheckRequest & { onOpened: () => void };
export function openVisualCheck(
  taskId: string,
  step: VisualStep | undefined,
  onOpened: () => void,
) {
  const detail: Request = {
    taskId,
    onOpened,
    step: step && { route: step.route, gesture: step.gesture, expected: step.expected },
  };
  window.dispatchEvent(new CustomEvent(eventName, { detail }));
}

export function listenForVisualCheck(callback: (request: Request) => void) {
  const receive = (event: Event) => callback((event as CustomEvent<Request>).detail);
  window.addEventListener(eventName, receive);
  return () => window.removeEventListener(eventName, receive);
}
