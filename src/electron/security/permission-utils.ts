import * as path from "path";
import type {
  PermissionEffectClass,
  PermissionRule,
  PermissionRuleScope,
} from "../../shared/types";

export function normalizePermissionPath(input: string): string {
  const trimmed = String(input || "").trim();
  if (!trimmed) return "";
  return path.resolve(trimmed);
}

export function normalizeCommandPrefix(input: string): string {
  return String(input || "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Whether a shell command falls under a `command_prefix` rule. The command must be the
 * rule itself, or the rule followed by a space and more arguments that chain, pipe or
 * redirect nothing: a rule for `git status` covers `git status --short`, but not
 * `git statusx`, `git status; rm -rf x` or `git status | sh`. An exact match is always
 * covered, so a rule saved from one full command still matches that command.
 *
 * Security: this was a plain `startsWith`, which let a rule ride along with a chained
 * command and match longer program names. Rules imported from other tools
 * (agent-import) made broad prefixes common, so matching is word- and operator-aware.
 */
export function commandMatchesPrefix(command: string, prefix: string): boolean {
  if (!command || !prefix) return false;
  if (command === prefix) return true;
  if (!command.startsWith(`${prefix} `)) return false;
  const rest = command.slice(prefix.length);
  return !/[;&|`<>\n\r]|\$\(/.test(rest);
}

export function normalizeServerName(input: string): string {
  return String(input || "")
    .trim()
    .toLowerCase();
}

export function normalizePermissionScope(scope: PermissionRuleScope): PermissionRuleScope {
  return {
    ...normalizePermissionScopeTarget(scope),
    ...(scope.effectClass !== undefined ? { effectClass: scope.effectClass } : {}),
    ...(scope.http !== undefined ? { http: scope.http } : {}),
  };
}

function normalizePermissionScopeTarget(scope: PermissionRuleScope): PermissionRuleScope {
  switch (scope.kind) {
    case "domain":
      return {
        kind: "domain",
        domain: String(scope.domain || "")
          .trim()
          .toLowerCase(),
        ...(scope.toolName ? { toolName: String(scope.toolName || "").trim() } : {}),
        ...(scope.toolPrefix ? { toolPrefix: String(scope.toolPrefix || "").trim() } : {}),
      };
    case "path":
      return {
        kind: "path",
        path: normalizePermissionPath(scope.path),
        ...(scope.toolName ? { toolName: scope.toolName } : {}),
      };
    case "command_prefix":
      return {
        kind: "command_prefix",
        prefix: normalizeCommandPrefix(scope.prefix),
      };
    case "mcp_server":
      return {
        kind: "mcp_server",
        serverName: normalizeServerName(scope.serverName),
      };
    case "tool":
    default:
      return {
        kind: "tool",
        toolName: String(scope.toolName || "").trim(),
      };
  }
}

export function permissionScopeFingerprint(scope: PermissionRuleScope): string {
  const target = permissionScopeTargetFingerprint(scope);
  return scope.effectClass === undefined && scope.http === undefined
    ? target
    : JSON.stringify([
        target,
        scope.effectClass ?? null,
        scope.http?.method ?? null,
        scope.http?.hasBody ?? null,
        scope.http?.hasCustomHeaders ?? null,
        scope.http?.credentialId ?? null,
      ]);
}

function permissionScopeTargetFingerprint(scope: PermissionRuleScope): string {
  const normalized = normalizePermissionScope(scope);
  switch (normalized.kind) {
    case "domain": {
      const toolScope = [
        normalized.toolName ? `tool=${normalized.toolName}` : "",
        normalized.toolPrefix ? `prefix=${normalized.toolPrefix}` : "",
      ]
        .filter(Boolean)
        .join(",");
      return `domain:${toolScope || "*"}:${normalized.domain}`;
    }
    case "path":
      return `path:${normalized.toolName || "*"}:${normalized.path}`;
    case "command_prefix":
      return `command_prefix:${normalized.prefix}`;
    case "mcp_server":
      return `mcp_server:${normalized.serverName}`;
    case "tool":
    default:
      return `tool:${normalized.toolName}`;
  }
}

export function permissionRuleFingerprint(rule: Pick<PermissionRule, "effect" | "scope">): string {
  return `${rule.effect}:${permissionScopeFingerprint(rule.scope)}`;
}

// The approval card and "stop asking" option show this summary, so the effect class reads
// as words. "ordinary" adds nothing a person needs to know.
const EFFECT_CLASS_LABELS: Record<PermissionEffectClass, string> = {
  ordinary: "",
  network_read: "reads from the network",
  data_export: "sends data out",
  protected_credential: "uses a protected credential",
  email_send: "sends inbox drafts",
  calendar_event: "creates calendar events from emails",
};

export function summarizePermissionScope(scope: PermissionRuleScope): string {
  const target = summarizePermissionScopeTarget(scope);
  if (!scope.effectClass) return target;
  const details = [EFFECT_CLASS_LABELS[scope.effectClass] ?? scope.effectClass];
  if (scope.http) {
    details.push(
      `${scope.http.method}${scope.http.hasBody ? " with body" : " without body"}`,
      scope.http.hasCustomHeaders ? "custom headers" : "",
      scope.http.credentialId ? `credential ${scope.http.credentialId}` : "",
    );
  }
  const context = details.filter(Boolean).join(", ");
  return context ? `${target} (${context})` : target;
}

function summarizePermissionScopeTarget(scope: PermissionRuleScope): string {
  const normalized = normalizePermissionScope(scope);
  switch (normalized.kind) {
    case "domain":
      if (normalized.toolName) {
        return `${normalized.toolName} on domain ${normalized.domain}`;
      }
      if (normalized.toolPrefix) {
        return `${normalized.toolPrefix}* on domain ${normalized.domain}`;
      }
      return `domain ${normalized.domain}`;
    case "path":
      return normalized.toolName
        ? `${normalized.toolName} on path ${normalized.path}`
        : `path ${normalized.path}`;
    case "command_prefix":
      return `commands starting with "${normalized.prefix}"`;
    case "mcp_server":
      return `MCP server ${normalized.serverName}`;
    case "tool":
    default:
      return `tool ${normalized.toolName}`;
  }
}

export function getPermissionScopeSpecificity(scope: PermissionRuleScope): number {
  const normalized = normalizePermissionScope(scope);
  switch (normalized.kind) {
    case "domain":
      return (
        4500 +
        normalized.domain.length +
        (normalized.toolName ? 1000 : 0) +
        (normalized.toolPrefix ? 750 : 0)
      );
    case "path":
      return 4000 + normalized.path.length + (normalized.toolName ? 1000 : 0);
    case "command_prefix":
      return 3000 + normalized.prefix.length;
    case "mcp_server":
      return 2000 + normalized.serverName.length;
    case "tool":
    default:
      return 1000 + normalized.toolName.length;
  }
}
