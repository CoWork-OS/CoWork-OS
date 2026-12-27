import type { MissionControlCategory, MissionControlSeverity } from "../../../shared/types";
import type { CatalogStringKey, Translator } from "../../i18n/catalog";

/**
 * Catalog keys for Mission Control's own state labels (feed categories and item severities).
 *
 * The identifiers stay the source of truth for filtering, tone selection and CSS classes; only
 * the rendered label is localized. Helpers check own properties so unknown or legacy database
 * identifiers fall back literally instead of throwing an unknown-catalog-key error.
 */
export const MISSION_CONTROL_CATEGORY_LABEL_KEYS: Record<MissionControlCategory, CatalogStringKey> =
  {
    attention: "missionControl.categories.attention",
    work: "missionControl.categories.work",
    reviews: "missionControl.categories.reviews",
    learnings: "missionControl.categories.learnings",
    awareness: "missionControl.categories.awareness",
    evidence: "missionControl.categories.evidence",
  };

export const MISSION_CONTROL_SEVERITY_LABEL_KEYS: Record<MissionControlSeverity, CatalogStringKey> =
  {
    action_needed: "sidebar.activityLabels.ActionNeeded",
    monitor_only: "missionControl.severity.monitorOnly",
    successful: "missionControl.severity.successful",
    failed: "conversationFlow.activityLabels.failed",
  };

export function missionControlCategoryLabel(t: Translator, category: string): string {
  return Object.hasOwn(MISSION_CONTROL_CATEGORY_LABEL_KEYS, category)
    ? t(MISSION_CONTROL_CATEGORY_LABEL_KEYS[category as MissionControlCategory])
    : category;
}

export function missionControlSeverityLabel(t: Translator, severity: string): string {
  return Object.hasOwn(MISSION_CONTROL_SEVERITY_LABEL_KEYS, severity)
    ? t(MISSION_CONTROL_SEVERITY_LABEL_KEYS[severity as MissionControlSeverity])
    : severity;
}
