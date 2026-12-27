/**
 * Emit-time notices for the MCP settings and registry surfaces.
 *
 * An async operation (prepare, install, refresh tools, connect...) can finish after the user
 * switched language. The notice is therefore resolved with the language current when it is
 * emitted (`getLanguage()`), never with the `t` captured by the handler's render. The host's
 * own error text and the server/entry name are inserted literally.
 */
import { getLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { mcpErrorMessage } from "./mcp-remote-oauth-form";

/** Language current at emit time (the operation can span a language switch). */
function currentLanguage() {
  return getLanguage();
}

/**
 * Error text as the host sent it, without Electron's `Error invoking remote method` wrapper.
 * Falls back to a localized "installation failed" label when the error carries no message.
 */
function hostErrorText(error: unknown): string {
  return mcpErrorMessage(
    error,
    translate(currentLanguage(), "settings.mcp.registryBrowser.installationFailed"),
  );
}

/** Notice shown when preparing (previewing) a registry server install fails. */
export function mcpRegistryPrepareFailedNotice(error: unknown, entryName: string): string {
  return translate(currentLanguage(), "settings.mcp.registryBrowser.prepareFailed", {
    name: entryName,
    message: hostErrorText(error),
  });
}

/** Notice shown when installing a registry server fails after the launch plan was approved. */
export function mcpRegistryInstallFailedNotice(error: unknown, entryName: string): string {
  return translate(currentLanguage(), "settings.mcp.registryBrowser.installFailed", {
    name: entryName,
    message: hostErrorText(error),
  });
}

/** Translations for {@link mcpErrorMessage}, resolved at emit time in the current language. */
export function currentMcpErrorTranslations() {
  return {
    rateLimitedRetrySeconds: (seconds: number) =>
      translate(currentLanguage(), "settings.mcp.rateLimitedRetrySeconds", { seconds }),
    serverNotConnected: translate(currentLanguage(), "settings.mcp.serverNotConnected"),
  };
}

/** Notice after asking a server again for its tools, in the language current at emit time. */
export function mcpToolsRefreshedNotice(serverName: string, toolCount: number): string {
  return translate(currentLanguage(), "settings.mcp.askedAgain", {
    name: serverName,
    count: toolCount,
  });
}

/** Notice when asking a server again for its tools fails. The host text stays literal. */
export function mcpToolsRefreshFailedNotice(error: unknown): string {
  return mcpErrorMessage(
    error,
    translate(currentLanguage(), "settings.mcp.couldNotRefreshTools"),
    currentMcpErrorTranslations(),
  );
}
