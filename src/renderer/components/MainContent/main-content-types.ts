import type {
  ExecutionMode,
  TaskDomain,
  PermissionMode,
  AgentConfig,
  IntegrationMentionSelection,
} from "../../../shared/types";
import type { ComposerAgentMention } from "../../../shared/composer-drafts";
import type { AccessProfileId } from "../../../shared/access-profiles";

export type SettingsTab =
  | "appearance"
  | "llm"
  | "claudecode"
  | "agents"
  | "search"
  | "telegram"
  | "slack"
  | "whatsapp"
  | "teams"
  | "morechannels"
  | "integrations"
  | "updates"
  | "system"
  | "guardrails"
  | "queue"
  | "skills"
  | "voice"
  | "scheduled"
  | "mcp";

export interface FocusedCard {
  id: string;
  emoji: string;
  iconName: string;
  title: string;
  desc: string;
  action: { type: "prompt"; prompt: string } | { type: "settings"; tab: SettingsTab };
  category: "task" | "setup" | "discover";
}

export interface CreateTaskOptions {
  /** Ask the desktop task runner to replace the initial prompt-derived title asynchronously. */
  generateTitle?: boolean;
  autonomousMode?: boolean;
  permissionMode?: PermissionMode;
  shellAccess?: boolean;
  accessProfileId?: AccessProfileId;
  collaborativeMode?: boolean;
  multitaskMode?: boolean;
  multitaskLaneCount?: number;
  multitaskAssignmentMode?: "auto_split";
  verificationAgent?: boolean;
  executionMode?: ExecutionMode;
  assignedAgentRoleId?: string;
  taskDomain?: TaskDomain;
  chronicleMode?: import("../../../shared/types").ChronicleTaskMode;
  videoGenerationMode?: boolean;
  agentConfig?: AgentConfig;
  integrationMentions?: IntegrationMentionSelection[];
  agentMentions?: ComposerAgentMention[];
  /** Stops a prepared submission when its workspace or composer has changed. */
  isSubmissionCurrent?: () => boolean;
  /** False keeps the current view (the task runs in the background); default opens it. */
  openAfterCreate?: boolean;
  /** Called with the new task's id once it is created. */
  onCreated?: (taskId: string) => void;
}
