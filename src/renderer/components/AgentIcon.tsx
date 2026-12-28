import { Bot } from "lucide-react";
import type { ConnectedAgentProgram } from "../../shared/connected-agents";
import { LLMProviderIcon } from "./llm-provider-icons";

/** The agent's own logo where CoWork has it, else a neutral icon. The caller names the agent. */
export function AgentIcon({
  program,
  size = 16,
}: {
  program: ConnectedAgentProgram;
  size?: number;
}) {
  if (program === "opencode") return <LLMProviderIcon provider="opencode" size={size} />;
  return <Bot className="llm-provider-icon" size={size} strokeWidth={1.5} aria-hidden="true" />;
}
