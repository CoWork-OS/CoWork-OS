import { createTranslator, translate, type Translator } from "./catalog";
import type { SidebarDestinationId } from "../components/sidebar/sidebar-destinations";
import type { SupportedLanguage } from "./index";

export type SidebarRailCopy = {
  /** Landmark label for the rail's navigation element. */
  nav: string;
  more: string;
  moreDestinations: string;
  /** The pin button's spoken label inside the More menu. */
  pinToSidebar: (label: string) => string;
  pin: string;
  unpin: string;
  resetOrder: string;
  updateAvailable: string;
  updateReady: string;
  updateNeedsNewerMacOs: string;
  settings: string;
  settingsWithUpdate: string;
  /** The Inbox badge; pluralized naturally in each language. */
  unread: (count: number) => string;
};

function sidebarRailText(t: Translator): SidebarRailCopy {
  return {
    nav: t("sidebarRail.nav"),
    more: t("sidebarRail.more"),
    moreDestinations: t("sidebarRail.moreDestinations"),
    pinToSidebar: (label: string) => t("sidebarRail.pinToSidebar", { label }),
    pin: t("sidebarRail.pin"),
    unpin: t("sidebarRail.unpin"),
    resetOrder: t("sidebarRail.resetOrder"),
    updateAvailable: t("sidebarRail.updateAvailable"),
    updateReady: t("sidebarRail.updateReady"),
    updateNeedsNewerMacOs: t("sidebarRail.updateNeedsNewerMacOs"),
    settings: t("sidebarRail.settings"),
    settingsWithUpdate: t("sidebarRail.settingsWithUpdate"),
    unread: (count: number) =>
      count === 1
        ? t("sidebarRail.unread.one", { count })
        : t("sidebarRail.unread.many", { count }),
  };
}

export const sidebarRailCopy = {
  en: sidebarRailText(createTranslator("en")),
  "es-ES": sidebarRailText(createTranslator("es-ES")),
};

/**
 * Display name of a sidebar destination in the given language — the same name
 * SidebarRail shows. English keeps the registry `destination.label` verbatim.
 */
export function sidebarDestinationLabel(
  destination: { id: SidebarDestinationId; label: string },
  language: SupportedLanguage,
): string {
  return language === "en"
    ? destination.label
    : translate(language, `sidebarRail.destinations.${destination.id}`);
}
