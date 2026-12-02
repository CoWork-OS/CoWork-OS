/**
 * Versions of a generated image: `poster.png`, then `poster-v2.png`, `poster-v3.png`... An
 * edit asked for from pinned comments is saved as the next version, so the earlier ones stay.
 */
import type { AnnotationCreateInput } from "./types";

export const IMAGE_VERSION_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif"] as const;
export const MAX_IMAGE_VERSIONS = 12;
export const MAX_IMAGE_PINS = 12;
export const MAX_IMAGE_PIN_TEXT = 500;

export interface ImageVersion {
  /** Absolute path of the file. */
  path: string;
  name: string;
  /** 1 for the original, then 2, 3... */
  version: number;
}

export interface ImagePin {
  id: string;
  /** Where the pin is, as fractions (0-1) of the image's width and height. */
  x: number;
  y: number;
  text: string;
}

/** The family name of an image and its version: `poster-v3.png` → poster, 3. */
export function imageVersionOf(fileName: string): { stem: string; version: number } | null {
  const match = /^(.+?)(?:-v(\d{1,3}))?\.([A-Za-z0-9]+)$/.exec(fileName);
  if (!match) return null;
  const extension = match[3].toLowerCase();
  if (!(IMAGE_VERSION_EXTENSIONS as readonly string[]).includes(extension)) return null;
  const version = match[2] ? Number(match[2]) : 1;
  if (!Number.isInteger(version) || version < 1) return null;
  return { stem: match[1], version };
}

/** The name (without extension) the next version is saved under. */
export function nextImageVersionName(
  stem: string,
  versions: readonly { version: number }[],
): string {
  const highest = versions.reduce((max, entry) => Math.max(max, entry.version), 1);
  return `${stem}-v${highest + 1}`;
}

/** A path or name as it goes inside backticks in a request: no backticks or control characters. */
function quotable(value: string): string {
  return value
    .replace(/\p{Cc}|\p{Cf}/gu, " ")
    .replace(/`/g, "'")
    .slice(0, 300);
}

function percent(value: number): number {
  return Math.round(Math.min(1, Math.max(0, value)) * 100);
}

/** The pins that have something to say, cleaned and capped. */
export function usableImagePins(pins: readonly ImagePin[]): ImagePin[] {
  return pins
    .map((pin) => ({
      ...pin,
      text: pin.text
        .replace(/\p{Cc}|\p{Cf}/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_IMAGE_PIN_TEXT),
    }))
    .filter((pin) => pin.text.length > 0)
    .slice(0, MAX_IMAGE_PINS);
}

/**
 * The follow-up asking for every pinned change as one edit: where each pin is and what it
 * asks, the image to start from, and the name to save the new version under.
 */
export function buildImageEditRequest(input: {
  imagePath: string;
  pins: readonly ImagePin[];
  nextName: string;
}): string {
  const pins = usableImagePins(input.pins);
  const imagePath = quotable(input.imagePath);
  const nextName = quotable(input.nextName);
  const lines = pins.map(
    (pin, index) =>
      `${index + 1}. At pin ${index + 1} (${percent(pin.x)}% from the left, ${percent(pin.y)}% from the top): ${pin.text}`,
  );
  return [
    `Edit the image \`${imagePath}\` with these changes, made together as one edit and keeping everything else the same:`,
    "",
    ...lines,
    "",
    `Use generate_image with \`${imagePath}\` as the reference image, and save the result with the filename \`${nextName}\` so the earlier version stays as it is.`,
  ].join("\n");
}

/** One annotation per pin, so each pinned change is tracked on the image. */
export function buildImagePinAnnotations(input: {
  taskId: string;
  workspaceId?: string;
  filePath: string;
  pins: readonly ImagePin[];
}): AnnotationCreateInput[] {
  return usableImagePins(input.pins).map((pin) => ({
    taskId: input.taskId,
    ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    surfaceType: "artifact",
    surfaceId: input.filePath,
    body: pin.text,
    intent: "change",
    targetRef: {
      surfaceType: "artifact",
      filePath: input.filePath,
      fileType: "image",
      rect: {
        x: Math.round(Math.min(1, Math.max(0, pin.x)) * 1000) / 1000,
        y: Math.round(Math.min(1, Math.max(0, pin.y)) * 1000) / 1000,
        width: 0,
        height: 0,
      },
    },
  }));
}
