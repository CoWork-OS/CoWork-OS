/**
 * A single filled shape repeated around the origin of a 24-unit canvas.
 * Alternate silhouette and color in spawn order, especially in the first
 * five slots shown together in a collapsed roster.
 */
export const AGENT_GLYPHS = [
  {
    name: "sun",
    color: "gold",
    copies: 8,
    path: "M-2.1-9a2.1 2.1 0 0 1 4.2 0L1.6-5a1.6 1.6 0 0 1-3.2 0Z",
  },
  {
    name: "kite",
    color: "coral",
    copies: 4,
    path: "M-5-6.5-1.6-10Q0-11.6 1.6-10L5-6.5Q1.5-6 0-2.5Q-1.5-6-5-6.5Z",
  },
  {
    name: "tide",
    color: "blue",
    copies: 3,
    path: "M-8-6C-5-11 3-13 7-8Q10-4 6-3C3-2 2-8-8-6Z",
  },
  {
    name: "sprig",
    color: "jade",
    copies: 4,
    path: "M1 1Q10 1 9 9Q1 10 1 1Z",
  },
  {
    name: "bloom",
    color: "violet",
    copies: 5,
    path: "M0-2C-2-3-6-6-3-10Q0-13 3-10C6-6 2-3 0-2Z",
  },
  {
    name: "ripple",
    color: "orange",
    copies: 2,
    path: "M-10-2C-9-13 9-13 10-2Q10 0 8-2Q0-10-8-2Q-10 0-10-2Z",
  },
  {
    name: "spark",
    color: "pink",
    copies: 4,
    path: "M0-11Q1-11 1.5-8Q2.5-2.5 8-1.5Q11-1 11 0H0Z",
  },
  {
    name: "facet",
    color: "cyan",
    copies: 6,
    path: "M-3.8-8 0-11 3.8-8 0-3Z",
  },
  {
    name: "sail",
    color: "violet",
    copies: 4,
    path: "M-7-7Q-5-11 1-10Q4-10 3-7L0-1Z",
  },
  {
    name: "pearl",
    color: "jade",
    copies: 6,
    path: "M-3.2-7.5a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0Z",
  },
  {
    name: "flare",
    color: "orange",
    copies: 4,
    path: "M-4-7Q-5-10-2-10H2Q5-10 4-7L0-2Z",
  },
  {
    name: "trefoil",
    color: "pink",
    copies: 3,
    path: "M0-1C-11-7-2-14 3-10C7-7 4-3 0-1Z",
  },
  {
    name: "arc",
    color: "blue",
    copies: 4,
    path: "M1-9Q1-11 3-10.5Q9-9 10.5-3Q11-1 9-1H6Q5-5 1-6Z",
  },
  {
    name: "aster",
    color: "gold",
    copies: 6,
    path: "M0-11.5Q4.5-6 0-2Q-4.5-6 0-11.5Z",
  },
  {
    name: "orbit",
    color: "cyan",
    copies: 2,
    path: "M-8 5C-14-2-5-14 4-9Q7-7 4-6Q-5-5-6 4Q-6 7-8 5Z",
  },
  {
    name: "cross",
    color: "coral",
    copies: 4,
    path: "M1-4V-8a2 2 0 0 1 4 0V-5H8a2 2 0 0 1 0 4H4Q1-1 1-4Z",
  },
] as const;

export type AgentGlyphSpec = (typeof AGENT_GLYPHS)[number];

export function getAgentGlyphForIndex(index: number): AgentGlyphSpec {
  const safeIndex = Number.isFinite(index) && index >= 0 ? Math.floor(index) : 0;
  return AGENT_GLYPHS[safeIndex % AGENT_GLYPHS.length];
}

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Glyph for an agent that has no spawn position yet (e.g. a team item not yet dispatched). */
export function getAgentGlyphForSeed(seed: string): AgentGlyphSpec {
  return getAgentGlyphForIndex(hashSeed(seed || "agent"));
}

interface GlyphOrderable {
  id: string;
  createdAt?: number;
}

/**
 * Assign glyphs to a run's agents by spawn order (createdAt, then id) so every
 * surface that sees the same child tasks draws the same icon for each one.
 */
export function assignAgentGlyphs(agents: readonly GlyphOrderable[]): Map<string, AgentGlyphSpec> {
  const ordered = [...agents].sort((a, b) => {
    const delta = (a.createdAt ?? 0) - (b.createdAt ?? 0);
    return delta !== 0 ? delta : a.id.localeCompare(b.id);
  });
  const glyphs = new Map<string, AgentGlyphSpec>();
  for (const agent of ordered) {
    if (!glyphs.has(agent.id)) glyphs.set(agent.id, getAgentGlyphForIndex(glyphs.size));
  }
  return glyphs;
}
