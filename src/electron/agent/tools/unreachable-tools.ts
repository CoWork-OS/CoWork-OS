import type {
  ApprovalType,
  PermissionEvaluationResult,
  PermissionRule,
} from "../../../shared/types";

/**
 * Tools that can need a person's consent: the pictures always, the browser unless Full access
 * covers it. Where nobody can give it (a `cowork run`, a headless or scheduled task), every call
 * is refused, so offering them only sends the agent down a dead end. `browser_navigate` stands
 * for the whole browser family: the other browser tools have no page to act on without it.
 */
const CONSENT_TOOLS: ReadonlyArray<{ toolName: string; approvalType: ApprovalType }> = [
  { toolName: "browser_navigate", approvalType: "network_access" },
  { toolName: "analyze_image", approvalType: "data_export" },
  { toolName: "read_pdf_visual", approvalType: "data_export" },
];

/** A saved allow rule that some call to this tool could match (say, one browser domain). */
export function ruleCouldAllowTool(rule: PermissionRule, toolName: string): boolean {
  if (rule.effect !== "allow") return false;
  const { scope } = rule;
  switch (scope.kind) {
    case "tool":
      return scope.toolName === toolName;
    case "domain":
      if (scope.toolName) return scope.toolName === toolName;
      return !scope.toolPrefix || toolName.startsWith(scope.toolPrefix);
    case "path":
      return !scope.toolName || scope.toolName === toolName;
    default:
      return false;
  }
}

/**
 * The consent tools that no call can get past, asked of the same engine that decides each call.
 * `held` are the ones whose question a person is answering right now on another task's card: they
 * stay offered, and a call to one waits for that answer (picture-consent-cards.ts).
 */
export async function findUnreachableTools(host: {
  evaluate: (toolName: string, approvalType: ApprovalType) => Promise<PermissionEvaluationResult>;
  hasPossibleAllowRule: (toolName: string) => Promise<boolean>;
  consentMayArrive: (toolName: string) => boolean;
}): Promise<{ unreachable: Set<string>; held: Set<string> }> {
  const unreachable = new Set<string>();
  const held = new Set<string>();
  for (const { toolName, approvalType } of CONSENT_TOOLS) {
    // Read before the rules: an answer saved in between is then found by the next look.
    const mayArrive = host.consentMayArrive(toolName);
    const { decision } = await host.evaluate(toolName, approvalType);
    if (decision === "ask" && mayArrive) held.add(toolName);
    else if (decision !== "allow" && !(await host.hasPossibleAllowRule(toolName))) {
      unreachable.add(toolName);
    }
  }
  return { unreachable, held };
}

export function isUnreachableTool(toolName: string, unreachable: ReadonlySet<string>): boolean {
  return (
    unreachable.has(toolName) ||
    (toolName.startsWith("browser_") && unreachable.has("browser_navigate"))
  );
}
