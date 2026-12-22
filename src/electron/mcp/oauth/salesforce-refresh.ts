import { createCipheriv, randomBytes } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { salesforceOrigin } from "../../../shared/salesforce";
import { assertMcpServerNotBlocked } from "../connector-policy";
import { mcpReadReviewRoute } from "../configuration-authority";
import { MCPSettingsManager, getConnectorScriptPathForCurrentRuntime } from "../settings";
import type { MCPServerConfig } from "../types";

// Salesforce can revoke an entire grant if a rotated refresh token is reused.
const pending = new Map<string, Promise<string>>();
export async function refreshSalesforce(config: MCPServerConfig): Promise<string> {
  const route = mcpReadReviewRoute(config);
  const known = pending.get(route);
  if (known) return known;
  const exchange = exchangeSalesforce(config, route);
  pending.set(route, exchange);
  try {
    return await exchange;
  } finally {
    pending.delete(route);
  }
}

async function exchangeSalesforce(config: MCPServerConfig, route: string) {
  function current() {
    const saved = MCPSettingsManager.getServer(config.id);
    if (
      !saved ||
      saved.registryId !== "salesforce" ||
      !saved.enabled ||
      mcpReadReviewRoute(saved) !== route
    )
      throw new Error("Salesforce connection changed. Reconnect in Settings.");
    assertMcpServerNotBlocked(saved);
    return saved;
  }
  const env = current().env!;
  const login = salesforceOrigin(env.SALESFORCE_LOGIN_URL || "https://login.salesforce.com");
  const instance = salesforceOrigin(env.SALESFORCE_INSTANCE_URL);
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: env.SALESFORCE_CLIENT_ID,
    refresh_token: env.SALESFORCE_REFRESH_TOKEN,
  });
  if (env.SALESFORCE_CLIENT_SECRET) body.set("client_secret", env.SALESFORCE_CLIENT_SECRET);
  const response = await fetch(login + "/services/oauth2/token", {
    method: "POST",
    redirect: "error",
    body,
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("Salesforce refresh failed. Sign in again.");
  const data = (await response.json()) as Record<string, unknown>;
  if (
    typeof data.access_token !== "string" ||
    !data.access_token ||
    (data.instance_url !== undefined && data.instance_url !== instance) ||
    (data.refresh_token !== undefined &&
      (typeof data.refresh_token !== "string" || !data.refresh_token))
  )
    throw new Error("Unexpected Salesforce refresh response. Sign in again.");
  const next = {
    ...env,
    SALESFORCE_ACCESS_TOKEN: data.access_token,
    SALESFORCE_REFRESH_TOKEN:
      typeof data.refresh_token === "string" ? data.refresh_token : env.SALESFORCE_REFRESH_TOKEN,
  };
  if (!MCPSettingsManager.updateServer(current().id, { env: next }))
    throw new Error("Could not save refreshed Salesforce authorization.");
  return data.access_token;
}

// Only the bundled process gets this channel. No credentials enter JSON-RPC, renderer
// messages, or tool results. The per-launch key seals the short-lived access token.
export function salesforceChannel(config: MCPServerConfig, env: NodeJS.ProcessEnv) {
  delete env.COWORK_SF_CHANNEL;
  if (
    config.registryId !== "salesforce" ||
    !config.env?.SALESFORCE_REFRESH_TOKEN ||
    !config.env.SALESFORCE_CLIENT_ID ||
    config.command !== process.execPath ||
    config.args?.length !== 1 ||
    config.args[0] !== getConnectorScriptPathForCurrentRuntime("salesforce-mcp")
  )
    return;
  const key = randomBytes(32);
  env.COWORK_SF_CHANNEL = key.toString("base64");
  delete env.SALESFORCE_REFRESH_TOKEN;
  delete env.SALESFORCE_CLIENT_SECRET;
  let admitted = config;
  return (child: ChildProcess) => {
    let busy = false;
    child.on("message", async (message) => {
      if (message !== "salesforce.refresh" || busy) return;
      busy = true;
      let reply = "";
      try {
        const access = await refreshSalesforce(admitted);
        const saved = MCPSettingsManager.getServer(config.id);
        if (saved?.env?.SALESFORCE_ACCESS_TOKEN === access) {
          admitted = saved;
          const iv = randomBytes(12);
          const cipher = createCipheriv("aes-256-gcm", key, iv);
          const ciphertext = Buffer.concat([cipher.update(access, "utf8"), cipher.final()]);
          reply = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
        }
      } catch {
        // Never send provider errors or token responses across the connector boundary.
      } finally {
        busy = false;
        if (child.connected) child.send({ salesforceAccess: reply }, () => {});
      }
    });
  };
}
