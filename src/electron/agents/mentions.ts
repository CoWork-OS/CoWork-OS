import type { ComposerAgentMention } from "../../shared/composer-drafts";
import type { AgentRole } from "../../shared/types";

const CAPABILITY_KEYWORDS: Record<string, string[]> = {
  code: [
    "code",
    "implement",
    "build",
    "develop",
    "feature",
    "api",
    "backend",
    "frontend",
    "refactor",
    "bug",
    "fix",
  ],
  review: ["review", "audit", "best practices", "quality", "lint"],
  test: ["test", "testing", "qa", "unit", "integration", "e2e", "regression", "coverage"],
  design: ["design", "ui", "ux", "wireframe", "mockup", "figma", "layout", "visual", "brand"],
  ops: [
    "deploy",
    "ci",
    "cd",
    "devops",
    "infra",
    "infrastructure",
    "docker",
    "kubernetes",
    "pipeline",
    "monitor",
  ],
  security: ["security", "vulnerability", "threat", "audit", "compliance", "encryption"],
  research: [
    "research",
    "investigate",
    "compare",
    "comparison",
    "competitive",
    "competitor",
    "benchmark",
    "study",
  ],
  analyze: ["analyze", "analysis", "data", "metrics", "insights", "report", "trend", "dashboard"],
  plan: ["plan", "strategy", "roadmap", "architecture", "outline", "spec"],
  document: ["document", "documentation", "docs", "guide", "manual", "readme", "spec"],
  write: ["write", "draft", "copy", "blog", "post", "article", "content", "summary"],
  communicate: ["email", "support", "customer", "communication", "outreach", "reply", "respond"],
  market: ["marketing", "growth", "campaign", "social", "seo", "launch", "newsletter", "ads"],
  manage: ["manage", "project", "timeline", "milestone", "coordination", "sprint", "backlog"],
  product: ["product", "feature", "user story", "requirements", "prioritize", "mvp"],
};

const scoreAgentForTask = (role: AgentRole, text: string) => {
  const lowerText = text.toLowerCase();
  let score = 0;
  const roleText = `${role.name} ${role.displayName} ${role.description ?? ""}`.toLowerCase();
  const tokens = roleText.split(/[^a-z0-9]+/).filter((token) => token.length > 2);
  tokens.forEach((token) => {
    if (lowerText.includes(token)) {
      score += 1;
    }
  });

  if (role.capabilities) {
    role.capabilities.forEach((capability) => {
      const keywords = CAPABILITY_KEYWORDS[capability];
      if (keywords && keywords.some((keyword) => lowerText.includes(keyword))) {
        score += 3;
      }
    });
  }

  return score;
};

const MAX_AUTO_AGENTS = 4;

const selectBestAgentsForTask = (text: string, roles: AgentRole[], maxAgents = MAX_AUTO_AGENTS) => {
  if (roles.length === 0) return roles;
  const scored = roles
    .map((role) => ({ role, score: scoreAgentForTask(role, text) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.role.sortOrder ?? 0) - (b.role.sortOrder ?? 0);
    });

  const withScore = scored.filter((entry) => entry.score > 0);
  if (withScore.length > 0) {
    const maxScore = withScore[0].score;
    const threshold = Math.max(1, maxScore - 2);
    const selected = withScore
      .filter((entry) => entry.score >= threshold)
      .slice(0, maxAgents)
      .map((entry) => entry.role);
    return selected.length > 0
      ? selected
      : withScore.slice(0, maxAgents).map((entry) => entry.role);
  }

  const leads = roles
    .filter((role) => role.autonomyLevel === "lead")
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  if (leads.length > 0) {
    return leads.slice(0, maxAgents);
  }

  return roles.slice(0, Math.min(maxAgents, roles.length));
};

/**
 * Role IDs are an explicit composer choice. A title, plan, attachment, or arbitrary
 * @name in the prompt cannot choose who runs. Only the Everybody chip opts into ranking.
 */
export function resolveSelectedAgentRoleIds(
  prompt: string,
  selections: readonly ComposerAgentMention[],
  roles: readonly AgentRole[],
): string[] {
  if (!selections.length) return [];
  const active = roles.filter((role) => role.isActive);
  const selected = new Set<string>();
  let autoSelect = false;
  for (const selection of selections) {
    if (!prompt.includes(`@${selection.label}`)) {
      throw new Error("An agent selection changed. Choose it again before sending.");
    }
    if (
      selection.source === "everyone" &&
      selection.id === "everyone" &&
      selection.label === "everybody"
    ) {
      autoSelect = true;
      continue;
    }
    const role = active.find((candidate) => candidate.id === selection.id);
    if (selection.source !== "agent" || !role || role.displayName !== selection.label) {
      throw new Error("A selected agent changed or is unavailable. Remove it or choose it again.");
    }
    selected.add(role.id);
  }
  if (autoSelect) {
    for (const role of selectBestAgentsForTask(prompt, active)) {
      if (selected.size >= MAX_AUTO_AGENTS) break;
      selected.add(role.id);
    }
    if (selected.size === 0)
      throw new Error("No active agents are available. Remove Everybody to continue.");
  }
  return Array.from(selected);
}
