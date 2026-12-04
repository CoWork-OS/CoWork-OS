import { beforeEach, describe, expect, it, vi } from "vitest";

const settings: Record<string, Any> = {};
const manager = (key: string) => ({ loadSettings: () => settings[key] });
vi.mock("../../../settings/google-workspace-manager", () => ({
  GoogleWorkspaceSettingsManager: manager("googleworkspace"),
}));
vi.mock("../../../settings/notion-manager", () => ({ NotionSettingsManager: manager("notion") }));
vi.mock("../../../settings/box-manager", () => ({ BoxSettingsManager: manager("box") }));
vi.mock("../../../settings/onedrive-manager", () => ({
  OneDriveSettingsManager: manager("onedrive"),
}));
vi.mock("../../../settings/dropbox-manager", () => ({
  DropboxSettingsManager: manager("dropbox"),
}));
vi.mock("../../../settings/sharepoint-manager", () => ({
  SharePointSettingsManager: manager("sharepoint"),
}));

const {
  connectTargetKey,
  isNativeIntegrationReady,
  isNativeSignInError,
  listNativeIntegrationsNeedingSignIn,
  nativeCredentialFingerprint,
  nativeIntegrationForTool,
} = await import("../native-integration-connect");
const { readConnectorConnectTarget, buildConnectorConnectQuestion } =
  await import("../../../../shared/connector-connect");

beforeEach(() => {
  settings.googleworkspace = { enabled: true, accessToken: "g-a", refreshToken: "g-r" };
  settings.notion = { enabled: true, apiKey: "n-1" };
  settings.box = { enabled: false };
  settings.onedrive = { enabled: false };
  settings.dropbox = { enabled: false };
  settings.sharepoint = { enabled: false };
});

describe("built-in integrations and their tools", () => {
  it("knows which integration a tool belongs to", () => {
    expect(nativeIntegrationForTool("gmail_action")).toBe("googleworkspace");
    expect(nativeIntegrationForTool("gmail_send_email")).toBe("googleworkspace");
    expect(nativeIntegrationForTool("calendar_action")).toBe("googleworkspace");
    expect(nativeIntegrationForTool("notion_action")).toBe("notion");
    expect(nativeIntegrationForTool("sharepoint_action")).toBe("sharepoint");
    expect(nativeIntegrationForTool("apple_calendar_action")).toBeNull();
    expect(nativeIntegrationForTool("read_file")).toBeNull();
  });

  it("reads sign-in failures as their API helpers word them, and nothing else", () => {
    for (const message of [
      "Notion API error 401: API token is invalid.",
      "Microsoft Graph error 401: InvalidAuthenticationToken",
      "Dropbox API error 401: expired_access_token",
      "Google Workspace authorization failed (401). Reconnect in Settings > Integrations > Google Workspace.",
      "Google Workspace authorization error: Google Workspace token refresh failed: invalid_grant",
      "Google Workspace access token expired. Reconnect in Settings > Integrations > Google Workspace.",
      "Notion API key not configured. Add it in Settings > Integrations > Notion.",
      "Box access token not configured. Add it in Settings > Integrations > Box.",
      "Google Workspace token refresh failed: invalid_grant. Reconnect in Settings > Integrations > Google Workspace.",
      "Gmail API error 401: Request had invalid authentication credentials.",
      "SharePoint access token not configured. Add it in Settings > Integrations > SharePoint.",
    ]) {
      expect(isNativeSignInError(new Error(message)), message).toBe(true);
    }
    expect(isNativeSignInError(Object.assign(new Error("Request failed"), { status: 401 }))).toBe(
      true,
    );
    for (const message of [
      // A remote service's own words after the helper's prefix never count…
      "Notion API error 404: invalid_grant: the token is expired or revoked",
      "Google Drive API error 400: authentication required, login required",
      // …nor sign-in words anywhere else in a message.
      "Page text says: Google Workspace access token expired",
      "invalid token",
      "Notion API error 404: Could not find page",
      "Google Drive API error 403: The user does not have sufficient permissions for this file.",
      "Dropbox API error 409: path/not_found",
      "Notion API request timed out",
      "Missing page_id for get_page",
    ]) {
      expect(isNativeSignInError(new Error(message)), message).toBe(false);
    }
  });
});

describe("which built-in integrations need sign-in", () => {
  it("offers one turned on with no sign-in, or one that failed on sign-in; never one turned off", () => {
    expect(listNativeIntegrationsNeedingSignIn(new Set())).toEqual([]);
    settings.googleworkspace = { enabled: true };
    settings.box = { enabled: false };
    expect(listNativeIntegrationsNeedingSignIn(new Set(["notion", "box"]))).toEqual([
      {
        kind: "native",
        serverId: "googleworkspace",
        serverName: "Google Workspace",
        signIn: "settings",
      },
      { kind: "native", serverId: "notion", serverName: "Notion", signIn: "settings" },
    ]);
  });

  it("counts a Google account's tokens as signed in", () => {
    settings.googleworkspace = { enabled: true, accounts: [{ email: "a@x", refreshToken: "r" }] };
    expect(isNativeIntegrationReady("googleworkspace")).toBe(true);
    settings.googleworkspace = { enabled: false, accessToken: "a" };
    expect(isNativeIntegrationReady("googleworkspace")).toBe(false);
  });

  it("fingerprints only the stored sign-in, one way", () => {
    const before = nativeCredentialFingerprint("notion");
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    expect(before).not.toContain("n-1");
    settings.notion = { ...settings.notion, workspaceName: "Renamed" };
    expect(nativeCredentialFingerprint("notion")).toBe(before);
    settings.notion = { ...settings.notion, apiKey: "n-2" };
    expect(nativeCredentialFingerprint("notion")).not.toBe(before);
  });

  it("ignores access tokens that refresh by themselves, so a refresh never counts as a sign-in", () => {
    const before = nativeCredentialFingerprint("googleworkspace");
    settings.googleworkspace = { ...settings.googleworkspace, accessToken: "g-refreshed" };
    expect(nativeCredentialFingerprint("googleworkspace")).toBe(before);
    settings.googleworkspace = { ...settings.googleworkspace, refreshToken: "g-r2" };
    expect(nativeCredentialFingerprint("googleworkspace")).not.toBe(before);

    settings.box = { enabled: true, accessToken: "b-a", refreshToken: "b-r" };
    const box = nativeCredentialFingerprint("box");
    settings.box = { ...settings.box, accessToken: "b-a2" };
    expect(nativeCredentialFingerprint("box")).toBe(box);
  });

  it("survives a settings store that can't be read", () => {
    settings.dropbox = undefined;
    expect(() => listNativeIntegrationsNeedingSignIn(new Set(["dropbox"]))).not.toThrow();
    expect(isNativeIntegrationReady("dropbox")).toBe(false);
  });

  it("keeps declined built-ins apart from MCP servers", () => {
    expect(connectTargetKey({ kind: "native", serverId: "notion" })).toBe("native:notion");
    expect(connectTargetKey({ serverId: "notion" })).toBe("notion");
    expect(connectTargetKey({ kind: "native", serverId: "elsewhere" })).toBe("elsewhere");
  });
});

describe("the card's target", () => {
  const target = {
    kind: "native" as const,
    serverId: "notion",
    serverName: "Notion",
    signIn: "settings" as const,
    reason: "call_failed" as const,
  };
  const request = (connector: unknown) => ({
    questions: [{ ...buildConnectorConnectQuestion(target), connector }],
  });

  it("reads a built-in target back", () => {
    expect(readConnectorConnectTarget(request(target))).toEqual(target);
  });

  it("refuses a built-in target it doesn't know, or one that would sign in some other way", () => {
    expect(readConnectorConnectTarget(request({ ...target, serverId: "javascript:x" }))).toBeNull();
    expect(readConnectorConnectTarget(request({ ...target, serverId: "toString" }))).toBeNull();
    expect(readConnectorConnectTarget(request({ ...target, signIn: "oauth" }))).toBeNull();
    expect(readConnectorConnectTarget(request({ ...target, kind: "other" }))).toBeNull();
  });
});
