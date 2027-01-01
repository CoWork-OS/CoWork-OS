import type { GpuPreviewShown } from "../../../shared/gpu-machines";
import type { TaskEvent } from "../../../shared/types";
import { bracketPathTargets } from "../../utils/markdown-autolink";
import { getEffectiveTaskEventType } from "../../utils/task-event-compat";
import {
  isSpreadsheetArtifactFile,
  isSpreadsheetMimeType,
} from "../../../shared/spreadsheet-formats";
import {
  isWordDocumentArtifactFile,
  isWordDocumentMimeType,
} from "../../../shared/document-formats";
import {
  isPresentationArtifactFile,
  isPresentationMimeType,
} from "../../../shared/presentation-formats";
import { isWebPageArtifactFile, isWebPageMimeType } from "../../../shared/web-page-formats";
import {
  IMAGE_FILE_EXT_RE,
  VIDEO_FILE_EXT_RE,
  HTML_FILE_EXT_RE,
  MODEL_FILE_EXT_RE,
} from "./main-content-constants";
import {
  estimateOutputStripHeight,
  estimatePictureRowHeight,
  getVisibleOutputStripItems,
} from "./output-strip-logic";

export type GeneratedInlinePreviewKind =
  | "image"
  | "video"
  | "html"
  | "spreadsheet"
  | "presentation"
  | "document"
  | "model";

export type GeneratedVisualKind = "image" | "video";

export interface GeneratedImageCard {
  path: string;
  eventId?: string;
  eventIndex: number;
  /** Generated videos share the stack with images; a missing kind means an image. */
  kind?: GeneratedVisualKind;
  /** The agent looked at this picture; it is no result. */
  seen?: true;
  /** The file it looked at, when `path` is a copy of it. */
  sourcePath?: string;
}

export interface GeneratedImageStack {
  anchorEventIndex: number;
  images: GeneratedImageCard[];
}

const GENERATED_IMAGE_CARD_ESTIMATED_HEIGHT = 300;
const GENERATED_VIDEO_CARD_ESTIMATED_HEIGHT = 420;
const GENERATED_IMAGE_STACK_CHROME_ESTIMATED_HEIGHT = 28;

/**
 * A stack of two or more outputs draws as a strip of labelled thumbnails, capped with a
 * "+N more" tile; a single output keeps the large inline preview.
 */
export function getVisibleGeneratedImageCards(
  images: GeneratedImageCard[],
  expanded: boolean,
): { visibleImages: GeneratedImageCard[]; hiddenCount: number } {
  const { visible, hiddenCount } = getVisibleOutputStripItems(images, expanded);
  return { visibleImages: visible, hiddenCount };
}

export function estimateGeneratedImageStackHeight(
  images: GeneratedImageCard[],
  expanded: boolean,
): number {
  if (images.length === 0) return 0;
  if (images.some((image) => image.seen)) {
    return (
      GENERATED_IMAGE_STACK_CHROME_ESTIMATED_HEIGHT + estimatePictureRowHeight(images, expanded)
    );
  }
  if (images.length === 1) {
    return (
      GENERATED_IMAGE_STACK_CHROME_ESTIMATED_HEIGHT +
      (images[0].kind === "video"
        ? GENERATED_VIDEO_CARD_ESTIMATED_HEIGHT
        : GENERATED_IMAGE_CARD_ESTIMATED_HEIGHT)
    );
  }
  return (
    GENERATED_IMAGE_STACK_CHROME_ESTIMATED_HEIGHT + estimateOutputStripHeight(images, expanded)
  );
}

export function getInlinePreviewKindForGeneratedFile(args: {
  path?: unknown;
  mimeType?: unknown;
  type?: unknown;
}): GeneratedInlinePreviewKind | null {
  const filePath = typeof args.path === "string" ? args.path : "";
  const mimeType = typeof args.mimeType === "string" ? args.mimeType.toLowerCase() : "";
  const fileType = typeof args.type === "string" ? args.type.toLowerCase() : "";

  if (fileType === "image" || mimeType.startsWith("image/") || IMAGE_FILE_EXT_RE.test(filePath)) {
    return "image";
  }

  if (fileType === "video" || mimeType.startsWith("video/") || VIDEO_FILE_EXT_RE.test(filePath)) {
    return "video";
  }

  if (mimeType.startsWith("model/gltf") || MODEL_FILE_EXT_RE.test(filePath)) {
    return "model";
  }

  if (
    fileType === "html" ||
    isWebPageMimeType(mimeType) ||
    isWebPageArtifactFile(filePath) ||
    HTML_FILE_EXT_RE.test(filePath)
  ) {
    return "html";
  }

  if (
    fileType === "spreadsheet" ||
    isSpreadsheetMimeType(mimeType) ||
    isSpreadsheetArtifactFile(filePath)
  ) {
    return "spreadsheet";
  }

  if (
    fileType === "presentation" ||
    isPresentationMimeType(mimeType) ||
    isPresentationArtifactFile(filePath)
  ) {
    return "presentation";
  }

  if (
    fileType === "document" ||
    fileType === "docx" ||
    fileType === "markdown" ||
    isWordDocumentMimeType(mimeType) ||
    isWordDocumentArtifactFile(filePath)
  ) {
    return "document";
  }

  return null;
}

export function getInlinePreviewKindForTaskEvent(
  event: TaskEvent,
): GeneratedInlinePreviewKind | null {
  const effectiveType = getEffectiveTaskEventType(event);
  if (
    effectiveType !== "file_created" &&
    effectiveType !== "file_modified" &&
    effectiveType !== "artifact_created"
  ) {
    return null;
  }

  return getInlinePreviewKindForGeneratedFile({
    path: event.payload?.path || event.payload?.from,
    mimeType: event.payload?.mimeType,
    type: event.payload?.type,
  });
}

/**
 * Path of an image the task generated (built-in generate_image, or image content saved
 * from an MCP tool), for a file_created event. Browser/computer-use screenshots and
 * other non-generated images return null.
 */
export function getGeneratedImagePathForTaskEvent(event: TaskEvent): string | null {
  if (getEffectiveTaskEventType(event) !== "file_created") return null;
  const payload = event.payload;
  if (!payload || typeof payload !== "object") return null;
  const filePath = typeof payload.path === "string" ? payload.path.trim() : "";
  if (!filePath) return null;
  const fileType = typeof payload.type === "string" ? payload.type.toLowerCase() : "";
  const isGenerated =
    fileType === "image" ||
    (payload.source === "mcp" && fileType !== "video" && fileType !== "directory");
  if (!isGenerated) return null;
  const kind = getInlinePreviewKindForGeneratedFile({
    path: filePath,
    mimeType: payload.mimeType,
    type: fileType === "image" ? "image" : undefined,
  });
  return kind === "image" ? filePath : null;
}

/**
 * Image or video a task generated, for a file_created event: generated images as above, plus
 * videos from the built-in video tools or saved from an MCP tool (both log type "video").
 */
export function getGeneratedVisualForTaskEvent(
  event: TaskEvent,
): { path: string; kind: GeneratedVisualKind } | null {
  const imagePath = getGeneratedImagePathForTaskEvent(event);
  if (imagePath) return { path: imagePath, kind: "image" };
  if (getEffectiveTaskEventType(event) !== "file_created") return null;
  const payload = event.payload;
  if (!payload || typeof payload !== "object") return null;
  const filePath = typeof payload.path === "string" ? payload.path.trim() : "";
  if (!filePath) return null;
  const fileType = typeof payload.type === "string" ? payload.type.toLowerCase() : "";
  if (fileType !== "video") return null;
  const kind = getInlinePreviewKindForGeneratedFile({
    path: filePath,
    mimeType: payload.mimeType,
    type: "video",
  });
  return kind === "video" ? { path: filePath, kind: "video" } : null;
}

/** Everything one event adds to the chat's pictures and videos. */
function getShownVisuals(
  event: TaskEvent,
): Pick<GeneratedImageCard, "path" | "kind" | "seen" | "sourcePath">[] {
  const { picturePath, pictureSource } = event.payload ?? {};
  if (typeof picturePath === "string" && picturePath) {
    return [
      {
        path: picturePath,
        kind: "image",
        seen: true,
        ...(typeof pictureSource === "string" ? { sourcePath: pictureSource } : {}),
      },
    ];
  }
  if (getEffectiveTaskEventType(event) === "gpu_preview_shown") {
    const files = (event.payload as Partial<GpuPreviewShown> | undefined)?.files;
    return Array.isArray(files) ? files.filter((file) => typeof file?.path === "string") : [];
  }
  const visual = getGeneratedVisualForTaskEvent(event);
  return visual ? [visual] : [];
}

/** Whether two paths name one file: the same path, or one absolute and one in the workspace. */
function isSameFilePath(a: string, b: string): boolean {
  const [left, right] = [a, b].map((value) =>
    value.trim().replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase(),
  );
  const isAbsolute = (value: string) => /^(?:\/|[a-z]:)/.test(value);
  return (
    left === right ||
    (isAbsolute(left) && left.endsWith(`/${right}`)) ||
    (isAbsolute(right) && right.endsWith(`/${left}`))
  );
}

function getFileBaseNameKey(filePath: string): string {
  let value = filePath.trim().replace(/^<|>$/g, "");
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the raw value when it is not valid percent-encoding.
  }
  const normalized = value.replace(/\\/g, "/").split(/[?#]/)[0] || "";
  return (normalized.split("/").filter(Boolean).pop() || normalized).toLowerCase();
}

// Matches ![alt](path) embeds and [text](path) links (links to images render a thumbnail).
const MARKDOWN_IMAGE_EMBED_RE = /(!?)\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)/g;
// Matches the path of a ::video{path="..."} directive, which plays the video inline.
const VIDEO_DIRECTIVE_PATH_RE = /::video\{[^}\n]*\bpath\s*=\s*"((?:[^"\\\n]|\\.)*)"/g;

/**
 * Basenames of images and videos an assistant answer already shows inline via ![alt](path),
 * a link, or a ::video directive.
 */
export function collectMarkdownEmbeddedImageNames(eventStream: TaskEvent[]): Set<string> {
  const names = new Set<string>();
  for (const event of eventStream) {
    const effectiveType = getEffectiveTaskEventType(event);
    const text =
      effectiveType === "assistant_message" && typeof event.payload?.message === "string"
        ? event.payload.message
        : effectiveType === "task_completed" && typeof event.payload?.resultSummary === "string"
          ? event.payload.resultSummary
          : "";
    if (!text) continue;
    if (text.includes("::video{")) {
      VIDEO_DIRECTIVE_PATH_RE.lastIndex = 0;
      let videoMatch: RegExpExecArray | null;
      while ((videoMatch = VIDEO_DIRECTIVE_PATH_RE.exec(text))) {
        const name = getFileBaseNameKey(videoMatch[1] || "");
        if (name && VIDEO_FILE_EXT_RE.test(name)) names.add(name);
      }
    }
    if (!text.includes("](")) continue;
    // The answer shows pictures whose path has a space too.
    const links = bracketPathTargets(text);
    MARKDOWN_IMAGE_EMBED_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = MARKDOWN_IMAGE_EMBED_RE.exec(links))) {
      const isEmbed = match[1] === "!";
      const target = match[2] || "";
      if (/^(?:https?:|data:)/i.test(target)) continue;
      const name = getFileBaseNameKey(target);
      const shownInline = isEmbed
        ? IMAGE_FILE_EXT_RE.test(name)
        : /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
      if (name && shownInline) names.add(name);
    }
  }
  return names;
}

// Prose or a new turn between two outputs starts a new stack, so a stack never spans text.
const GENERATED_STACK_BREAK_EVENT_TYPES = new Set([
  "assistant_message",
  "user_message",
  "task_completed",
  "follow_up_completed",
]);

export function isReadableAssistantMessage(event: TaskEvent): boolean {
  const payload = event.payload;
  if (!payload || typeof payload !== "object" || payload.internal === true) return false;
  return typeof payload.message === "string" && payload.message.trim().length > 0;
}

/**
 * Generated images and videos surface as always-visible cards anchored where the first of
 * them was created, so they stay visible even when the step group holding the event is
 * folded. Outputs created with no assistant text or new turn between them share one stack,
 * which draws as a thumbnail strip once it holds two or more. Outputs an assistant answer
 * already embeds inline are skipped to avoid showing twice. Pictures the agent looked at join the
 * stacks and never leave the place where they first showed.
 */
export function collectGeneratedImageStacks(
  eventStream: TaskEvent[],
  limit = Infinity,
): GeneratedImageStack[] {
  if (!Array.isArray(eventStream) || eventStream.length === 0 || limit <= 0) return [];
  let entries: { card: GeneratedImageCard; group: number }[] = [];
  const seenPaths = new Set<string>();
  let group = 0;
  eventStream.forEach((event, index) => {
    const eventType = getEffectiveTaskEventType(event);
    if (GENERATED_STACK_BREAK_EVENT_TYPES.has(eventType)) {
      // An assistant turn with nothing to read (internal, or only tool calls) is not prose.
      if (eventType !== "assistant_message" || isReadableAssistantMessage(event)) group += 1;
      return;
    }
    for (const visual of getShownVisuals(event)) {
      if (visual.seen) {
        if (seenPaths.has(visual.path)) continue;
        seenPaths.add(visual.path);
      } else {
        // A regenerated output moves to its latest creation.
        entries = entries.filter(
          ({ card }) => card.seen || !isSameFilePath(card.path, visual.path),
        );
      }
      entries.push({ card: { ...visual, eventId: event.id, eventIndex: index }, group });
    }
  });
  if (entries.length === 0) return [];

  const embedded = collectMarkdownEmbeddedImageNames(eventStream);
  const outputs = entries.filter(
    ({ card }) => card.seen || !embedded.has(getFileBaseNameKey(card.path)),
  );
  const kept = outputs.slice(Math.max(0, outputs.length - limit));

  const byGroup = new Map<number, GeneratedImageCard[]>();
  for (const { card, group: cardGroup } of kept) {
    const existing = byGroup.get(cardGroup) || [];
    existing.push(card);
    byGroup.set(cardGroup, existing);
  }
  return Array.from(byGroup.values())
    .map((stackImages) => ({
      anchorEventIndex: stackImages[0].eventIndex,
      images: stackImages,
    }))
    .sort((a, b) => a.anchorEventIndex - b.anchorEventIndex);
}

/**
 * The pictures of a finished turn's folded work, as one stack. A file that the turn's answer
 * shows, in its text or below it, is left out in its latest version only: earlier ones differ.
 */
export function collectFoldedTurnPictures(
  work: readonly GeneratedImageCard[],
  answer: { embeddedNames: ReadonlySet<string>; images: readonly GeneratedImageCard[] },
): GeneratedImageCard[] {
  const fileOf = (card: GeneratedImageCard) => card.sourcePath ?? card.path;
  return work.filter((card, index) => {
    const inAnswer =
      answer.embeddedNames.has(getFileBaseNameKey(fileOf(card))) ||
      answer.images.some((image) => isSameFilePath(fileOf(image), fileOf(card)));
    return (
      !inAnswer ||
      work.slice(index + 1).some((later) => isSameFilePath(fileOf(later), fileOf(card)))
    );
  });
}

/**
 * The event a stack is drawn after. The compact view leaves some events out, such as tool results,
 * so a stack made by one of those goes after the last event before it that is there.
 */
export function findShownAnchorEventId(
  eventStream: readonly TaskEvent[],
  anchorEventIndex: number,
  isShown: (eventId: string) => boolean,
): string | undefined {
  const own = eventStream[anchorEventIndex]?.id;
  for (let index = anchorEventIndex; index >= 0; index -= 1) {
    const id = eventStream[index]?.id;
    if (id && isShown(id)) return id;
  }
  // Nothing before it is shown, such as when older messages are not loaded.
  for (let index = anchorEventIndex + 1; index < eventStream.length; index += 1) {
    const id = eventStream[index]?.id;
    if (id && isShown(id)) return id;
  }
  return own;
}
