import { translate } from "../catalog";
import type { SupportedLanguage } from "../index";

// Compatibility for the non-channel panels in Settings until their migration.
function panelCopy(language: SupportedLanguage) {
  return {
    automations: translate(language, "settings.navigation.tabs.automations"),
    skills: translate(language, "settings.navigation.tabs.skills"),
    customSkills: translate(language, "settings.channels.panel.customSkills"),
    skillStore: translate(language, "settings.channels.panel.skillStore"),
    integrations: translate(language, "settings.navigation.tabs.integrations"),
    git: translate(language, "settings.channels.panel.git"),
    connectors: translate(language, "settings.channels.panel.connectors"),
    identity: translate(language, "settings.channels.panel.identity"),
    gitConnectorsIdentity: translate(language, "settings.channels.panel.gitConnectorsIdentity"),
    access: translate(language, "settings.navigation.tabs.access"),
    accessDescription: translate(language, "settings.channels.panel.accessDescription"),
    remoteAccess: translate(language, "settings.channels.panel.remoteAccess"),
    webAccess: translate(language, "settings.channels.panel.webAccess"),
  };
}

export const settingsChannelsCopy = { en: panelCopy("en"), "es-ES": panelCopy("es-ES") };
