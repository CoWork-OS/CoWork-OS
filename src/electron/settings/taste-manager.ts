/**
 * The user's taste profile: stored encrypted in the "taste" settings row, image references
 * copied into `<userData>/taste-refs/`. The renderer never names a file on disk: images are
 * added from a dialog the main process shows, and stored names are generated here.
 */
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  TASTE_INTEREST_IDS,
  TASTE_MAX_IMAGE_BYTES,
  TASTE_MAX_LABEL_LENGTH,
  TASTE_MAX_NOTE_LENGTH,
  TASTE_MAX_REFERENCES,
  TASTE_MAX_SUMMARY_LENGTH,
  TASTE_MAX_URL_LENGTH,
  TASTE_VIBE_IDS,
  createEmptyTasteProfile,
  tasteSignature,
  type TasteInterestId,
  type TasteProfile,
  type TasteProfileUpdate,
  type TasteProfileView,
  type TasteReference,
  type TasteVibeId,
} from "../../shared/taste";
import { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { getUserDataDir } from "../utils/user-data-dir";
import { buildTastePrompt } from "./taste-prompt";

export const TASTE_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif"] as const;
const STORED_IMAGE_NAME = /^[0-9a-f-]{36}\.(png|jpg|jpeg|webp|gif)$/;

export interface TasteStore {
  load(): Partial<TasteProfile> | undefined;
  save(profile: TasteProfile): void;
}

export interface TasteImageTools {
  /** A small data URL preview, or null when the file can't be decoded. */
  thumbnail(filePath: string): string | null;
}

export interface TasteManagerDeps {
  store: TasteStore;
  refsDir: () => string;
  images: TasteImageTools;
  now?: () => number;
  createId?: () => string;
}

export interface AddImagesResult {
  view: TasteProfileView;
  added: number;
  /** File names that were not added, with the reason. */
  skipped: Array<{ name: string; reason: string }>;
}

function clip(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function uniqueKnown<T extends string>(values: unknown, known: readonly T[]): T[] {
  if (!Array.isArray(values)) return [];
  const out: T[] = [];
  for (const value of values) {
    if (known.includes(value as T) && !out.includes(value as T)) out.push(value as T);
  }
  return out;
}

/** Repair whatever is stored into a well-formed profile. */
export function normalizeStoredTasteProfile(
  stored: Partial<TasteProfile> | undefined,
  now: number,
): TasteProfile {
  if (!stored || typeof stored !== "object") return createEmptyTasteProfile(now);
  const references: TasteReference[] = [];
  for (const raw of Array.isArray(stored.references) ? stored.references : []) {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string") continue;
    const note = clip(raw.note, TASTE_MAX_NOTE_LENGTH);
    const addedAt = typeof raw.addedAt === "number" ? raw.addedAt : now;
    if (raw.kind === "image") {
      if (typeof raw.fileName !== "string" || !STORED_IMAGE_NAME.test(raw.fileName)) continue;
      references.push({
        id: raw.id,
        kind: "image",
        label: clip(raw.label, TASTE_MAX_LABEL_LENGTH) ?? "Image",
        fileName: raw.fileName,
        ...(note ? { note } : {}),
        addedAt,
      });
    } else if (raw.kind === "url") {
      const url = clip(raw.url, TASTE_MAX_URL_LENGTH);
      if (!url || !isHttpUrl(url)) continue;
      references.push({
        id: raw.id,
        kind: "url",
        label: clip(raw.label, TASTE_MAX_LABEL_LENGTH) ?? url,
        url,
        ...(note ? { note } : {}),
        addedAt,
      });
    }
    if (references.length >= TASTE_MAX_REFERENCES) break;
  }
  const summary = clip(stored.summary, TASTE_MAX_SUMMARY_LENGTH);
  return {
    version: 1,
    enabled: stored.enabled !== false,
    interests: uniqueKnown<TasteInterestId>(stored.interests, TASTE_INTEREST_IDS),
    vibes: uniqueKnown<TasteVibeId>(stored.vibes, TASTE_VIBE_IDS),
    references,
    ...(summary ? { summary } : {}),
    ...(summary && typeof stored.summaryUpdatedAt === "number"
      ? { summaryUpdatedAt: stored.summaryUpdatedAt }
      : {}),
    ...(summary && typeof stored.summarySignature === "string"
      ? { summarySignature: stored.summarySignature }
      : {}),
    updatedAt: typeof stored.updatedAt === "number" ? stored.updatedAt : now,
  };
}

export class TasteManager {
  private cached: TasteProfile | null = null;
  private readonly now: () => number;
  private readonly createId: () => string;

  constructor(private readonly deps: TasteManagerDeps) {
    this.now = deps.now ?? Date.now;
    this.createId = deps.createId ?? randomUUID;
  }

  load(): TasteProfile {
    if (!this.cached) {
      this.cached = normalizeStoredTasteProfile(this.deps.store.load(), this.now());
    }
    return this.cached;
  }

  clearCache(): void {
    this.cached = null;
  }

  imagePath(ref: Pick<TasteReference, "fileName">): string | null {
    if (!ref.fileName || !STORED_IMAGE_NAME.test(ref.fileName)) return null;
    return path.join(this.deps.refsDir(), ref.fileName);
  }

  getView(): TasteProfileView {
    const profile = this.load();
    const thumbnails: Record<string, string> = {};
    for (const ref of profile.references) {
      if (ref.kind !== "image") continue;
      const filePath = this.imagePath(ref);
      if (!filePath) continue;
      const thumb = this.deps.images.thumbnail(filePath);
      if (thumb) thumbnails[ref.id] = thumb;
    }
    return { profile, thumbnails };
  }

  getPrompt(mode: "compact" | "full"): string {
    try {
      return buildTastePrompt(this.load(), mode);
    } catch {
      // A broken taste row must never stop a task from starting.
      return "";
    }
  }

  private persist(next: TasteProfile): TasteProfile {
    this.deps.store.save(next);
    this.cached = next;
    return next;
  }

  /**
   * Apply a validated update from the renderer. Image references are kept only when they
   * already exist (matched by id); dropping one deletes its stored copy.
   */
  update(update: TasteProfileUpdate): TasteProfileView {
    const current = this.load();
    const next: TasteProfile = { ...current, updatedAt: this.now() };
    if (update.enabled !== undefined) next.enabled = update.enabled;
    if (update.interests) next.interests = uniqueKnown(update.interests, TASTE_INTEREST_IDS);
    if (update.vibes) next.vibes = uniqueKnown(update.vibes, TASTE_VIBE_IDS);

    if (update.references) {
      const byId = new Map(current.references.map((ref) => [ref.id, ref]));
      const references: TasteReference[] = [];
      for (const incoming of update.references) {
        if (references.length >= TASTE_MAX_REFERENCES) break;
        const note = clip(incoming.note, TASTE_MAX_NOTE_LENGTH);
        const existing = incoming.id ? byId.get(incoming.id) : undefined;
        if (incoming.kind === "image") {
          if (!existing || existing.kind !== "image") continue;
          const { note: _oldNote, ...rest } = existing;
          references.push({ ...rest, ...(note ? { note } : {}) });
          continue;
        }
        const url = clip(incoming.url, TASTE_MAX_URL_LENGTH);
        if (!url || !isHttpUrl(url)) continue;
        references.push({
          id: existing?.kind === "url" ? existing.id : this.createId(),
          kind: "url",
          label: clip(incoming.label, TASTE_MAX_LABEL_LENGTH) ?? url,
          url,
          ...(note ? { note } : {}),
          addedAt: existing?.addedAt ?? this.now(),
        });
      }
      const kept = new Set(references.map((ref) => ref.id));
      for (const ref of current.references) {
        if (ref.kind === "image" && !kept.has(ref.id)) this.deleteImage(ref);
      }
      next.references = references;
    }

    if (update.summary !== undefined) {
      const summary = clip(update.summary, TASTE_MAX_SUMMARY_LENGTH);
      if (summary) {
        next.summary = summary;
        next.summaryUpdatedAt = this.now();
        // The user wrote or edited it: treat it as current for what is saved now.
        next.summarySignature = tasteSignature(next);
      } else {
        delete next.summary;
        delete next.summaryUpdatedAt;
        delete next.summarySignature;
      }
    }

    this.persist(next);
    return this.getView();
  }

  /** Store a summary the model wrote for the profile as it was (`signature`). */
  setGeneratedSummary(summary: string, signature: string): TasteProfile {
    const clipped = clip(summary, TASTE_MAX_SUMMARY_LENGTH);
    if (!clipped) return this.load();
    return this.persist({
      ...this.load(),
      summary: clipped,
      summaryUpdatedAt: this.now(),
      summarySignature: signature,
      updatedAt: this.now(),
    });
  }

  /**
   * Copy images the user picked in the main-process dialog into the taste folder. Only
   * call with paths from that dialog.
   */
  addImageFiles(filePaths: string[]): AddImagesResult {
    const current = this.load();
    const skipped: AddImagesResult["skipped"] = [];
    const added: TasteReference[] = [];
    const dir = this.deps.refsDir();
    let room = TASTE_MAX_REFERENCES - current.references.length;

    for (const filePath of filePaths) {
      const name = path.basename(filePath);
      if (room <= 0) {
        skipped.push({ name, reason: `You can save up to ${TASTE_MAX_REFERENCES} references.` });
        continue;
      }
      const ext = path.extname(filePath).toLowerCase();
      if (!(TASTE_IMAGE_EXTENSIONS as readonly string[]).includes(ext)) {
        skipped.push({ name, reason: "Not a PNG, JPEG, WebP or GIF image." });
        continue;
      }
      let stat: fs.Stats;
      try {
        stat = fs.statSync(filePath);
      } catch {
        skipped.push({ name, reason: "The file could not be read." });
        continue;
      }
      if (!stat.isFile()) {
        skipped.push({ name, reason: "Not a file." });
        continue;
      }
      if (stat.size > TASTE_MAX_IMAGE_BYTES) {
        skipped.push({ name, reason: "Larger than 10 MB." });
        continue;
      }
      const id = this.createId();
      const fileName = `${id}${ext}`;
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.copyFileSync(filePath, path.join(dir, fileName));
      } catch {
        skipped.push({ name, reason: "The file could not be copied." });
        continue;
      }
      added.push({
        id,
        kind: "image",
        label: clip(name, TASTE_MAX_LABEL_LENGTH) ?? "Image",
        fileName,
        addedAt: this.now(),
      });
      room -= 1;
    }

    if (added.length > 0) {
      this.persist({
        ...current,
        references: [...current.references, ...added],
        updatedAt: this.now(),
      });
    }
    return { view: this.getView(), added: added.length, skipped };
  }

  private deleteImage(ref: TasteReference): void {
    const filePath = this.imagePath(ref);
    if (!filePath) return;
    try {
      fs.rmSync(filePath, { force: true });
    } catch {
      // A leftover copy is harmless; the profile no longer points at it.
    }
  }
}

let defaultManager: TasteManager | null = null;

/** The app's taste manager, backed by encrypted settings and Electron's image decoder. */
export function getTasteManager(): TasteManager {
  if (defaultManager) return defaultManager;
  defaultManager = new TasteManager({
    store: {
      load: () =>
        SecureSettingsRepository.isInitialized()
          ? SecureSettingsRepository.getInstance().load<Partial<TasteProfile>>("taste")
          : undefined,
      save: (profile) => {
        if (!SecureSettingsRepository.isInitialized()) {
          throw new Error("Settings storage is not ready yet.");
        }
        if (!SecureSettingsRepository.getInstance().save("taste", profile)) {
          throw new Error("The taste profile could not be saved.");
        }
      },
    },
    refsDir: () => path.join(getUserDataDir(), "taste-refs"),
    images: {
      thumbnail: (filePath) => {
        try {
          // Electron's decoder; absent in headless entrypoints, where previews are skipped.
          // oxlint-disable-next-line typescript/no-require-imports
          const { nativeImage } = require("electron") as typeof import("electron");
          const image = nativeImage.createFromPath(filePath);
          if (image.isEmpty()) return null;
          const { width, height } = image.getSize();
          const scale = Math.min(1, 320 / Math.max(width, height));
          const small =
            scale < 1
              ? image.resize({
                  width: Math.max(1, Math.round(width * scale)),
                  height: Math.max(1, Math.round(height * scale)),
                  quality: "good",
                })
              : image;
          return `data:image/jpeg;base64,${small.toJPEG(80).toString("base64")}`;
        } catch {
          return null;
        }
      },
    },
  });
  return defaultManager;
}

/** Compact taste block for task prompts; empty when unset, off, or storage isn't ready. */
export function getTastePromptSafe(mode: "compact" | "full"): string {
  try {
    return getTasteManager().getPrompt(mode);
  } catch {
    return "";
  }
}
