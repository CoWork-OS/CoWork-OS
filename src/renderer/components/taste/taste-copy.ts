import type { CatalogStringKey, Translator } from "../../i18n/catalog";

/**
 * ID-based catalog lookups for the taste chips. The chip identifiers in shared/taste.ts stay
 * the stored values; an unknown identifier falls back to the literal source label.
 */

export const TASTE_INTEREST_LABEL_KEYS: Record<string, CatalogStringKey> = {
  interfaces: "taste.interests.interfaces",
  websites: "taste.interests.websites",
  slides: "taste.interests.slides",
  documents: "taste.interests.documents",
  brand: "taste.interests.brand",
  images: "taste.interests.images",
  motion: "taste.interests.motion",
  data: "taste.interests.data",
};

export const TASTE_VIBE_LABEL_KEYS: Record<string, CatalogStringKey> = {
  minimal: "taste.vibes.minimal",
  editorial: "taste.vibes.editorial",
  bold: "taste.vibes.bold",
  playful: "taste.vibes.playful",
  technical: "taste.vibes.technical",
  warm: "taste.vibes.warm",
  dark: "taste.vibes.dark",
  retro: "taste.vibes.retro",
};

export function tasteInterestLabel(t: Translator, id: string, fallback: string): string {
  return Object.hasOwn(TASTE_INTEREST_LABEL_KEYS, id) ? t(TASTE_INTEREST_LABEL_KEYS[id]) : fallback;
}

export function tasteVibeLabel(t: Translator, id: string, fallback: string): string {
  return Object.hasOwn(TASTE_VIBE_LABEL_KEYS, id) ? t(TASTE_VIBE_LABEL_KEYS[id]) : fallback;
}
