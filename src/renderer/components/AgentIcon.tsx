import { BotIcon } from "./BotGlyph";
import type { ConnectedAgentKind, ConnectedAgentProgram } from "../../shared/connected-agents";
import { BrandLogo } from "./llm-provider-icons";

/** Each program's own logo, by file name in `assets/provider-icons/`. */
const AGENT_LOGOS: Record<ConnectedAgentProgram, string> = {
  codex: "codex.svg",
  "codex-acp": "codex.svg",
  agy: "antigravity.svg",
  muse: "muse.svg",
  opencode: "opencode.svg",
  hermes: "hermes-agent.svg",
  droid: "factory-droid.svg",
  copilot: "github-copilot.svg",
  cursor: "cursor.svg",
  grok: "grok.svg",
  kiro: "kiro.svg",
  pi: "pi.svg",
};

/**
 * The agent's own logo, or a neutral icon for one from the public registry, whose picture CoWork
 * doesn't have. The caller names the agent.
 */
export function AgentIcon({ program, size = 16 }: { program: ConnectedAgentKind; size?: number }) {
  if (Object.hasOwn(AGENT_LOGOS, program)) {
    return <BrandLogo file={AGENT_LOGOS[program as ConnectedAgentProgram]} size={size} />;
  }
  return <BotIcon className="llm-provider-icon" size={size} strokeWidth={1.5} aria-hidden="true" />;
}
