/**
 * Google Workspace OAuth helpers (token refresh)
 */

import { GoogleWorkspaceSettingsData } from "../../shared/types";
import {
  getActiveGoogleWorkspaceAccount,
  getGoogleWorkspaceSettingsForAccount,
  hasGoogleWorkspaceTokens,
  normalizeGoogleAccountEmail,
} from "../../shared/google-workspace";
import { GoogleWorkspaceSettingsManager } from "../settings/google-workspace-manager";
import { getBundledGoogleWorkspaceOAuthClientId } from "./google-workspace-oauth-client";
import type { MCPAuthConfig } from "../mcp/types";
import { recordOAuthRefresh } from "../security/oauth-refresh-proof";

export const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const TOKEN_REFRESH_BUFFER_MS = 2 * 60 * 1000;
const RECONNECT_HINT = "Reconnect Google Workspace in Settings > Integrations > Google Workspace.";
const inFlightRefreshes = new Map<string, Promise<string>>();
const recentTokenCache = new Map<string, { accessToken: string; expiresAt: number }>();

function refreshProofAuth(settings: GoogleWorkspaceSettingsData): MCPAuthConfig {
  const effective = getGoogleWorkspaceSettingsForAccount(settings);
  return {
    type: "bearer",
    token: effective.accessToken,
    refreshToken: effective.refreshToken,
    clientId: effective.clientId || getBundledGoogleWorkspaceOAuthClientId(),
    clientSecret: effective.clientSecret,
    tokenUrl: effective.refreshToken ? GOOGLE_OAUTH_TOKEN_URL : undefined,
    expiresAt: effective.tokenExpiresAt,
  };
}

function parseJsonSafe(text: string): Any | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function parseScopeList(scope?: string): string[] | undefined {
  if (!scope) return undefined;
  return scope
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function getRefreshDedupeKey(settings: GoogleWorkspaceSettingsData): string {
  const activeAccount = getActiveGoogleWorkspaceAccount(settings);
  const effectiveSettings = getGoogleWorkspaceSettingsForAccount(settings);
  return [
    effectiveSettings.clientId || getBundledGoogleWorkspaceOAuthClientId() || "",
    activeAccount?.email || effectiveSettings.loginHint || settings.loginHint || "default",
    effectiveSettings.refreshToken || "",
  ].join("\n");
}

/** Merge refreshed credentials into the live account list. A refresh for a secondary
 * mailbox must preserve the owner's active selection, unrelated edits and sign-outs. */
function saveRefreshResult(
  original: GoogleWorkspaceSettingsData,
  patch: Partial<
    Pick<GoogleWorkspaceSettingsData, "refreshToken" | "accessToken" | "tokenExpiresAt" | "scopes">
  >,
) {
  GoogleWorkspaceSettingsManager.clearCache();
  const live = GoogleWorkspaceSettingsManager.loadSettings();
  const prior = getActiveGoogleWorkspaceAccount(original);
  const email = normalizeGoogleAccountEmail(
    prior?.email ?? original.activeAccountEmail ?? original.loginHint,
  );
  const account = live.accounts?.find(
    (entry) => normalizeGoogleAccountEmail(entry.email) === email,
  );
  const legacyEmail = normalizeGoogleAccountEmail(live.activeAccountEmail ?? live.loginHint);
  const current = prior ? account : live;
  const expected = prior ?? original;
  if (
    !live.enabled ||
    !current ||
    (!prior && (live.accounts?.length || legacyEmail !== email)) ||
    account?.connectedAt !== prior?.connectedAt ||
    current.refreshToken !== expected.refreshToken ||
    current.accessToken !== expected.accessToken ||
    live.clientId !== original.clientId ||
    live.clientSecret !== original.clientSecret
  )
    throw new Error(
      "The selected Google account changed while refreshing. Reconnect and review again.",
    );
  if (!account) {
    const updated = { ...live, ...patch };
    GoogleWorkspaceSettingsManager.saveSettings(updated);
    GoogleWorkspaceSettingsManager.clearCache();
    return updated;
  }
  const updated = { ...account, ...patch };
  const next = {
    ...live,
    accounts: live.accounts?.map((entry) => (entry === account ? updated : entry)),
    ...(normalizeGoogleAccountEmail(live.activeAccountEmail) === email ? patch : {}),
  };
  GoogleWorkspaceSettingsManager.saveSettings(next);
  GoogleWorkspaceSettingsManager.clearCache();
  return getGoogleWorkspaceSettingsForAccount({ ...next, activeAccountEmail: email }, email);
}

export async function refreshGoogleWorkspaceAccessToken(
  settings: GoogleWorkspaceSettingsData,
): Promise<string> {
  const key = getRefreshDedupeKey(settings);
  const existing = inFlightRefreshes.get(key);
  if (existing) return existing;

  const refreshPromise = refreshGoogleWorkspaceAccessTokenUncached(settings).finally(() => {
    inFlightRefreshes.delete(key);
  });
  inFlightRefreshes.set(key, refreshPromise);
  return refreshPromise;
}

async function refreshGoogleWorkspaceAccessTokenUncached(
  settings: GoogleWorkspaceSettingsData,
): Promise<string> {
  const effectiveSettings = getGoogleWorkspaceSettingsForAccount(settings);

  if (!effectiveSettings.refreshToken) {
    throw new Error(
      "Google Workspace refresh token not configured. Reconnect in Settings > Integrations > Google Workspace.",
    );
  }
  const clientId = effectiveSettings.clientId || getBundledGoogleWorkspaceOAuthClientId();
  if (!clientId) {
    throw new Error(
      "Google Workspace client ID not configured. Add it in Settings > Integrations > Google Workspace.",
    );
  }

  const params = new URLSearchParams({
    client_id: clientId,
    grant_type: "refresh_token",
    refresh_token: effectiveSettings.refreshToken,
  });

  if (effectiveSettings.clientSecret) {
    params.set("client_secret", effectiveSettings.clientSecret);
  }

  const response = await fetch(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  const rawText = typeof response.text === "function" ? await response.text() : "";
  const data = rawText ? parseJsonSafe(rawText) : undefined;

  if (!response.ok) {
    const oauthError = typeof data?.error === "string" ? data.error : undefined;
    const message =
      data?.error_description || oauthError || response.statusText || "Token refresh failed";
    const normalizedMessage = String(message)
      .trim()
      .replace(/[.\s]+$/u, "");
    const shouldClearBrokenTokens =
      response.status === 400 &&
      (!oauthError ||
        oauthError === "invalid_grant" ||
        oauthError === "invalid_client" ||
        oauthError === "unauthorized_client");

    if (shouldClearBrokenTokens) {
      saveRefreshResult(settings, {
        accessToken: undefined,
        refreshToken: undefined,
        tokenExpiresAt: undefined,
      });
      recentTokenCache.delete(getRefreshDedupeKey(settings));
    }

    throw Object.assign(
      new Error(`Google Workspace token refresh failed: ${normalizedMessage}. ${RECONNECT_HINT}`),
      {
        status: response.status,
        oauthError,
      },
    );
  }

  const accessToken = data?.access_token as string | undefined;
  if (!accessToken) {
    throw new Error("Google Workspace token refresh did not return an access_token");
  }

  const expiresIn = typeof data?.expires_in === "number" ? data.expires_in : undefined;
  const scopes = parseScopeList(data?.scope);
  const nextSettings = saveRefreshResult(settings, {
    accessToken,
    tokenExpiresAt: expiresIn ? Date.now() + expiresIn * 1000 : effectiveSettings.tokenExpiresAt,
    ...(data?.refresh_token ? { refreshToken: data.refresh_token } : {}),
    ...(scopes ? { scopes } : {}),
  });
  recordOAuthRefresh(refreshProofAuth(settings), refreshProofAuth(nextSettings));

  recentTokenCache.set(getRefreshDedupeKey(settings), {
    accessToken,
    expiresAt: nextSettings.tokenExpiresAt ?? 0,
  });

  return accessToken;
}

export async function getGoogleWorkspaceAccessToken(
  settings: GoogleWorkspaceSettingsData,
  beforeRefresh?: () => void | Promise<void>,
): Promise<string> {
  const effectiveSettings = getGoogleWorkspaceSettingsForAccount(settings);
  if (!hasGoogleWorkspaceTokens(settings)) {
    throw new Error(
      "Google Workspace access token not configured. Connect in Settings > Integrations > Google Workspace.",
    );
  }

  const now = Date.now();

  // Check in-memory token cache first — the settings object passed by callers
  // may be stale (captured before a previous refresh in the same sync loop).
  const cacheKey = getRefreshDedupeKey(settings);
  const cached = recentTokenCache.get(cacheKey);
  if (cached && (!cached.expiresAt || now < cached.expiresAt - TOKEN_REFRESH_BUFFER_MS)) {
    return cached.accessToken;
  }

  if (effectiveSettings.accessToken) {
    if (
      !effectiveSettings.tokenExpiresAt ||
      now < effectiveSettings.tokenExpiresAt - TOKEN_REFRESH_BUFFER_MS
    ) {
      return effectiveSettings.accessToken;
    }
  }

  if (effectiveSettings.refreshToken) {
    await beforeRefresh?.();
    return refreshGoogleWorkspaceAccessToken(settings);
  }

  throw new Error(
    "Google Workspace access token expired. Reconnect in Settings > Integrations > Google Workspace.",
  );
}
