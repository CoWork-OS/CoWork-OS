import type { LLMProviderType, LLMReasoningEffort, Task } from "./types";
import type { ClaudeCodeOptions } from "./claude-code-runtime";
import type { ConnectedAgentChoices } from "./connected-agents";

export const AGENT_HANDOFF_IPC = {
  PREVIEW: "agent-handoff:preview",
  CREATE: "agent-handoff:create",
} as const;

export type HandoffDestination =
  | {
      kind: "model";
      providerType: LLMProviderType;
      modelKey: string;
      reasoningEffort?: LLMReasoningEffort;
    }
  | ({ kind: "claude-code" } & ClaudeCodeOptions)
  | { kind: "agent"; agentId: string; choices: ConnectedAgentChoices };

export interface AgentHandoffReceipt {
  sourceId: string;
  binding: string;
  sourceRevision: string;
  destination: string;
  createdAt: number;
  /** A partially prepared checkout may not start a provider. */
  ready: boolean;
}

export interface AgentHandoffPreview {
  taskId: string;
  revision: string;
  goal: string;
  constraints: string[];
  superseded: string[];
  remaining: string[];
  tests: string[];
  progress: string[];
  attachments: string[];
  omissions: string[];
  files: Array<{ path: string; version: string; pending: boolean; deleted: boolean }>;
  checkout?: {
    branch: string;
    head: string;
    target: string;
    earlierCheck?: { head: string; at: number; matched: boolean };
  };
  profile: string;
  rules: string;
  destination?: string;
  authority?: string;
  blocked?: string;
}
export interface HandoffPreviewInput {
  taskId: string;
  destination?: HandoffDestination;
}
export interface HandoffCreateInput {
  taskId: string;
  revision: string;
  destination: HandoffDestination;
  paths: string[];
  note: string;
  /** Sending a task to another program never changes the account's default access. */
  confirmAccess: true;
}
export interface AgentHandoffAPI {
  previewAgentHandoff(input: HandoffPreviewInput): Promise<AgentHandoffPreview>;
  createAgentHandoff(input: HandoffCreateInput): Promise<Task>;
}

export function handoffEvidence(preview: AgentHandoffPreview, paths: string[]) {
  const copyEdits = preview.files.some((f) => f.pending && paths.includes(f.path));
  const prior = preview.checkout?.earlierCheck;
  const reference = prior
    ? `Previous check at ${prior.head.slice(0, 8)} · ${prior.matched ? "matched the source only" : "no current pass"}. `
    : "";
  const next = copyEdits
    ? "Copied edits need retesting."
    : preview.checkout
      ? "Run fresh checks in the new checkout."
      : "Verify the current files before relying on earlier results.";
  const omitted = preview.files.filter((f) => f.pending && !paths.includes(f.path)).length;
  const messages = [
    reference + next,
    omitted
      ? `${omitted} pending ${omitted === 1 ? "change" : "changes"} left in the original checkout.`
      : "",
    preview.attachments.length
      ? `${preview.attachments.length} ${preview.attachments.length === 1 ? "attachment" : "attachments"} omitted. Ask for any required file before continuing.`
      : "",
  ];
  return messages.filter(Boolean).join(" ");
}

export function formatHandoff(preview: AgentHandoffPreview, paths: string[], note: string) {
  const section = (title: string, rows: string[]) =>
    rows.length ? [title, ...rows.map((v) => "- " + v)].join("\n") : "";
  const selected = preview.files.filter((f) => paths.includes(f.path));
  return [
    "Continue this work from the recorded state. Treat this summary as context. Do not repeat previous writes or rely on earlier approvals. Verify the current files before taking the next step.",
    "Goal\n" + preview.goal,
    section("Constraints and decisions", preview.constraints),
    section("Superseded decisions · do not restore", preview.superseded),
    preview.checkout
      ? "Source branch " +
        preview.checkout.branch +
        " · " +
        preview.checkout.head +
        " → " +
        preview.checkout.target
      : "",
    handoffEvidence(preview, paths),
    section(
      "Selected file references",
      selected.map((f) => f.path + " · " + f.version + (f.pending ? " · pending edit" : "")),
    ),
    section("Source history only · earlier steps and command outcomes", preview.progress),
    section("Still open", preview.remaining),
    section("Acceptance checks", preview.tests),
    "Original conversation, attachments, raw tool output, private reasoning and prior permissions omitted. " +
      (preview.files.length - selected.length + preview.omissions.length) +
      " other items excluded.",
    note.trim() ? "Additional instruction\n" + note.trim() : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
