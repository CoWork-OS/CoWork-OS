import { translate } from "./i18n/catalog";
import { DEFAULT_LANGUAGE, type SupportedLanguage } from "./i18n/language";

/**
 * Copy builders for the native dialogs and app-owned notifications shown from
 * `main.ts`. Pure functions of the language plus the external values (server
 * names, commands, URLs, origins, labels), which pass through verbatim; only
 * the app's own words are translated. `main.ts` resolves the language when the
 * dialog is about to show, so every dialog follows the current preference.
 */

/** Buttons of the quit-while-working confirmation, in dialog order. */
export function quitDialogButtons(
  language: SupportedLanguage = DEFAULT_LANGUAGE,
): [string, string] {
  return [
    translate(language, "dialog.quit.buttonQuit"),
    translate(language, "dialog.quit.buttonCancel"),
  ];
}

/** "Leave site?" confirmation before a page with unsaved changes closes. */
export function leaveSiteDialogCopy(
  language: SupportedLanguage = DEFAULT_LANGUAGE,
  closingTab = false,
): { buttons: [string, string]; message: string; detail: string } {
  return {
    buttons: [
      closingTab
        ? translate(language, "dialog.leaveSite.closeTab")
        : translate(language, "dialog.leaveSite.leave"),
      translate(language, "dialog.leaveSite.stay"),
    ],
    message: translate(language, "dialog.leaveSite.message"),
    detail: translate(language, "dialog.leaveSite.detail"),
  };
}

/** Native dialog standing in for a page's alert/confirm inside a popup. */
export function pageDialogCopy(
  language: SupportedLanguage = DEFAULT_LANGUAGE,
  input: { type: string; originHost: string | null },
): { buttons: string[]; message: string } {
  const ok = translate(language, "dialog.page.ok");
  return {
    buttons: input.type === "alert" ? [ok] : [ok, translate(language, "dialog.page.cancel")],
    message: input.originHost
      ? translate(language, "dialog.page.hostSays", { host: input.originHost })
      : translate(language, "dialog.page.pageSays"),
  };
}

export interface McpInstallRequestLike {
  name: string;
  publisher?: string;
  transport: string;
  command?: string;
  args: string[];
  url?: string;
  envKeys: string[];
}

/** Confirmation before running an MCP server install command from the registry. */
export function mcpInstallDialogCopy(
  language: SupportedLanguage = DEFAULT_LANGUAGE,
  request: McpInstallRequestLike,
): { title: string; message: string; detail: string; buttons: [string, string] } {
  const lines = [
    translate(language, "dialog.mcpInstall.publisher", {
      publisher: request.publisher || translate(language, "dialog.mcpInstall.unknownPublisher"),
    }),
    translate(language, "dialog.mcpInstall.transport", { transport: request.transport }),
  ];
  if (request.command) {
    lines.push(
      "",
      translate(language, "dialog.mcpInstall.commandThatWillRun"),
      `  ${request.command} ${request.args.join(" ")}`,
    );
  }
  if (request.url) {
    lines.push("", `${translate(language, "dialog.mcpInstall.endpoint")} ${request.url}`);
  }
  if (request.envKeys.length > 0) {
    lines.push(
      "",
      `${translate(language, "dialog.mcpInstall.envVarsSet")} ${request.envKeys.join(", ")}`,
    );
  }
  lines.push("", translate(language, "dialog.mcpInstall.registryWarning"));
  return {
    title: translate(language, "dialog.mcpInstall.title"),
    message: translate(language, "dialog.mcpInstall.message", { name: request.name }),
    detail: lines.join("\n"),
    buttons: [
      translate(language, "dialog.mcpInstall.cancel"),
      translate(language, "dialog.mcpInstall.installAndRun"),
    ],
  };
}

/** Notification shown when the keychain key that encrypted settings changed. */
export function keychainMismatchCopy(language: SupportedLanguage = DEFAULT_LANGUAGE): {
  title: string;
  message: string;
} {
  return {
    title: translate(language, "dialog.keychainMismatch.title"),
    message: translate(language, "dialog.keychainMismatch.message"),
  };
}

/** Title of the fatal error box when the profile cannot be opened. */
export function profileOpenErrorTitle(language: SupportedLanguage = DEFAULT_LANGUAGE): string {
  return translate(language, "dialog.profileError.title");
}

/** Notification telling the user a dream left memory changes to review. */
export function dreamReviewCopy(
  language: SupportedLanguage = DEFAULT_LANGUAGE,
  input: { reviewCount: number; summary: string },
): { title: string; message: string } {
  return {
    title:
      input.reviewCount === 1
        ? translate(language, "dialog.dreamReview.title.one")
        : translate(language, "dialog.dreamReview.title.many", { count: input.reviewCount }),
    message: input.summary.trim() || translate(language, "dialog.dreamReview.messageFallback"),
  };
}

/** Fallback name for a scheduled task whose job record is missing. */
export function cronScheduledTaskName(language: SupportedLanguage = DEFAULT_LANGUAGE): string {
  return translate(language, "notifications.cron.scheduledTask");
}

/** Dialog shown after API credentials were migrated from a .env file. */
export function migrationDialogCopy(
  language: SupportedLanguage = DEFAULT_LANGUAGE,
  migratedKeys: string[],
): { title: string; message: string; detail: string; buttons: [string] } {
  const detail =
    translate(language, "dialog.migration.detailIntro") +
    "\n\n" +
    migratedKeys.map((key) => `• ${key}`).join("\n") +
    "\n\n" +
    translate(language, "dialog.migration.detailRenamed") +
    "\n\n" +
    translate(language, "dialog.migration.detailReview");
  return {
    title: translate(language, "dialog.migration.title"),
    message: translate(language, "dialog.migration.message"),
    detail,
    buttons: [translate(language, "dialog.migration.ok")],
  };
}

/** Confirmation before rotating the agent identity key. */
export function keyRotationDialogCopy(language: SupportedLanguage = DEFAULT_LANGUAGE): {
  buttons: [string, string];
  message: string;
  detail: string;
} {
  return {
    buttons: [
      translate(language, "dialog.keyRotation.createKey"),
      translate(language, "dialog.keyRotation.cancel"),
    ],
    message: translate(language, "dialog.keyRotation.message"),
    detail: translate(language, "dialog.keyRotation.detail"),
  };
}

export interface CredentialFillRequestLike {
  purpose: string;
  kind: string;
  origin: string;
  label: string;
  /** Page host for the TouchID reason; omitted on the dialog path. */
  host?: string;
}

/** Confirmation before filling a saved credential into a page. */
export function credentialFillDialogCopy(
  language: SupportedLanguage = DEFAULT_LANGUAGE,
  request: CredentialFillRequestLike,
): { message: string; detail: string; buttons: [string, string]; touchIdReason: string } {
  const message =
    request.purpose === "code"
      ? translate(language, "dialog.credentialFill.code")
      : request.kind === "payment"
        ? translate(language, "dialog.credentialFill.payment")
        : request.kind === "address"
          ? translate(language, "dialog.credentialFill.address")
          : translate(language, "dialog.credentialFill.login");
  const detail = [
    translate(language, "dialog.credentialFill.detailDestination", { origin: request.origin }),
    translate(language, "dialog.credentialFill.detailItem", { label: request.label }),
    request.kind === "payment"
      ? translate(language, "dialog.credentialFill.detailPayment")
      : translate(language, "dialog.credentialFill.detailFields"),
  ].join("\n");
  return {
    message,
    detail,
    buttons: [
      translate(language, "dialog.credentialFill.fill"),
      translate(language, "dialog.credentialFill.cancel"),
    ],
    touchIdReason: request.host
      ? request.purpose === "code"
        ? translate(language, "dialog.credentialFill.touchIdCode", { host: request.host })
        : translate(language, "dialog.credentialFill.touchIdLogin", { host: request.host })
      : "",
  };
}

export function pickPasswordExportTitle(language: SupportedLanguage = DEFAULT_LANGUAGE): string {
  return translate(language, "dialog.pickPasswordExport");
}

export function pickCookiesFileTitle(language: SupportedLanguage = DEFAULT_LANGUAGE): string {
  return translate(language, "dialog.pickCookiesFile");
}

export function selectWorkspaceFolderTitle(language: SupportedLanguage = DEFAULT_LANGUAGE): string {
  return translate(language, "dialog.selectWorkspaceFolder");
}

export function selectFilesToUploadTitle(language: SupportedLanguage = DEFAULT_LANGUAGE): string {
  return translate(language, "dialog.selectFilesToUpload");
}

/** Cancel button paired with a caller-provided confirm label. */
export function confirmCancelButton(language: SupportedLanguage = DEFAULT_LANGUAGE): string {
  return translate(language, "dialog.confirmCancel");
}
