import type { TaskEvent } from "./types";

export const COMPOSER_PREDICTION_CHANNEL = "composer:predict";
export const COMPOSER_PREDICTION_CANCEL_CHANNEL = "composer:cancelPrediction";
export interface ComposerPredictionRequest {
  requestId: string;
  taskId: string;
  revision: string;
}
export interface ComposerPrediction {
  revision: string;
  text: string;
}

function isPredictionEvent(event: TaskEvent): boolean {
  const type = event.legacyType || event.type;
  return (
    (type === "user_message" || type === "assistant_message" || type === "task_completed") &&
    event.payload?.internal !== true &&
    event.payload?.messageSource !== "agent"
  );
}

export function predictionConversation(events: TaskEvent[]) {
  return events.filter(isPredictionEvent);
}

export function predictionRevision(events: TaskEvent[]): string {
  // The composer checks this on every event update, including streaming chunks.
  for (let i = events.length - 1; i >= 0; i--) {
    if (isPredictionEvent(events[i])) return events[i].id || "";
  }
  return "";
}
