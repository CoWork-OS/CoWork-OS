import { GoogleWorkspaceSettingsManager } from "../electron/settings/google-workspace-manager";
import {
  normalizeGoogleAccountEmail,
  upsertGoogleWorkspaceAccount,
} from "../shared/google-workspace";

/** Use the daemon's existing opt-in environment import to provision a self-hosted account. */
export function importDaemonGoogleWorkspaceAccount(
  env: NodeJS.ProcessEnv,
  mode: "merge" | "overwrite",
): boolean {
  const refreshToken = env.COWORK_GOOGLE_WORKSPACE_REFRESH_TOKEN?.trim();
  if (!refreshToken) return false;
  const email = normalizeGoogleAccountEmail(env.COWORK_GOOGLE_WORKSPACE_EMAIL);
  const clientId = env.COWORK_GOOGLE_WORKSPACE_CLIENT_ID?.trim();
  const clientSecret = env.COWORK_GOOGLE_WORKSPACE_CLIENT_SECRET?.trim() || undefined;
  const scopes = env.COWORK_GOOGLE_WORKSPACE_SCOPES?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (!email || !/^[^\s@]+@[^\s@]+$/.test(email) || !clientId || scopes.length === 0) {
    throw new Error("Set the Google Workspace account email, OAuth client ID and granted scopes.");
  }

  const existing = GoogleWorkspaceSettingsManager.loadSettings();
  const account = existing.accounts?.find(
    (item) => normalizeGoogleAccountEmail(item.email) === email,
  );
  if (mode === "merge" && (account?.refreshToken || account?.accessToken)) return false;
  if (
    existing.accounts?.some((item) => normalizeGoogleAccountEmail(item.email) !== email) &&
    (clientId !== existing.clientId || clientSecret !== existing.clientSecret)
  ) {
    throw new Error("Use the existing Google OAuth client for this daemon profile.");
  }

  const next = upsertGoogleWorkspaceAccount(
    { ...existing, clientId, clientSecret },
    {
      email,
      refreshToken,
      accessToken: undefined,
      tokenExpiresAt: undefined,
      scopes,
      connectionMode: "workspace",
    },
  );
  GoogleWorkspaceSettingsManager.saveSettings(next);
  GoogleWorkspaceSettingsManager.clearCache();
  const saved = GoogleWorkspaceSettingsManager.loadSettings().accounts?.find(
    (item) => normalizeGoogleAccountEmail(item.email) === email,
  );
  if (saved?.refreshToken !== refreshToken) {
    throw new Error("Could not save the Google Workspace account in encrypted settings.");
  }
  return true;
}
