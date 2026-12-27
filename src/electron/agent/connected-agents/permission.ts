/**
 * Answers an agent's permission requests. The task has Full access, so CoWork's permission rules
 * usually decide: hard limits are refused, a rule that denies or asks is kept, and the rest goes
 * ahead. What CoWork can't recognize always goes to the person. Every answer is for one action:
 * an "always allow" of the agent is never given, because CoWork would no longer be asked.
 */
import type { ApprovalType, Workspace } from "../../../shared/types";
import { MAX_APPROVAL_PREVIEW_LENGTH } from "../../../shared/approval-draft-presentation";
import { GuardrailManager } from "../../guardrails/guardrail-manager";
import { evaluateWorkspaceFilesystemAccess } from "../../security/access-profile-paths";
import { absoluteTarget, credentialStoreUnder, NobodyAnswered } from "../claude-code/permission";
import { redactForHistory } from "../claude-code/process";
import { isRecord, text, type RpcParams } from "./rpc";
import { MAX_PATHS, shortPath, type AgentToolCall } from "./tool-calls";

export interface AgentQuestion {
  type: ApprovalType;
  description: string;
  details: Record<string, unknown>;
  /** CoWork can't tell what it does, so no rule may answer for the person. */
  unrecognized?: boolean;
}

export interface AgentPermissionDeps {
  name: string;
  workspace: Workspace;
  signal: AbortSignal;
  /** Anything but a clear yes is false. Throws NobodyAnswered when the time ran out. */
  ask: (question: AgentQuestion) => Promise<boolean>;
}

export type AgentVerdict = { allow: true } | { allow: false; reason: string };

const YES: AgentVerdict = { allow: true };
const no = (reason: string): AgentVerdict => ({ allow: false, reason });
const NOT_APPROVED = no("it was not approved");
const ASKED_FOR = { externalApprovalGranted: true } as const;

async function decideCommand(
  call: AgentToolCall,
  deps: AgentPermissionDeps,
): Promise<AgentVerdict> {
  const { command } = call;
  if (GuardrailManager.isCommandBlocked(command).blocked) {
    return no("the command is on CoWork's blocked list");
  }
  const root = deps.workspace.path;
  const cwd = absoluteTarget(call.folder, root) ?? root;
  const approved = await deps.ask({
    type: "run_command",
    description: `${deps.name} wants to run a command outside CoWork's sandbox.`,
    details: {
      tool: "run_command",
      command,
      cwd,
      params: { command, cwd },
      approvalPreview: {
        label: "Command",
        text: command,
        purpose: text(call.input.description) || (call.title === command ? "" : call.title),
      },
    },
  });
  return approved ? YES : NOT_APPROVED;
}

async function decideFiles(call: AgentToolCall, deps: AgentPermissionDeps): Promise<AgentVerdict> {
  if (call.paths.length > MAX_PATHS) return no("it names too many files at once");
  const root = deps.workspace.path;
  const reads = call.kind === "read" || call.kind === "search";
  const evaluate = () =>
    call.paths.map((raw) => {
      const target = absoluteTarget(raw, root);
      return {
        raw,
        access:
          target &&
          evaluateWorkspaceFilesystemAccess(
            deps.workspace,
            target,
            reads ? "read" : "write",
            ASKED_FOR,
          ),
      };
    });
  const before = evaluate();
  for (const { raw, access } of before) {
    if (!access || access.decision !== "allow") return no(`CoWork does not allow access to ${raw}`);
    const store = call.kind === "search" ? credentialStoreUnder(access.path) : undefined;
    if (store) return no(`${store} holds credentials`);
  }
  const places = before.flatMap(({ access }) => (access ? [access] : []));
  const outside = places.filter((access) => access.reason !== "workspace_path");
  if (reads && outside.length === 0) return YES;

  const verb = reads
    ? "read"
    : call.kind === "delete"
      ? "delete"
      : call.kind === "move"
        ? "move"
        : call.changes.length > 0 && call.changes.every((change) => !change.before)
          ? "write"
          : "change";
  const main = (outside[0] ?? places[0]).path;
  const more = places.length > 1 ? ` and ${places.length - 1} more` : "";
  const changes = call.changes
    .map(({ path: file, before: old, after }) =>
      !old ? `${file}\n\n${after}` : `${file}\n\n- ${old}\n+ ${after}`,
    )
    .join("\n\n");
  const approved = await deps.ask({
    type:
      outside.length > 0
        ? "external_file_access"
        : verb === "delete"
          ? "delete_file"
          : "workspace_write",
    description: `${deps.name} wants to ${verb} ${shortPath(main, root)}${more}${outside.length > 0 ? ", outside this workspace" : ""}.`,
    details: {
      tool: reads ? "read_file" : verb === "delete" ? "delete_file" : "edit_file",
      path: main,
      operation: reads ? "read" : verb === "delete" ? "delete" : "write",
      params: { path: main },
      approvalPreview: {
        label: changes ? "Change" : "Path",
        text: changes || places.map((access) => access.path).join("\n"),
      },
    },
  });
  if (!approved) return NOT_APPROVED;
  // A link swapped in while the card was open would lead somewhere else.
  const same = evaluate().every(
    ({ access }, index) =>
      access &&
      access.decision === "allow" &&
      access.path === places[index].path &&
      access.reason === places[index].reason,
  );
  return same ? YES : no("the file's location changed meanwhile");
}

async function decideWeb(call: AgentToolCall, deps: AgentPermissionDeps): Promise<AgentVerdict> {
  if (!GuardrailManager.isDomainAllowed(call.url)) {
    return no("CoWork's network settings do not allow this address");
  }
  const approved = await deps.ask({
    type: "network_access",
    description: `${deps.name} wants to open a web page.`,
    details: {
      tool: "web_fetch",
      url: call.url,
      params: { url: call.url },
      approvalPreview: { label: "Address", text: call.url },
    },
  });
  return approved ? YES : NOT_APPROVED;
}

async function decideUnknown(
  call: AgentToolCall,
  deps: AgentPermissionDeps,
): Promise<AgentVerdict> {
  const input = Object.keys(call.input).length > 0 ? JSON.stringify(call.input, null, 2) : "";
  const full = [call.title, input].filter(Boolean).join("\n\n");
  if (!full) return no("it did not say what it wants to do");
  const shown = redactForHistory(full, MAX_APPROVAL_PREVIEW_LENGTH);
  if (full.length > MAX_APPROVAL_PREVIEW_LENGTH) return no("the request is too long to review");
  const approved = await deps.ask({
    type: "external_service",
    description: `${deps.name} asks for permission: ${call.title.slice(0, 200) || call.kind}.`,
    details: {
      tool: "connected_agent_action",
      params: { action: call.title || call.kind },
      approvalPreview: { label: "Request", text: shown },
    },
    unrecognized: true,
  });
  return approved ? YES : NOT_APPROVED;
}

export async function decideAgentPermission(
  call: AgentToolCall,
  deps: AgentPermissionDeps,
): Promise<AgentVerdict> {
  try {
    if (deps.signal.aborted) return no("the task was stopped");
    const verdict = await (() => {
      if (call.command) return decideCommand(call, deps);
      const files = call.paths.length > 0;
      // The path or the address that comes with these does not tell what they do.
      const unclear = ["execute", "switch_mode"].includes(call.kind) || (files && call.url);
      if (files && !unclear) return decideFiles(call, deps);
      if (call.url && !unclear) return decideWeb(call, deps);
      return decideUnknown(call, deps);
    })();
    return deps.signal.aborted ? no("the task was stopped") : verdict;
  } catch (error) {
    return error instanceof NobodyAnswered
      ? no("nobody answered in time")
      : no("CoWork could not get a decision");
  }
}

/** The agent's own option for this one action. Without one, the request is cancelled. */
export function permissionOutcome(
  params: RpcParams,
  verdict: AgentVerdict,
): Record<string, unknown> {
  const wanted = verdict.allow ? "allow_once" : "reject_once";
  const options = (Array.isArray(params.options) ? params.options : []).filter(isRecord);
  const optionId = text(options.find((option) => option.kind === wanted)?.optionId);
  return optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" };
}
