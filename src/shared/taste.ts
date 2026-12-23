/**
 * The user's taste: the kinds of visual work they make, the looks they like, and a few saved
 * references. Design work (interfaces, sites, slides, images, video) follows it so the first
 * result already looks like something the user would pick.
 */

export const TASTE_MIN_REFERENCES = 3;
export const TASTE_MAX_REFERENCES = 12;
export const TASTE_MAX_NOTE_LENGTH = 300;
export const TASTE_MAX_LABEL_LENGTH = 120;
export const TASTE_MAX_URL_LENGTH = 2_000;
export const TASTE_MAX_SUMMARY_LENGTH = 1_500;
/** Largest image a reference may be (bytes). */
export const TASTE_MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export interface TasteOption<T extends string = string> {
  id: T;
  label: string;
}

export const TASTE_INTERESTS = [
  { id: "interfaces", label: "Apps & interfaces" },
  { id: "websites", label: "Websites" },
  { id: "slides", label: "Slides & decks" },
  { id: "documents", label: "Documents & reports" },
  { id: "brand", label: "Brand & logos" },
  { id: "images", label: "Images & illustration" },
  { id: "motion", label: "Motion & video" },
  { id: "data", label: "Charts & data" },
] as const satisfies readonly TasteOption[];

export const TASTE_VIBES = [
  { id: "minimal", label: "Minimal" },
  { id: "editorial", label: "Editorial" },
  { id: "bold", label: "Bold" },
  { id: "playful", label: "Playful" },
  { id: "technical", label: "Technical" },
  { id: "warm", label: "Warm" },
  { id: "dark", label: "Dark" },
  { id: "retro", label: "Retro" },
] as const satisfies readonly TasteOption[];

export type TasteInterestId = (typeof TASTE_INTERESTS)[number]["id"];
export type TasteVibeId = (typeof TASTE_VIBES)[number]["id"];

export const TASTE_INTEREST_IDS: readonly TasteInterestId[] = TASTE_INTERESTS.map((o) => o.id);
export const TASTE_VIBE_IDS: readonly TasteVibeId[] = TASTE_VIBES.map((o) => o.id);

export type TasteReferenceKind = "image" | "url";

export interface TasteReference {
  id: string;
  kind: TasteReferenceKind;
  /** Short name shown in lists: the file name or the page title. */
  label: string;
  /** For `url` references: the http(s) address. */
  url?: string;
  /**
   * For `image` references: the stored copy's file name inside the app's taste folder. Set by
   * the main process only; the renderer never chooses it.
   */
  fileName?: string;
  /** What the user likes about it, in their words. */
  note?: string;
  addedAt: number;
}

export interface TasteProfile {
  version: 1;
  /** Off: nothing is added to prompts, but the profile is kept. */
  enabled: boolean;
  interests: TasteInterestId[];
  vibes: TasteVibeId[];
  references: TasteReference[];
  /** A few sentences describing the taste, written by the model from the references. */
  summary?: string;
  summaryUpdatedAt?: number;
  /** References' signature when the summary was written; differs once references change. */
  summarySignature?: string;
  updatedAt: number;
}

/** What the renderer gets: the profile plus small previews of image references. */
export interface TasteProfileView {
  profile: TasteProfile;
  /** Reference id → data URL thumbnail, for image references that could be read. */
  thumbnails: Record<string, string>;
}

/** What the renderer may save. Image references are kept only if they already exist. */
export interface TasteProfileUpdate {
  enabled?: boolean;
  interests?: TasteInterestId[];
  vibes?: TasteVibeId[];
  references?: Array<{
    id?: string;
    kind: TasteReferenceKind;
    label?: string;
    url?: string;
    note?: string;
  }>;
  summary?: string;
}

export interface TasteDescribeResult {
  success: boolean;
  summary?: string;
  error?: string;
}

export function createEmptyTasteProfile(now = Date.now()): TasteProfile {
  return {
    version: 1,
    enabled: true,
    interests: [],
    vibes: [],
    references: [],
    updatedAt: now,
  };
}

/** Changes when references or picks change, so a stale summary can be noticed. */
export function tasteSignature(
  profile: Pick<TasteProfile, "interests" | "vibes" | "references">,
): string {
  const refs = profile.references
    .map((ref) => `${ref.kind}:${ref.fileName ?? ref.url ?? ""}:${ref.note ?? ""}`)
    .join("|");
  return `${[...profile.interests].sort().join(",")}#${[...profile.vibes].sort().join(",")}#${refs}`;
}

export function isTasteSummaryStale(profile: TasteProfile): boolean {
  if (!profile.summary) return profile.references.length > 0;
  return (
    profile.summarySignature !== undefined && profile.summarySignature !== tasteSignature(profile)
  );
}

export function hasTasteContent(profile: TasteProfile | null | undefined): boolean {
  if (!profile) return false;
  return (
    profile.interests.length > 0 ||
    profile.vibes.length > 0 ||
    profile.references.length > 0 ||
    Boolean(profile.summary?.trim())
  );
}

export function tasteOptionLabel(options: readonly TasteOption[], id: string): string {
  return options.find((option) => option.id === id)?.label ?? id;
}
