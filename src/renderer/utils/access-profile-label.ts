import type { SupportedLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";

const BUILTIN_ACCESS_PROFILE_KEYS = new Map<string, CatalogStringKey>([
  ["ask_for_approval", "team.accessProfiles.askForApproval"],
  ["approve_for_me", "team.accessProfiles.approveForMe"],
  ["full_access", "team.accessProfiles.fullAccess"],
]);

/** Catalog key for a built-in access profile id, or null for a custom profile. */
export function builtinAccessProfileKey(id: string | undefined): CatalogStringKey | null {
  return id ? (BUILTIN_ACCESS_PROFILE_KEYS.get(id) ?? null) : null;
}

/**
 * Localized label for an access profile id when only the id is known. Custom ids and
 * missing ids keep the same fallback wording the shared helper uses.
 */
export function localizedAccessProfileLabel(
  language: SupportedLanguage,
  profileId: string | undefined,
): string {
  const key = builtinAccessProfileKey(profileId);
  if (key) return translate(language, key);
  return translate(
    language,
    profileId ? "team.accessProfiles.custom" : "team.accessProfiles.askForApproval",
  );
}

/**
 * Localized label for a profile record. Built-in profiles use the catalog; a custom profile
 * keeps its user-provided label literally.
 */
export function localizedAccessProfileOptionLabel(
  language: SupportedLanguage,
  profile: { id: string; label?: string },
): string {
  const key = builtinAccessProfileKey(profile.id);
  if (key) return translate(language, key);
  return profile.label || localizedAccessProfileLabel(language, profile.id);
}

const BUILTIN_ACCESS_PROFILE_DESCRIPTION_KEYS = new Map<string, CatalogStringKey>([
  ["ask_for_approval", "team.accessProfiles.askForApproval.description"],
  ["approve_for_me", "team.accessProfiles.approveForMe.description"],
  ["full_access", "team.accessProfiles.fullAccess.description"],
]);

/** Localized description for a profile record; custom descriptions stay literal. */
export function localizedAccessProfileDescription(
  language: SupportedLanguage,
  profile: { id: string; description?: string },
): string | undefined {
  const key = BUILTIN_ACCESS_PROFILE_DESCRIPTION_KEYS.get(profile.id);
  if (key) return translate(language, key);
  return profile.description;
}
