import { translate } from "../../i18n/catalog";
import {
  localizedAccessProfileDescription,
  localizedAccessProfileOptionLabel,
} from "../../utils/access-profile-label";
import {
  BUILTIN_ACCESS_PROFILES,
  type AccessProfileDefinition,
  type AccessProfileId,
} from "../../../shared/access-profiles";
import type { SupportedLanguage } from "../../i18n";

/**
 * Resolve the selected profile by ID. Availability depends on whether the selected ID exists,
 * never on its display label: a custom profile may legitimately be named like the fallback.
 */
export function resolveSelectedAccessProfile(
  selectedProfileId: AccessProfileId | undefined,
  accessProfiles: readonly AccessProfileDefinition[],
  unavailableCopy: { label: string; description: string },
): { profile: AccessProfileDefinition; available: boolean } {
  const found = [...BUILTIN_ACCESS_PROFILES, ...accessProfiles].find(
    (profile) => profile.id === selectedProfileId,
  );
  if (found) return { profile: found, available: true };
  if (selectedProfileId) {
    return {
      profile: {
        id: selectedProfileId,
        label: unavailableCopy.label,
        description: unavailableCopy.description,
        sandbox: "read-only" as const,
        approval: "on-request" as const,
        reviewer: "user" as const,
        network: "disabled" as const,
        shellAccess: false,
      },
      available: false,
    };
  }
  return { profile: BUILTIN_ACCESS_PROFILES[0], available: true };
}

export function getUnavailableAccessProfileNotice(
  selectedProfileId: AccessProfileId | undefined,
  available: boolean,
  language: SupportedLanguage = "en",
): string | null {
  return selectedProfileId && !available
    ? translate(language, "conversation.accessProfile.unavailableNotice")
    : null;
}

export function getAccessProfilePresentation(
  profile: AccessProfileDefinition,
  approvalPromptsEnabled: boolean | null,
  language: SupportedLanguage = "en",
): { label: string; description: string; notice: string | null } {
  const label = localizedAccessProfileOptionLabel(language, profile);
  const description = localizedAccessProfileDescription(language, profile) ?? profile.description;

  if (approvalPromptsEnabled !== false || profile.approval !== "on-request") {
    return { label, description, notice: null };
  }

  // Without the legacy approval queue, an ask is answered in the task itself:
  // the daemon raises an inline "Deny / Allow once" card instead of a modal.
  return {
    label,
    description: `${description}${translate(language, "conversation.accessProfile.approvalCardSuffix")}`,
    notice: null,
  };
}
