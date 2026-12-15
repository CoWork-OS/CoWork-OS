import { z } from "zod";
import type { LiveFrame, LiveSessionConfig } from "./types";

/** Error with a stable code; messages never contain keys, URLs, audio or transcripts. */
export class LiveAdapterError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "LiveAdapterError";
  }
}

export const MAX_AUDIO_CHUNK_BYTES = 512 * 1024;
export const MAX_FRAME_BYTES = 4 * 1024 * 1024;
export const MAX_FRAME_DIMENSION = 16384;
export const MAX_TOOL_OUTPUT_CHARS = 64 * 1024;
export const MAX_TOOL_ARGS_CHARS = 64 * 1024;
export const MAX_TEXT_CHARS = 64 * 1024;
/** Largest context text one addContext() call may add. */
export const MAX_CONTEXT_CHARS = 32 * 1024;
export const MAX_ID_CHARS = 256;

const TOOL_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

const configSchema = z.object({
  model: z.string().trim().min(1).max(200),
  instructions: z.string().max(200_000),
  tools: z
    .array(
      z.object({
        name: z.string().regex(TOOL_NAME),
        description: z.string().max(4096),
        parameters: z.record(z.string(), z.unknown()),
      }),
    )
    .max(64),
  voice: z.string().min(1).max(100).optional(),
  maxContextTokens: z.number().int().min(1024).max(2_000_000),
  maxOutputTokens: z.number().int().min(1).max(200_000),
  holdResponses: z.boolean().optional(),
  outputAudio: z.boolean(),
  inputTranscriptionModel: z.string().min(1).max(200).nullable().optional(),
});

/** Validate a caller-supplied session config; throws LiveAdapterError("invalid_config"). */
export function validateSessionConfig(config: LiveSessionConfig, expectedModel: string): void {
  const parsed = configSchema.safeParse(config);
  if (!parsed.success) throw new LiveAdapterError("invalid_config", "Invalid live session config");
  const names = new Set(config.tools.map((tool) => tool.name));
  if (names.size !== config.tools.length)
    throw new LiveAdapterError("invalid_config", "Tool names must be unique");
  if (config.model !== expectedModel)
    throw new LiveAdapterError("invalid_config", "Session model must match the adapter model");
}

/** PCM16 chunks must be non-empty, sample aligned and bounded. */
export function isValidPcm16(pcm: unknown): pcm is Buffer {
  return (
    Buffer.isBuffer(pcm) &&
    pcm.length > 0 &&
    pcm.length % 2 === 0 &&
    pcm.length <= MAX_AUDIO_CHUNK_BYTES
  );
}

/** Frames must be bounded JPEG images with sane dimensions. */
export function isValidFrame(frame: unknown): frame is LiveFrame {
  if (frame === null || typeof frame !== "object") return false;
  const f = frame as Partial<LiveFrame>;
  return (
    Buffer.isBuffer(f.jpeg) &&
    f.jpeg.length >= 4 &&
    f.jpeg.length <= MAX_FRAME_BYTES &&
    f.jpeg[0] === 0xff &&
    f.jpeg[1] === 0xd8 &&
    f.jpeg[2] === 0xff &&
    Number.isInteger(f.width) &&
    Number.isInteger(f.height) &&
    (f.width as number) > 0 &&
    (f.height as number) > 0 &&
    (f.width as number) <= MAX_FRAME_DIMENSION &&
    (f.height as number) <= MAX_FRAME_DIMENSION &&
    typeof f.capturedAt === "number" &&
    Number.isFinite(f.capturedAt) &&
    (f.reason === "speech" ||
      f.reason === "action" ||
      f.reason === "change" ||
      f.reason === "keyframe")
  );
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Decode strict base64 from a provider; returns undefined for anything else. */
export function decodeBase64(value: string, maxBytes: number): Buffer | undefined {
  if (value.length === 0 || value.length % 4 !== 0 || !BASE64.test(value)) return undefined;
  if ((value.length / 4) * 3 > maxBytes + 2) return undefined;
  const data = Buffer.from(value, "base64");
  return data.length <= maxBytes ? data : undefined;
}

/** Provider error text is untrusted: bound it and redact anything key-like. */
export function sanitizeProviderText(text: unknown, fallback: string): string {
  if (typeof text !== "string" || !text.trim()) return fallback;
  return text
    .replace(/(key|token|secret|authorization)=?[:\s]*[A-Za-z0-9._~+/=-]{8,}/gi, "$1=[redacted]")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .slice(0, 300);
}

/** Serialize a tool result for the provider, bounded in size. */
export function serializeToolResult(result: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(result === undefined ? null : result) ?? "null";
  } catch {
    return JSON.stringify({ error: "Tool result could not be serialized" });
  }
  if (text.length <= MAX_TOOL_OUTPUT_CHARS) return text;
  return JSON.stringify({ truncated: true, text: text.slice(0, MAX_TOOL_OUTPUT_CHARS) });
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Wrap PCM16 mono audio in a WAV container. */
export function pcm16ToWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Milliseconds of PCM16 mono audio in a byte count. */
export function pcm16Ms(bytes: number, sampleRate: number): number {
  return Math.floor((bytes / 2 / sampleRate) * 1000);
}

export function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}
