/**
 * The connect card for CoWork's built-in integrations (Google Workspace, Notion, Box, OneDrive,
 * Dropbox, SharePoint), alongside the one for MCP servers in connector-connect.ts.
 *
 * Each signs in on its own page in Settings > Integrations, so the card opens that page and
 * closes once the integration's stored sign-in has changed and it can be used. Nothing here signs
 * in, stores or reads out a credential: it only compares one-way fingerprints of what is stored.
 */
import { createHash } from "node:crypto";
import {
  NATIVE_CONNECT_INTEGRATIONS,
  isNativeConnectIntegrationId,
  type ConnectorConnectTarget,
  type NativeConnectIntegrationId,
} from "../../../shared/connector-connect";
import { hasGoogleWorkspaceTokens } from "../../../shared/google-workspace";
import { BoxSettingsManager } from "../../settings/box-manager";
import { DropboxSettingsManager } from "../../settings/dropbox-manager";
import { GoogleWorkspaceSettingsManager } from "../../settings/google-workspace-manager";
import { NotionSettingsManager } from "../../settings/notion-manager";
import { OneDriveSettingsManager } from "../../settings/onedrive-manager";
import { SharePointSettingsManager } from "../../settings/sharepoint-manager";

/** How often an open card checks for a new sign-in (Settings has no event for it). */
export const NATIVE_CONNECT_CHECK_MS = 2_000;

/** The agent tools each built-in integration provides. */
const TOOLS_BY_INTEGRATION: Record<NativeConnectIntegrationId, readonly string[]> = {
  googleworkspace: [
    "google_drive_action",
    "gmail_action",
    "calendar_action",
    "gmail_search_emails",
    "gmail_search_email_ids",
    "gmail_batch_read_email",
    "gmail_read_email_thread",
    "gmail_create_draft",
    "gmail_list_drafts",
    "gmail_update_draft",
    "gmail_send_draft",
    "gmail_send_email",
    "gmail_apply_labels_to_emails",
    "gmail_bulk_label_matching_emails",
    "gmail_forward_emails",
  ],
  notion: ["notion_action"],
  box: ["box_action"],
  onedrive: ["onedrive_action"],
  dropbox: ["dropbox_action"],
  sharepoint: ["sharepoint_action"],
};

const INTEGRATION_IDS = Object.keys(NATIVE_CONNECT_INTEGRATIONS) as NativeConnectIntegrationId[];

/** How a built-in integration is remembered as declined, apart from MCP server ids. */
export function nativeConnectKey(id: NativeConnectIntegrationId): string {
  return `native:${id}`;
}

/** The key a connect target is remembered by (declined in this task). */
export function connectTargetKey(
  target: Pick<ConnectorConnectTarget, "kind" | "serverId">,
): string {
  return target.kind === "native" && isNativeConnectIntegrationId(target.serverId)
    ? nativeConnectKey(target.serverId)
    : target.serverId;
}

/** The built-in integration an agent tool belongs to, if any. */
export function nativeIntegrationForTool(toolName: string): NativeConnectIntegrationId | null {
  for (const id of INTEGRATION_IDS) {
    if (TOOLS_BY_INTEGRATION[id].includes(toolName)) return id;
  }
  return null;
}

export function nativeIntegrationTools(id: NativeConnectIntegrationId): readonly string[] {
  return TOOLS_BY_INTEGRATION[id];
}

/**
 * How the built-in integrations' own helpers word a failure that needs sign-in, matched only at
 * the start of the message: an HTTP 401 ("Notion API error 401: …"), or a key or token that is
 * missing or expired. What a remote service writes after that (its own error body) never counts,
 * so text echoed back from a page or file can't make an integration look signed out.
 */
const NATIVE_SIGN_IN_ERROR = new RegExp(
  "^(?:" +
    [
      "(?:Notion|Box|Dropbox|Gmail|Google Calendar|Google Drive) API error 401\\b",
      "Microsoft Graph error 401\\b",
      "Google Workspace authorization failed \\(401\\)",
      "Google Workspace authorization error: Google Workspace (?:token refresh failed|refresh token not configured|access token (?:not configured|expired))",
      "Google Workspace (?:token refresh failed|refresh token not configured|access token (?:not configured|expired))",
      "(?:Notion API key|Box access token|Dropbox access token|OneDrive access token|SharePoint access token) not configured",
    ].join("|") +
    ")",
);

/** True when a built-in integration's call failed because the person has to sign in. */
export function isNativeSignInError(error: unknown): boolean {
  const status = Number((error as { status?: unknown } | null)?.status ?? NaN);
  if (status === 401) return true;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return NATIVE_SIGN_IN_ERROR.test(message.trim());
}

interface NativeState {
  /** Turned on in Settings. */
  enabled: boolean;
  /** A sign-in (token or key) is stored. */
  signedIn: boolean;
  /**
   * The long-lived part of the stored sign-in (a refresh token or key; an access token only
   * where there is nothing longer-lived), only ever hashed. Access tokens that are refreshed by
   * themselves are left out, so a refresh is never taken for the person signing in.
   */
  credential: unknown;
}

function readState(id: NativeConnectIntegrationId): NativeState {
  switch (id) {
    case "googleworkspace": {
      const settings = GoogleWorkspaceSettingsManager.loadSettings();
      return {
        enabled: settings.enabled,
        signedIn: hasGoogleWorkspaceTokens(settings),
        credential: [
          settings.refreshToken || settings.accessToken,
          (settings.accounts || []).map((account) => account.refreshToken || account.accessToken),
        ],
      };
    }
    case "notion": {
      const settings = NotionSettingsManager.loadSettings();
      return {
        enabled: settings.enabled,
        signedIn: Boolean(settings.apiKey),
        credential: settings.apiKey,
      };
    }
    case "box": {
      const settings = BoxSettingsManager.loadSettings();
      return {
        enabled: settings.enabled,
        signedIn: Boolean(settings.accessToken || settings.refreshToken),
        credential: settings.refreshToken || settings.accessToken,
      };
    }
    case "onedrive": {
      const settings = OneDriveSettingsManager.loadSettings();
      return {
        enabled: settings.enabled,
        signedIn: Boolean(settings.accessToken),
        credential: settings.accessToken,
      };
    }
    case "dropbox": {
      const settings = DropboxSettingsManager.loadSettings();
      return {
        enabled: settings.enabled,
        signedIn: Boolean(settings.accessToken),
        credential: settings.accessToken,
      };
    }
    case "sharepoint": {
      const settings = SharePointSettingsManager.loadSettings();
      return {
        enabled: settings.enabled,
        signedIn: Boolean(settings.accessToken),
        credential: settings.accessToken,
      };
    }
  }
}

function safeState(id: NativeConnectIntegrationId): NativeState | null {
  try {
    return readState(id);
  } catch {
    return null;
  }
}

/**
 * A one-way fingerprint of a built-in integration's stored sign-in, to tell a new sign-in from
 * none. Held in memory only.
 */
export function nativeCredentialFingerprint(id: NativeConnectIntegrationId): string {
  const state = safeState(id);
  return createHash("sha256")
    .update(JSON.stringify(state?.credential ?? null))
    .digest("hex");
}

/** Turned on and signed in, so its tools can be used. */
export function isNativeIntegrationReady(id: NativeConnectIntegrationId): boolean {
  const state = safeState(id);
  return Boolean(state?.enabled && state.signedIn);
}

/**
 * Built-in integrations that need the person to sign in: those whose calls failed on sign-in in
 * this task, and those turned on in Settings with no sign-in stored (set up, then signed out).
 * One turned off is the person's choice, and never offered.
 */
export function listNativeIntegrationsNeedingSignIn(
  failedIds: ReadonlySet<string>,
): Array<Pick<ConnectorConnectTarget, "kind" | "serverId" | "serverName" | "signIn">> {
  const out: Array<Pick<ConnectorConnectTarget, "kind" | "serverId" | "serverName" | "signIn">> =
    [];
  for (const id of INTEGRATION_IDS) {
    const state = safeState(id);
    if (!state?.enabled) continue;
    if (!failedIds.has(id) && state.signedIn) continue;
    out.push({
      kind: "native",
      serverId: id,
      serverName: NATIVE_CONNECT_INTEGRATIONS[id],
      signIn: "settings",
    });
  }
  return out;
}
