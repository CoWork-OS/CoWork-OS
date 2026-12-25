/**
 * Frames a gpu_preview call brought back, for the model to look at in the same step. They wait here
 * under the result's preview_id, not in the result: that is stored with the task's events.
 */
import { randomUUID } from "crypto";
import type { LLMImageContent } from "./llm/types";

export interface GpuPreviewImage {
  name: string;
  image: LLMImageContent;
}

const MAX_WAITING = 8;
const waiting = new Map<string, GpuPreviewImage[]>();

export function keepGpuPreviewImages(images: GpuPreviewImage[]): string {
  const id = randomUUID();
  waiting.set(id, images);
  // A call whose result never reached a model, such as a cancelled one, leaves its frames behind.
  for (const old of waiting.keys()) {
    if (waiting.size <= MAX_WAITING) break;
    waiting.delete(old);
  }
  return id;
}

export function takeGpuPreviewImages(id: unknown): GpuPreviewImage[] {
  if (typeof id !== "string") return [];
  const images = waiting.get(id) ?? [];
  waiting.delete(id);
  return images;
}
