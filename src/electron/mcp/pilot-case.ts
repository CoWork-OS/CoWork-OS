import { createHash } from "node:crypto";
import { pilotTools, type PilotTool } from "../../shared/pilot-report";
import type { MCPServerConfig } from "./types";

function endpoint(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return;
  }
}

// Never use authorization headers, display names, task ids, mutable fields, receipt
// timestamps or customer confirmation references as a record identity.
function account(tool: PilotTool, server: MCPServerConfig) {
  const env = server.env ?? {};
  const configured = env.COWORK_PILOT_ACCOUNT_ID?.trim();
  if (configured) return ["account", configured];
  const hosted = () => {
    switch (tool) {
      case "salesforce.update_record":
        return env.SALESFORCE_INSTANCE_URL;
      case "jira.update_issue":
        return env.JIRA_BASE_URL;
      case "servicenow.update_record":
        return (
          env.SERVICENOW_INSTANCE_URL ||
          (env.SERVICENOW_INSTANCE && "https://" + env.SERVICENOW_INSTANCE + ".service-now.com")
        );
      case "zendesk.update_ticket":
        return (
          env.ZENDESK_BASE_URL ||
          (env.ZENDESK_SUBDOMAIN && "https://" + env.ZENDESK_SUBDOMAIN + ".zendesk.com")
        );
    }
  };
  if (tool === "hubspot.update_object" && env.HUBSPOT_PORTAL_ID?.trim())
    return ["portal", env.HUBSPOT_PORTAL_ID.trim()];
  const tenant = server.transport === "stdio" ? endpoint(hosted()) : undefined;
  // HubSpot's public API and remote MCP gateways can serve multiple tenants.
  return tenant ? ["tenant", tenant] : ["connection", server.id, endpoint(server.url)];
}

function record(tool: PilotTool, data: Record<string, unknown>): [string, string] | undefined {
  const id = tool === "servicenow.update_record" ? data.sysId : data.id;
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,255}$/.test(id)) return;
  const object = (key: string) =>
    typeof data[key] === "string" && /^[a-zA-Z0-9_-]{1,255}$/.test(data[key])
      ? data[key].toLowerCase()
      : undefined;
  const number = id.replace(/^0+(?=\d+$)/, "");
  switch (tool) {
    case "salesforce.update_record": {
      const type = object("object");
      if (!type || !/^[a-zA-Z0-9]{1,18}$/.test(id)) return;
      // Preserve the case-sensitive 15-character identity. The optional suffix
      // encodes casing, allowing case-folded 18-character ids to be restored.
      if (id.length !== 18) return [type, id];
      const bits = Array.from(id.slice(15).toUpperCase(), (ch) =>
        "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345".indexOf(ch),
      );
      if (bits.includes(-1)) return;
      return [
        type,
        Array.from(id.slice(0, 15), (ch, i) =>
          bits[Math.floor(i / 5)] & (1 << (i % 5)) ? ch.toUpperCase() : ch.toLowerCase(),
        ).join(""),
      ];
    }
    case "jira.update_issue":
      return ["issue", /^\d+$/.test(id) ? number : id.toUpperCase()];
    case "servicenow.update_record": {
      const table = object("table");
      if (table && /^[a-f0-9]{32}$/i.test(id)) return [table, id.toLowerCase()];
      return;
    }
    case "hubspot.update_object": {
      const type = object("objectType");
      if (!type) return;
      const aliases: Record<string, string> = {
        ticket: "tickets",
        "0-5": "tickets",
        contact: "contacts",
        "0-1": "contacts",
        company: "companies",
        "0-2": "companies",
        deal: "deals",
        "0-3": "deals",
      };
      return [Object.hasOwn(aliases, type) ? aliases[type] : type, /^\d+$/.test(id) ? number : id];
    }
    case "zendesk.update_ticket":
      if (/^\d{1,32}$/.test(id)) return ["ticket", number];
  }
}

export function pilotCaseKey(
  workspaceId: string,
  server: MCPServerConfig | undefined,
  name: string,
  input: unknown,
): string | undefined {
  if (
    !workspaceId ||
    !server?.id ||
    !Object.hasOwn(pilotTools, name) ||
    !input ||
    typeof input !== "object"
  )
    return;
  const tool = name as PilotTool;
  const target = record(tool, input as Record<string, unknown>);
  if (!target) return;
  return createHash("sha256")
    .update(JSON.stringify(["pilot-case.v1", workspaceId, tool, account(tool, server), ...target]))
    .digest("hex");
}
