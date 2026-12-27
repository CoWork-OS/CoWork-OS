import { translate } from "../catalog";
import type { SupportedLanguage } from "../index";

// Compatibility for settings outside the Channels section.
function commonCopy(language: SupportedLanguage) {
  return {
    status: translate(language, "settings.channels.common.status"),
    connected: translate(language, "settings.channels.common.connected"),
    disconnected: translate(language, "settings.channels.common.disconnected"),
    connectionSuccessful: translate(language, "settings.channels.common.connectionSuccessful"),
    connectionFailed: translate(language, "settings.channels.common.connectionFailed"),
    testing: translate(language, "settings.channels.common.testing"),
    testConnection: translate(language, "settings.channels.common.testConnection"),
    saving: translate(language, "settings.channels.common.saving"),
    saveSettings: translate(language, "settings.channels.common.saveSettings"),
    securityMode: translate(language, "settings.channels.common.securityMode"),
    disconnect: translate(language, "settings.channels.common.disconnect"),
    save: translate(language, "settings.channels.common.save"),
    delete: translate(language, "settings.channels.common.delete"),
  };
}

export const settingsChannelsCommonCopy = {
  en: commonCopy("en"),
  "es-ES": commonCopy("es-ES"),
};
