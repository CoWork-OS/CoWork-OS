/**
 * Writes the taste summary: one model call that looks at the saved image references (when
 * the model takes images) and the user's picks and notes, and describes the taste in a few
 * sentences. The summary is what every later task sees, so the images are read here once.
 */
import {
  TASTE_INTERESTS,
  TASTE_MAX_SUMMARY_LENGTH,
  TASTE_VIBES,
  tasteOptionLabel,
  tasteSignature,
  type TasteDescribeResult,
  type TasteProfile,
} from "../../shared/taste";
import type { LLMContent, LLMImageMimeType, LLMProvider, LLMResponse } from "../agent/llm/types";
import { splitReasoningFromText } from "../agent/llm/reasoning-text";

export const TASTE_DESCRIBE_TIMEOUT_MS = 60_000;
/** At most this many images go to the model; more adds cost without changing the summary. */
export const TASTE_DESCRIBE_MAX_IMAGES = 8;

const SYSTEM_PROMPT = [
  "You describe a person's visual taste so a design agent can match it later.",
  "You get the kinds of work they make, looks they picked, and references they saved, sometimes with notes on what they like.",
  'Write 3-5 plain sentences, under 120 words, in the terse style of a design brief ("Prefers…", "Uses…").',
  "Cover layout and density, typography, color, imagery and mood, and anything they clearly avoid.",
  'Be concrete ("generous whitespace, one accent color, large serif headlines"), not vague ("clean and modern").',
  "Describe qualities only; never name the brands, products or sites shown.",
  "Reply with the description only: no heading, list or preamble.",
].join(" ");

export interface TasteImageInput {
  label: string;
  data: string;
  mimeType: LLMImageMimeType;
}

export function buildTasteDescribeContent(
  profile: TasteProfile,
  images: TasteImageInput[],
): LLMContent[] {
  const lines: string[] = [];
  if (profile.interests.length > 0) {
    lines.push(
      `Makes: ${profile.interests.map((id) => tasteOptionLabel(TASTE_INTERESTS, id)).join(", ")}`,
    );
  }
  if (profile.vibes.length > 0) {
    lines.push(
      `Picked looks: ${profile.vibes.map((id) => tasteOptionLabel(TASTE_VIBES, id)).join(", ")}`,
    );
  }
  const refLines = profile.references.map((ref, index) => {
    const what = ref.kind === "url" ? `Website ${ref.url}` : `Image "${ref.label}"`;
    return `${index + 1}. ${what}${ref.note ? ` — likes: ${ref.note}` : ""}`;
  });
  if (refLines.length > 0) lines.push("Saved references:", ...refLines);
  if (images.length > 0) {
    lines.push(`The ${images.length} saved image(s) follow, in order.`);
  } else if (profile.references.some((ref) => ref.kind === "image")) {
    lines.push("(The images themselves can't be shown to you; go by the labels and notes.)");
  }

  const content: LLMContent[] = [{ type: "text", text: lines.join("\n") }];
  for (const image of images) {
    content.push({ type: "text", text: `Image "${image.label}":` });
    content.push({ type: "image", data: image.data, mimeType: image.mimeType });
  }
  return content;
}

export function sanitizeTasteSummary(raw: string): string {
  const { text } = splitReasoningFromText(raw);
  const flat = (text || raw)
    .replace(/^#+\s.*$/gm, "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return flat.length > TASTE_MAX_SUMMARY_LENGTH ? flat.slice(0, TASTE_MAX_SUMMARY_LENGTH) : flat;
}

function textOf(response: LLMResponse): string {
  if (!Array.isArray(response.content)) return "";
  return response.content
    .filter((item): item is Extract<LLMContent, { type: "text" }> => item.type === "text")
    .map((item) => item.text)
    .join("\n");
}

export interface DescribeTasteDeps {
  provider: Pick<LLMProvider, "createMessage">;
  model: string;
  supportsImages: boolean;
  loadImages: (profile: TasteProfile, max: number) => TasteImageInput[];
  timeoutMs?: number;
}

/** Ask the model for a summary. Returns the text and the signature it was written for. */
export async function describeTaste(
  profile: TasteProfile,
  deps: DescribeTasteDeps,
): Promise<{ summary: string; signature: string } | null> {
  if (profile.references.length === 0 && profile.vibes.length === 0) return null;
  const signature = tasteSignature(profile);
  const images = deps.supportsImages ? deps.loadImages(profile, TASTE_DESCRIBE_MAX_IMAGES) : [];
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = await Promise.race([
      deps.provider.createMessage({
        model: deps.model,
        maxTokens: 400,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildTasteDescribeContent(profile, images) }],
        signal: controller.signal,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("Describing your taste took too long."));
        }, deps.timeoutMs ?? TASTE_DESCRIBE_TIMEOUT_MS);
      }),
    ]);
    const summary = sanitizeTasteSummary(textOf(response));
    return summary ? { summary, signature } : null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Run with the user's configured model and store the result on the profile. */
export async function describeAndStoreTaste(): Promise<TasteDescribeResult> {
  const { getTasteManager } = await import("./taste-manager");
  const { LLMProviderFactory } = await import("../agent/llm/provider-factory");
  const { getProviderImageCaps } = await import("../agent/llm/image-utils");
  const manager = getTasteManager();
  const profile = manager.load();
  if (profile.references.length === 0 && profile.vibes.length === 0) {
    return { success: false, error: "Pick a look or save a reference first." };
  }
  try {
    const selection = LLMProviderFactory.resolveTaskModelSelection(undefined, {
      allowProviderOverride: true,
      allowModelOverride: true,
    });
    const provider = LLMProviderFactory.createProvider({
      type: selection.providerType,
      model: selection.modelId,
    });
    const caps = getProviderImageCaps(selection.providerType, selection.modelId);
    const result = await describeTaste(profile, {
      provider,
      model: selection.modelId,
      supportsImages: caps.supportsImages,
      loadImages: (current, max) => loadImagesForModel(manager, current, max, caps),
    });
    if (!result) return { success: false, error: "The model didn't return a description." };
    manager.setGeneratedSummary(result.summary, result.signature);
    return { success: true, summary: result.summary };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error && error.message ? error.message : "Describing failed.",
    };
  }
}

function loadImagesForModel(
  manager: import("./taste-manager").TasteManager,
  profile: TasteProfile,
  max: number,
  caps: { maxImageBytes: number; supportedMimeTypes: LLMImageMimeType[] },
): TasteImageInput[] {
  if (!caps.supportedMimeTypes.includes("image/jpeg")) return [];
  let nativeImage: typeof import("electron").nativeImage;
  try {
    // oxlint-disable-next-line typescript/no-require-imports
    nativeImage = (require("electron") as typeof import("electron")).nativeImage;
  } catch {
    return [];
  }
  const out: TasteImageInput[] = [];
  for (const ref of profile.references) {
    if (out.length >= max) break;
    if (ref.kind !== "image") continue;
    const filePath = manager.imagePath(ref);
    if (!filePath) continue;
    const image = nativeImage.createFromPath(filePath);
    if (image.isEmpty()) continue;
    const { width, height } = image.getSize();
    const scale = Math.min(1, 1024 / Math.max(width, height));
    const sized =
      scale < 1
        ? image.resize({
            width: Math.max(1, Math.round(width * scale)),
            height: Math.max(1, Math.round(height * scale)),
            quality: "better",
          })
        : image;
    const jpeg = sized.toJPEG(80);
    if (jpeg.length > caps.maxImageBytes) continue;
    out.push({ label: ref.label, data: jpeg.toString("base64"), mimeType: "image/jpeg" });
  }
  return out;
}
