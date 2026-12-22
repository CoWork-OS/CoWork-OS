import { accessSync, constants, statSync } from "node:fs";
import type { DetectionRow, IncidentCoverage } from "../../shared/incident-coverage";
import { pilotTools } from "../../shared/pilot-report";
import { auditConfiguration } from "./affected-records";
import { mcpReadReviewRoute } from "./configuration-authority";
import type { CoverageFact } from "./coverage-facts";
import { resolveMcpToolPolicy } from "./resolve-tool-policy";
import {
  MCP_REQUIRE_WRITE_RECEIPT_META_KEY,
  type MCPServerConfig,
  type MCPServerStatus,
} from "./types";

export const coverageWindow = 24 * 60 * 60 * 1000;
const routes = {
  native: "Native integration",
  shell: "Shell",
  api: "Direct API",
  browser: "Browser",
};
type Server = { config: MCPServerConfig; live?: MCPServerStatus; current: boolean };
type Native = { name: string; tool: string; enabled: boolean; bases: string[] };
type Item = Pick<DetectionRow, "integration" | "route" | "tool"> & {
  pin?: string;
  problem?: string;
  inactive?: boolean;
};

function summarize(
  { pin, problem, inactive, ...identity }: Item,
  facts: CoverageFact[],
): DetectionRow {
  const row: DetectionRow = {
    ...identity,
    calls: 0,
    checks: 0,
    triggers: 0,
    state: "gap",
    detail: "",
  };
  const reasons = new Set<string>();
  for (const f of facts) {
    row.calls += f.calls;
    if (!pin || pin !== f.pin) {
      reasons.add(
        f.pin
          ? "Earlier configuration differs. Recheck the current connection."
          : row.route === "mcp"
            ? "Missing bound comparison. Review uncertain or older calls."
            : "Calls lack a signed receipt binding.",
      );
      continue;
    }
    if (f.audit === "conflict") {
      reasons.add("Conflicting signed receipts. Investigate the producer.");
      continue;
    }
    if (f.audit === "confirmed" && !f.checks)
      reasons.add("Record identification only. Upgrade the producer to version 2.");
    if (!f.audit && row.route !== "mcp")
      reasons.add("No accepted comparison yet. Check for late or invalid receipts.");
    row.checks += f.checks;
    if (f.lastChecked) row.lastChecked = Math.max(row.lastChecked ?? 0, f.lastChecked);
    if (f.checks && f.incident) {
      row.triggers += f.triggers;
      row.incident = Math.max(row.incident ?? 0, f.incident);
    }
  }
  if (inactive) row.state = "inactive";
  else if (!problem) {
    if (!row.calls) row.state = "untested";
    else if (row.checks === row.calls) row.state = row.triggers ? "verified" : "checked";
    else if (row.checks) row.state = "partial";
  }
  row.detail =
    problem ||
    [...reasons].join(" ") ||
    (row.state === "untested"
      ? "No recent calls. Exercise the detector in an isolated workspace."
      : row.state === "verified"
        ? "An automatic pause was recorded for this operation."
        : row.state === "checked"
          ? "Comparisons recorded. No automatic pause observed."
          : "Review calls without accepted comparisons.");
  return row;
}

// Build a read-only snapshot. Never connect, collect new receipts or try a write to measure coverage.
export function buildIncidentCoverage(
  workspaceId: string,
  generatedAt: number,
  facts: CoverageFact[],
  servers: Server[],
  natives: Native[],
): IncidentCoverage {
  const history = new Map<string, Map<string, CoverageFact[]>>();
  for (const fact of facts) {
    const tools = history.get(fact.serverId) ?? new Map<string, CoverageFact[]>();
    const group = tools.get(fact.tool) ?? [];
    group.push(fact);
    tools.set(fact.tool, group);
    history.set(fact.serverId, tools);
  }
  const rows: DetectionRow[] = [];
  for (const route of Object.keys(routes) as (keyof typeof routes)[]) {
    const id = "@agent/" + route;
    const tools = history.get(id);
    const catalog = new Map((route === "native" ? natives : []).map((n) => [n.tool, n]));
    const names = new Set([
      ...(tools?.keys() ?? []),
      ...[...catalog.values()].filter((n) => n.enabled).map((n) => n.tool),
    ]);
    if (!names.size) names.add("");
    const audit = auditConfiguration(workspaceId, route);
    let issue = audit.reason;
    if (audit.directory) {
      try {
        if (!statSync(audit.directory).isDirectory())
          issue = "The receipt path must be a directory.";
        else accessSync(audit.directory, constants.R_OK | constants.X_OK);
      } catch {
        issue = "Receipt directory unavailable. Check the path and access.";
      }
    }
    for (const tool of names) {
      const native = catalog.get(tool);
      const inactive = native && !native.enabled;
      const mismatch =
        native &&
        audit.origin &&
        !native.bases.some((base) => new URL(base).origin === audit.origin);
      rows.push(
        summarize(
          {
            integration: native?.name ?? routes[route],
            route,
            tool,
            pin: audit.pin,
            inactive,
            problem: inactive
              ? "Integration disabled."
              : issue ||
                (mismatch
                  ? "The configured producer is for another destination. Check the native origin."
                  : undefined),
          },
          tools?.get(tool) ?? [],
        ),
      );
    }
    history.delete(id);
  }
  const nameCounts = new Map<string, number>();
  for (const { config } of servers)
    nameCounts.set(config.name, (nameCounts.get(config.name) ?? 0) + 1);
  for (const { config, live, current } of servers) {
    const integration =
      nameCounts.get(config.name) === 1 ? config.name : config.name + " · " + config.id;
    const tools = history.get(config.id);
    const pin = mcpReadReviewRoute(config);
    const catalog = new Map(live?.tools.map((t) => [t.name, t]));
    const names = new Set([...(tools?.keys() ?? []), ...catalog.keys()]);
    if (!names.size) names.add("");
    for (const tool of names) {
      const operation = catalog.get(tool);
      const prior = tools?.get(tool) ?? [];
      const reviewed =
        current &&
        operation &&
        resolveMcpToolPolicy({ ...operation, serverToolName: tool }, config).reviewedReadOnly;
      if (reviewed && !prior.length) continue;
      const inactive =
        !config.enabled ||
        live?.blockedByPolicy ||
        config.disabledTools?.includes(tool) ||
        reviewed;
      let problem: string | undefined;
      if (inactive)
        problem = reviewed ? "Now reviewed as read-only." : "Disabled or blocked by policy.";
      else if (live?.status !== "connected")
        problem = "Reconnect to verify the current tool catalog.";
      else if (!current) problem = "Connection changed. Reconnect before relying on coverage.";
      else if (!operation) problem = "Operation unavailable. Refresh the connector catalog.";
      else if (
        !Object.hasOwn(pilotTools, tool) ||
        operation._meta?.[MCP_REQUIRE_WRITE_RECEIPT_META_KEY] !== true
      )
        problem =
          "No supported update detector. Review read-only operations in MCP settings or monitor manually.";
      rows.push(summarize({ integration, route: "mcp", tool, pin, problem, inactive }, prior));
    }
    history.delete(config.id);
  }
  for (const tools of history.values())
    for (const [tool, prior] of tools)
      rows.push(
        summarize(
          {
            integration: "Removed connector",
            route: "mcp",
            tool,
            problem: "Connector no longer configured. Review its earlier calls.",
          },
          prior,
        ),
      );
  const order = { gap: 0, partial: 1, untested: 2, checked: 3, verified: 4, inactive: 5 };
  rows.sort(
    (a, b) =>
      order[a.state] - order[b.state] ||
      a.integration.localeCompare(b.integration) ||
      a.tool.localeCompare(b.tool),
  );
  return { generatedAt, since: generatedAt - coverageWindow, rows };
}
