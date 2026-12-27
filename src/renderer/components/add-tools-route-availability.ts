import { translate } from "../i18n/catalog";
import type { SupportedLanguage } from "../i18n";

export type AddToolsRouteAvailability = {
  kind: "available" | "read_only" | "unavailable";
  message: string;
  action: string;
};

export function getAddToolsRouteAvailability(
  tab: string,
  isBrowserHost: boolean,
  hasMethods: (...methods: string[]) => boolean,
  language: SupportedLanguage = "en",
): AddToolsRouteAvailability {
  if (!isBrowserHost) {
    return {
      kind: "available",
      message: "",
      action: translate(language, "settings.extensions.addTools.action.openSetup"),
    };
  }

  switch (tab) {
    case "customize":
      return hasMethods("listPluginPacks", "searchPackRegistry")
        ? {
            kind: "read_only",
            message: hasMethods("togglePluginPack", "togglePluginPackSkill")
              ? translate(language, "settings.extensions.addTools.availability.customizeToggle")
              : translate(language, "settings.extensions.addTools.availability.customizeReadOnly"),
            action: translate(language, "settings.extensions.addTools.action.viewPacks"),
          }
        : {
            kind: "unavailable",
            message: translate(
              language,
              "settings.extensions.addTools.availability.customizeUnavailable",
            ),
            action: translate(language, "settings.extensions.addTools.action.unavailableHere"),
          };
    case "skills":
      return hasMethods(
        "listSkills",
        "getSkill",
        "getSkillStatus",
        "listQuarantinedImports",
        "searchSkillRegistry",
        "searchClawHubSkills",
      )
        ? {
            kind: "read_only",
            message: translate(
              language,
              "settings.extensions.addTools.availability.skillsReadOnly",
            ),
            action: translate(language, "settings.extensions.addTools.action.browseSkills"),
          }
        : {
            kind: "unavailable",
            message: translate(
              language,
              "settings.extensions.addTools.availability.skillsUnavailable",
            ),
            action: translate(language, "settings.extensions.addTools.action.unavailableHere"),
          };
    case "integrations":
      return hasMethods("getConnectorSettings")
        ? {
            kind: "read_only",
            message: translate(
              language,
              "settings.extensions.addTools.availability.integrationsReadOnly",
            ),
            action: translate(language, "settings.extensions.addTools.action.viewConnectors"),
          }
        : {
            kind: "unavailable",
            message: translate(
              language,
              "settings.extensions.addTools.availability.integrationsUnavailable",
            ),
            action: translate(language, "settings.extensions.addTools.action.unavailableHere"),
          };
    case "mcp":
      return hasMethods(
        "getMCPSettings",
        "saveMCPSettings",
        "getMCPStatus",
        "addMCPServer",
        "updateMCPServer",
        "removeMCPServer",
        "connectMCPServer",
        "disconnectMCPServer",
        "getMCPServerStatus",
        "getMCPServerTools",
        "getMCPAllTools",
        "testMCPServer",
        "fetchMCPRegistry",
        "searchMCPRegistry",
        "previewMCPServerInstall",
        "installMCPServer",
        "uninstallMCPServer",
        "checkMCPUpdates",
        "previewMCPServerUpdate",
        "updateMCPServerFromRegistry",
      )
        ? {
            kind: "available",
            message: "",
            action: translate(language, "settings.extensions.addTools.action.openSetup"),
          }
        : {
            kind: "unavailable",
            message: translate(
              language,
              "settings.extensions.addTools.availability.mcpUnavailable",
            ),
            action: translate(language, "settings.extensions.addTools.action.unavailableHere"),
          };
    case "tools":
      return hasMethods("getBuiltinToolsSettings", "saveBuiltinToolsSettings")
        ? {
            kind: "available",
            message: "",
            action: translate(language, "settings.extensions.addTools.action.openSetup"),
          }
        : {
            kind: "unavailable",
            message: translate(
              language,
              "settings.extensions.addTools.availability.toolsUnavailable",
            ),
            action: translate(language, "settings.extensions.addTools.action.unavailableHere"),
          };
    default:
      return {
        kind: "unavailable",
        message: translate(language, "settings.extensions.addTools.availability.channelDesktop"),
        action: translate(language, "settings.extensions.addTools.action.desktopSetupRequired"),
      };
  }
}
