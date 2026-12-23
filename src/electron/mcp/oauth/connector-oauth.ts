import { salesforceOrigin } from "../../../shared/salesforce";
import http from "http";
import { randomBytes, createHash } from "crypto";
import { URL } from "url";
import {
  GMAIL_DEFAULT_SCOPES,
  getMissingGoogleWorkspaceScopes,
  GOOGLE_WORKSPACE_DEFAULT_SCOPES,
  mergeGoogleWorkspaceScopes,
} from "../../../shared/google-workspace";
import { startMicrosoftEmailOAuth } from "../../utils/microsoft-email-oauth";

function sanitizeOAuthError(text: string): string {
  return text
    .replace(
      /("(?:client_secret|code|access_token|refresh_token|code_verifier)":\s*")([^"]+)(")/gi,
      "$1[REDACTED]$3",
    )
    .replace(/[?&](code|client_secret|token)=[^&\s"]+/gi, (m, key) => `${m[0]}${key}=[REDACTED]`)
    .slice(0, 500);
}

export type ConnectorOAuthProvider =
  | "box"
  | "salesforce"
  | "jira"
  | "hubspot"
  | "zendesk"
  | "google-calendar"
  | "google-drive"
  | "gmail"
  | "google-workspace"
  | "docusign"
  | "outreach"
  | "slack"
  | "microsoft-email";

export interface ConnectorOAuthRequest {
  provider: ConnectorOAuthProvider;
  clientId: string;
  clientSecret?: string;
  scopes?: string[];
  loginUrl?: string; // Salesforce only
  subdomain?: string; // Zendesk only
  teamDomain?: string; // Slack only
  tenant?: string; // Microsoft email only
  loginHint?: string; // Google / Microsoft email
  prompt?: "select_account" | "consent"; // Microsoft email only
}

export interface JiraResource {
  id: string;
  name: string;
  url: string;
  scopes?: string[];
}

export interface ConnectorOAuthResult {
  provider: ConnectorOAuthProvider;
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
  tokenType?: string;
  scopes?: string[];
  instanceUrl?: string; // Salesforce
  resources?: JiraResource[]; // Jira
}

const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000;
const OAUTH_CALLBACK_PORT = 18765;

function getElectronShell(): Any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    // oxlint-disable-next-line typescript/no-require-imports
    const electron = require("electron") as Any;
    const shell = electron?.shell;
    if (shell?.openExternal) return shell;
  } catch {
    // Not running under Electron.
  }
  return null;
}

async function openExternalUrl(url: string): Promise<void> {
  const shell = getElectronShell();
  if (!shell?.openExternal) {
    throw new Error("Electron shell is unavailable outside the Electron runtime");
  }
  await shell.openExternal(url);
}

export async function startConnectorOAuth(
  request: ConnectorOAuthRequest,
): Promise<ConnectorOAuthResult> {
  switch (request.provider) {
    case "box":
      return startBoxOAuth(request);
    case "salesforce":
      return startSalesforceOAuth(request);
    case "jira":
      return startJiraOAuth(request);
    case "hubspot":
      return startHubSpotOAuth(request);
    case "zendesk":
      return startZendeskOAuth(request);
    case "google-calendar":
    case "google-drive":
    case "gmail":
    case "google-workspace":
      return startGoogleOAuth(request);
    case "docusign":
      return startDocusignOAuth(request);
    case "outreach":
      return startOutreachOAuth(request);
    case "slack":
      return startSlackOAuth(request);
    case "microsoft-email":
      return startMicrosoftEmailConnectorOAuth(request);
    default:
      throw new Error(`Unsupported OAuth provider: ${request.provider}`);
  }
}

async function startMicrosoftEmailConnectorOAuth(
  request: ConnectorOAuthRequest,
): Promise<ConnectorOAuthResult> {
  if (!request.clientId) {
    throw new Error("Microsoft email OAuth requires a client ID");
  }

  const result = await startMicrosoftEmailOAuth({
    clientId: request.clientId,
    clientSecret: request.clientSecret,
    tenant: request.tenant,
    scopes: request.scopes,
    loginHint: request.loginHint,
    prompt: request.prompt,
  });

  return {
    provider: "microsoft-email",
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    expiresIn: result.expiresIn,
    tokenType: result.tokenType,
    scopes: result.scopes,
  };
}

function createCodeVerifier(): string {
  return base64Url(randomBytes(32));
}

function createCodeChallenge(verifier: string): string {
  const hash = createHash("sha256").update(verifier).digest();
  return base64Url(hash);
}

function base64Url(buffer: Buffer): string {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function startOAuthCallbackServer(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<{
  redirectUri: string;
  state: string;
  waitForCode: () => Promise<{ code: string; state: string }>;
  close: () => void;
}> {
  const state = base64Url(randomBytes(16));

  return new Promise((resolve, reject) => {
    const server = http.createServer();

    let resolveCode: (value: { code: string; state: string }) => void = () => {};
    let rejectCode: (error: Error) => void = () => {};

    const codePromise = new Promise<{ code: string; state: string }>(
      (innerResolve, innerReject) => {
        resolveCode = innerResolve;
        rejectCode = innerReject;
      },
    );

    const timeout = setTimeout(() => {
      server.close();
      rejectCode(new Error("OAuth timed out. Please try again."));
    }, timeoutMs);

    server.on("request", (req, res) => {
      if (!req.url) {
        res.writeHead(400);
        res.end("Invalid request");
        return;
      }

      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname !== "/oauth/callback") {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const code = url.searchParams.get("code");
      const returnedState = url.searchParams.get("state");
      const error = url.searchParams.get("error");

      const valid = !error && code && returnedState === state;
      res.writeHead(valid ? 200 : 400, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      });
      res.end(`<!DOCTYPE html><html><body style="font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Segoe UI', system-ui, sans-serif; padding: 24px;">
        <h2>${valid ? "Sign-in response received" : "Sign-in failed"}</h2>
        <p>Return to CoWork OS to check the connection. You can close this window.</p>
      </body></html>`);

      clearTimeout(timeout);
      server.close();

      if (error) {
        rejectCode(
          new Error(
            error === "access_denied"
              ? "Authorization declined."
              : "Authorization failed. Try signing in again.",
          ),
        );
        return;
      }

      if (!code || !returnedState) {
        rejectCode(new Error("Missing OAuth code or state"));
        return;
      }

      if (returnedState !== state) {
        rejectCode(new Error("OAuth state mismatch"));
        return;
      }

      resolveCode({ code, state: returnedState });
    });

    server.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timeout);
      const portMessage =
        error.code === "EADDRINUSE"
          ? `Port ${OAUTH_CALLBACK_PORT} is already in use. Close the conflicting app and try again.`
          : error.message;
      reject(new Error(`OAuth callback server failed: ${portMessage}`));
    });

    server.listen(OAUTH_CALLBACK_PORT, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        clearTimeout(timeout);
        server.close();
        reject(new Error("Failed to start OAuth callback server"));
        return;
      }

      const redirectUri = `http://127.0.0.1:${address.port}/oauth/callback`;
      resolve({
        redirectUri,
        state,
        waitForCode: () => codePromise,
        close: () => {
          clearTimeout(timeout);
          if (server.listening) server.close();
        },
      });
    });
  });
}

export async function startSalesforceOAuth(
  request: ConnectorOAuthRequest,
  openUrl: (url: string) => Promise<void> = openExternalUrl,
): Promise<ConnectorOAuthResult> {
  const loginUrl = salesforceOrigin(request.loginUrl || "https://login.salesforce.com");

  if (!request.clientId) {
    throw new Error("Salesforce OAuth requires a client ID");
  }

  const scope =
    request.scopes && request.scopes.length > 0 ? request.scopes.join(" ") : "api refresh_token";

  // Keep the verifier local to this authorization attempt, including on retries.
  const verifier = createCodeVerifier();
  const { waitForCode, state, close } = await startOAuthCallbackServer();
  // Salesforce allows HTTP for localhost but rejects numeric loopback in new client apps.
  // Keep the listener bound to IPv4 loopback only.
  const redirectUri = `http://localhost:${OAUTH_CALLBACK_PORT}/oauth/callback`;

  const authUrl = new URL(`${loginUrl.replace(/\/$/, "")}/services/oauth2/authorize`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", request.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("state", state);

  authUrl.searchParams.set("code_challenge", createCodeChallenge(verifier));
  authUrl.searchParams.set("code_challenge_method", "S256");

  const [{ code }] = await Promise.all([waitForCode(), openUrl(authUrl.toString())]).finally(close);

  const tokenUrl = `${loginUrl.replace(/\/$/, "")}/services/oauth2/token`;
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    code_verifier: verifier,
    code,
    client_id: request.clientId,
    redirect_uri: redirectUri,
  });
  if (request.clientSecret) params.set("client_secret", request.clientSecret);

  const tokenResponse = await fetch(tokenUrl, {
    redirect: "error",
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  if (!tokenResponse.ok) {
    // A provider error can echo form values. Never forward the exchange body to the renderer.
    const failure: unknown = await tokenResponse.json().catch(() => null);
    const reason =
      failure !== null &&
      typeof failure === "object" &&
      "error" in failure &&
      typeof failure.error === "string" &&
      /^(invalid_grant|invalid_client|invalid_scope|invalid_request|unauthorized_client|access_denied)$/.test(
        failure.error,
      )
        ? " (" + failure.error + ")"
        : "";
    throw new Error(
      `Salesforce OAuth failed with HTTP ${tokenResponse.status}${reason}. Check the client settings and authorize again.`,
    );
  }

  const tokenData = (await tokenResponse.json()) as {
    access_token?: string;
    refresh_token?: string;
    instance_url?: string;
    token_type?: string;
  };
  if (!tokenData.access_token) {
    throw new Error("Salesforce OAuth did not return an access_token");
  }

  return {
    provider: "salesforce",
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    instanceUrl: salesforceOrigin(tokenData.instance_url || ""),
    tokenType: tokenData.token_type,
  };
}

async function startBoxOAuth(request: ConnectorOAuthRequest): Promise<ConnectorOAuthResult> {
  if (!request.clientId) {
    throw new Error("Box OAuth requires a client ID");
  }
  if (!request.clientSecret) {
    throw new Error("Box OAuth requires a client secret");
  }

  const requestedScopes =
    request.scopes && request.scopes.length > 0
      ? request.scopes
      : ["root_readwrite", "ai.readwrite"];
  const scope = requestedScopes.join(" ");
  const { redirectUri, waitForCode, state } = await startOAuthCallbackServer();

  const authUrl = new URL("https://account.box.com/api/oauth2/authorize");
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", request.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("state", state);

  await openExternalUrl(authUrl.toString());

  const { code } = await waitForCode();
  const tokenResponse = await fetch("https://api.box.com/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: request.clientId,
      client_secret: request.clientSecret,
      redirect_uri: redirectUri,
    }).toString(),
  });

  if (!tokenResponse.ok) {
    const text = await tokenResponse.text();
    throw new Error(`Box OAuth failed: ${sanitizeOAuthError(text)}`);
  }

  const tokenData = (await tokenResponse.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
  };
  if (!tokenData.access_token) {
    throw new Error("Box OAuth did not return an access_token");
  }

  return {
    provider: "box",
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresIn: tokenData.expires_in,
    tokenType: tokenData.token_type,
    scopes: requestedScopes,
  };
}

async function startJiraOAuth(request: ConnectorOAuthRequest): Promise<ConnectorOAuthResult> {
  if (!request.clientId) {
    throw new Error("Jira OAuth requires a client ID");
  }
  if (!request.clientSecret) {
    throw new Error("Jira OAuth requires a client secret");
  }

  const scope =
    request.scopes && request.scopes.length > 0
      ? request.scopes.join(" ")
      : "read:jira-user read:jira-work write:jira-work offline_access";

  const { redirectUri, waitForCode, state } = await startOAuthCallbackServer();

  const codeVerifier = createCodeVerifier();
  const codeChallenge = createCodeChallenge(codeVerifier);

  const authUrl = new URL("https://auth.atlassian.com/authorize");
  authUrl.searchParams.set("audience", "api.atlassian.com");
  authUrl.searchParams.set("client_id", request.clientId);
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  await openExternalUrl(authUrl.toString());

  const { code } = await waitForCode();

  const tokenResponse = await fetch("https://auth.atlassian.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: request.clientId,
      client_secret: request.clientSecret,
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }),
  });

  if (!tokenResponse.ok) {
    const text = await tokenResponse.text();
    throw new Error(`Jira OAuth failed: ${sanitizeOAuthError(text)}`);
  }

  const tokenData = (await tokenResponse.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
  };
  if (!tokenData.access_token) {
    throw new Error("Jira OAuth did not return an access_token");
  }

  const resourcesResponse = await fetch(
    "https://api.atlassian.com/oauth/token/accessible-resources",
    {
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: "application/json",
      },
    },
  );

  if (!resourcesResponse.ok) {
    const text = await resourcesResponse.text();
    throw new Error(`Jira OAuth resources fetch failed: ${text}`);
  }

  const resourcesData = await resourcesResponse.json();
  const resources: JiraResource[] = Array.isArray(resourcesData)
    ? resourcesData.map((resource) => ({
        id: resource.id,
        name: resource.name,
        url: resource.url,
        scopes: resource.scopes,
      }))
    : [];

  return {
    provider: "jira",
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresIn: tokenData.expires_in,
    tokenType: tokenData.token_type,
    resources,
  };
}

async function startHubSpotOAuth(request: ConnectorOAuthRequest): Promise<ConnectorOAuthResult> {
  if (!request.clientId) {
    throw new Error("HubSpot OAuth requires a client ID");
  }
  if (!request.clientSecret) {
    throw new Error("HubSpot OAuth requires a client secret");
  }

  const scope =
    request.scopes && request.scopes.length > 0
      ? request.scopes.join(" ")
      : "crm.objects.contacts.read crm.objects.contacts.write crm.objects.companies.read crm.objects.companies.write crm.objects.deals.read crm.objects.deals.write";

  const { redirectUri, waitForCode, state } = await startOAuthCallbackServer();

  const authUrl = new URL("https://app.hubspot.com/oauth/authorize");
  authUrl.searchParams.set("client_id", request.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("state", state);

  await openExternalUrl(authUrl.toString());

  const { code } = await waitForCode();

  const params = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: request.clientId,
    client_secret: request.clientSecret,
    redirect_uri: redirectUri,
    code,
  });

  const tokenResponse = await fetch("https://api.hubapi.com/oauth/v1/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  if (!tokenResponse.ok) {
    const text = await tokenResponse.text();
    throw new Error(`HubSpot OAuth failed: ${sanitizeOAuthError(text)}`);
  }

  const tokenData = (await tokenResponse.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
  };
  if (!tokenData.access_token) {
    throw new Error("HubSpot OAuth did not return an access_token");
  }

  return {
    provider: "hubspot",
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresIn: tokenData.expires_in,
    tokenType: tokenData.token_type,
  };
}

async function startZendeskOAuth(request: ConnectorOAuthRequest): Promise<ConnectorOAuthResult> {
  if (!request.clientId) {
    throw new Error("Zendesk OAuth requires a client ID");
  }
  if (!request.clientSecret) {
    throw new Error("Zendesk OAuth requires a client secret");
  }
  if (!request.subdomain) {
    throw new Error("Zendesk OAuth requires a subdomain");
  }

  const scope =
    request.scopes && request.scopes.length > 0 ? request.scopes.join(" ") : "read write";

  const baseUrl = `https://${request.subdomain}.zendesk.com`;
  const { redirectUri, waitForCode, state } = await startOAuthCallbackServer();

  const authUrl = new URL(`${baseUrl}/oauth/authorizations/new`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", request.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("state", state);

  await openExternalUrl(authUrl.toString());

  const { code } = await waitForCode();

  const tokenResponse = await fetch(`${baseUrl}/oauth/tokens`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      code,
      client_id: request.clientId,
      client_secret: request.clientSecret,
      redirect_uri: redirectUri,
    }),
  });

  if (!tokenResponse.ok) {
    const text = await tokenResponse.text();
    throw new Error(`Zendesk OAuth failed: ${sanitizeOAuthError(text)}`);
  }

  const tokenData = (await tokenResponse.json()) as {
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    expires_in?: number;
  };
  if (!tokenData.access_token) {
    throw new Error("Zendesk OAuth did not return an access_token");
  }

  return {
    provider: "zendesk",
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    tokenType: tokenData.token_type,
    expiresIn: tokenData.expires_in,
  };
}

// --- Google OAuth (Calendar, Drive, Gmail, full Workspace) ---

const GOOGLE_SCOPES_MAP: Record<string, string> = {
  "google-calendar":
    "https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/calendar.events",
  "google-drive":
    "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",
  gmail: GMAIL_DEFAULT_SCOPES.join(" "),
  // Full Google Workspace: covers Sheets, Docs, Slides, Tasks, Chat, Drive, Gmail, Calendar in one OAuth consent
  "google-workspace": GOOGLE_WORKSPACE_DEFAULT_SCOPES.join(" "),
};

async function startGoogleOAuth(request: ConnectorOAuthRequest): Promise<ConnectorOAuthResult> {
  if (!request.clientId) {
    throw new Error("Google OAuth requires a client ID");
  }
  if (!request.clientSecret) {
    throw new Error("Google OAuth requires a client secret");
  }

  const defaultScope = GOOGLE_SCOPES_MAP[request.provider] || GOOGLE_SCOPES_MAP["gmail"];
  const requestedScopes =
    request.provider === "google-workspace"
      ? mergeGoogleWorkspaceScopes(request.scopes)
      : request.scopes;
  const scope =
    requestedScopes && requestedScopes.length > 0 ? requestedScopes.join(" ") : defaultScope;

  const { redirectUri, waitForCode, state } = await startOAuthCallbackServer();

  const codeVerifier = createCodeVerifier();
  const codeChallenge = createCodeChallenge(codeVerifier);

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", request.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  await openExternalUrl(authUrl.toString());

  const { code } = await waitForCode();

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: request.clientId,
      client_secret: request.clientSecret,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }).toString(),
  });

  if (!tokenResponse.ok) {
    const text = await tokenResponse.text();
    throw new Error(`Google OAuth failed: ${sanitizeOAuthError(text)}`);
  }

  const tokenData = (await tokenResponse.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
    scope?: string;
  };
  if (!tokenData.access_token) {
    throw new Error("Google OAuth did not return an access_token");
  }
  const grantedScopes =
    typeof tokenData.scope === "string"
      ? tokenData.scope
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : scope
          .split(/\s+/)
          .map((s) => s.trim())
          .filter(Boolean);
  if (request.provider === "google-workspace") {
    const missingScopes = getMissingGoogleWorkspaceScopes(grantedScopes);
    if (missingScopes.length > 0) {
      throw new Error(`Google OAuth did not grant required scopes: ${missingScopes.join(", ")}`);
    }
  }

  return {
    provider: request.provider,
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresIn: tokenData.expires_in,
    tokenType: tokenData.token_type,
    scopes: grantedScopes,
  };
}

// --- DocuSign OAuth ---

async function startDocusignOAuth(request: ConnectorOAuthRequest): Promise<ConnectorOAuthResult> {
  if (!request.clientId) {
    throw new Error("DocuSign OAuth requires a client ID");
  }
  if (!request.clientSecret) {
    throw new Error("DocuSign OAuth requires a client secret");
  }

  const scope =
    request.scopes && request.scopes.length > 0 ? request.scopes.join(" ") : "signature";

  const baseUrl = request.loginUrl || "https://account-d.docusign.com";
  const { redirectUri, waitForCode, state } = await startOAuthCallbackServer();

  const authUrl = new URL(`${baseUrl}/oauth/auth`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("client_id", request.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);

  await openExternalUrl(authUrl.toString());

  const { code } = await waitForCode();

  const credentials = Buffer.from(`${request.clientId}:${request.clientSecret}`).toString("base64");
  const tokenResponse = await fetch(`${baseUrl}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${credentials}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    }).toString(),
  });

  if (!tokenResponse.ok) {
    const text = await tokenResponse.text();
    throw new Error(`DocuSign OAuth failed: ${sanitizeOAuthError(text)}`);
  }

  const tokenData = (await tokenResponse.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
  };
  if (!tokenData.access_token) {
    throw new Error("DocuSign OAuth did not return an access_token");
  }

  return {
    provider: "docusign",
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresIn: tokenData.expires_in,
    tokenType: tokenData.token_type,
  };
}

// --- Outreach OAuth ---

async function startOutreachOAuth(request: ConnectorOAuthRequest): Promise<ConnectorOAuthResult> {
  if (!request.clientId) {
    throw new Error("Outreach OAuth requires a client ID");
  }
  if (!request.clientSecret) {
    throw new Error("Outreach OAuth requires a client secret");
  }

  const scope =
    request.scopes && request.scopes.length > 0
      ? request.scopes.join(" ")
      : "users.all prospects.all accounts.all";

  const { redirectUri, waitForCode, state } = await startOAuthCallbackServer();

  const authUrl = new URL("https://api.outreach.io/api/v2/oauth/authorize");
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", request.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("state", state);

  await openExternalUrl(authUrl.toString());

  const { code } = await waitForCode();

  const tokenResponse = await fetch("https://api.outreach.io/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: request.clientId,
      client_secret: request.clientSecret,
      redirect_uri: redirectUri,
    }).toString(),
  });

  if (!tokenResponse.ok) {
    const text = await tokenResponse.text();
    throw new Error(`Outreach OAuth failed: ${sanitizeOAuthError(text)}`);
  }

  const tokenData = (await tokenResponse.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
  };
  if (!tokenData.access_token) {
    throw new Error("Outreach OAuth did not return an access_token");
  }

  return {
    provider: "outreach",
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    expiresIn: tokenData.expires_in,
    tokenType: tokenData.token_type,
  };
}

// --- Slack OAuth ---

async function startSlackOAuth(request: ConnectorOAuthRequest): Promise<ConnectorOAuthResult> {
  if (!request.clientId) {
    throw new Error("Slack OAuth requires a client ID");
  }
  if (!request.clientSecret) {
    throw new Error("Slack OAuth requires a client secret");
  }

  const scope =
    request.scopes && request.scopes.length > 0
      ? request.scopes.join(",")
      : "channels:read,channels:history,chat:write,users:read";

  const { redirectUri, waitForCode, state } = await startOAuthCallbackServer();

  const authUrl = new URL("https://slack.com/oauth/v2/authorize");
  authUrl.searchParams.set("client_id", request.clientId);
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);
  if (request.teamDomain) {
    authUrl.searchParams.set("team", request.teamDomain);
  }

  await openExternalUrl(authUrl.toString());

  const { code } = await waitForCode();

  const tokenResponse = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: request.clientId,
      client_secret: request.clientSecret,
      redirect_uri: redirectUri,
    }).toString(),
  });

  if (!tokenResponse.ok) {
    const text = await tokenResponse.text();
    throw new Error(`Slack OAuth failed: ${sanitizeOAuthError(text)}`);
  }

  const tokenData = (await tokenResponse.json()) as {
    ok?: boolean;
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    error?: string;
    authed_user?: { access_token?: string };
  };

  if (!tokenData.ok || !tokenData.access_token) {
    throw new Error(`Slack OAuth failed: ${tokenData.error || "No access token returned"}`);
  }

  return {
    provider: "slack",
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token,
    tokenType: tokenData.token_type,
  };
}
