import { translate } from "../i18n/catalog";
import type { ToastNotification } from "../../shared/types";
import type { SidebarDestinationId } from "../components/sidebar/sidebar-destinations";
import type { SupportedLanguage } from "../i18n";

import { sidebarDestinationLabel } from "../i18n/sidebar-rail";

/** A sidebar destination, or the rail's Settings button (`"settings"`). */
export type SidebarDestinationToastTarget =
  | { id: SidebarDestinationId; label: string }
  | "settings";

/**
 * Builds the "destination unavailable" toast in the active language, using the same
 * localized destination name SidebarRail shows (or the rail's localized Settings label),
 * so the notice never says e.g. «Settings no está disponible».
 */
export function buildSidebarDestinationUnavailableToast(
  target: SidebarDestinationToastTarget,
  language: SupportedLanguage,
): Pick<ToastNotification, "id" | "type" | "title" | "message" | "language" | "messageLanguage"> {
  const label =
    target === "settings"
      ? translate(language, "sidebarRail.settings")
      : sidebarDestinationLabel(target, language);

  return {
    id: "sidebar-destination-unavailable",
    type: "info",
    title: translate(language, "sidebar.misc.destinationUnavailable", { label }),
    message: translate(language, "sidebar.misc.hostServiceNotice", { label }),
    language,
    messageLanguage: language,
  };
}
