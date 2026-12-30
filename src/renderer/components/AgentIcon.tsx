import {
  Bot,
  CodeXml,
  Ghost,
  MousePointer2,
  Orbit,
  Pi,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import type { ConnectedAgentKind } from "../../shared/connected-agents";
import { LLMProviderIcon } from "./llm-provider-icons";

/** Those whose maker is also a provider in CoWork. */
const LOGOS: Partial<Record<ConnectedAgentKind, string>> = {
  opencode: "opencode",
  copilot: "github-copilot",
  grok: "xai",
};

const ICONS: Partial<Record<ConnectedAgentKind, LucideIcon>> = {
  "codex-acp": CodeXml,
  agy: Orbit,
  muse: Sparkles,
  cursor: MousePointer2,
  kiro: Ghost,
  pi: Pi,
};

/** The agent's own logo where CoWork has it, else a neutral icon. The caller names the agent. */
export function AgentIcon({ program, size = 16 }: { program: ConnectedAgentKind; size?: number }) {
  const logo = LOGOS[program];
  if (logo) return <LLMProviderIcon provider={logo} size={size} />;
  const Icon = ICONS[program] ?? Bot;
  return <Icon className="llm-provider-icon" size={size} strokeWidth={1.5} aria-hidden="true" />;
}
