/**
 * Token budgets for the memory-related execution prompt sections.
 *
 * The executor requests `MEMORY_CONTEXT_SECTION_TOKENS` from MemorySynthesizer and
 * ContentBuilder caps the `memory_context` section at the same value, so the
 * synthesizer's output is never cut a second time by a smaller section cap.
 * Context that used to be concatenated into the memory section (design system,
 * external profile, transcript hits, repo-level project instructions) has its
 * own section and budget.
 */
export const MEMORY_SYNTHESIS_SLICE_TOKENS = {
  kitContext: 700,
  memoryContext: 700,
  playbookContext: 420,
} as const;

/** Requested synthesizer budget == `memory_context` section cap. */
export const MEMORY_CONTEXT_SECTION_TOKENS =
  MEMORY_SYNTHESIS_SLICE_TOKENS.kitContext +
  MEMORY_SYNTHESIS_SLICE_TOKENS.memoryContext +
  MEMORY_SYNTHESIS_SLICE_TOKENS.playbookContext;

/** Smallest useful memory section; below this the composer drops it instead of shrinking. */
export const MEMORY_CONTEXT_MIN_TOKENS = 400;

/** Workspace DESIGN.md context for UI tasks (the source file is clamped to 7,000 chars). */
export const DESIGN_SYSTEM_SECTION_TOKENS = 1200;
export const DESIGN_SYSTEM_MIN_TOKENS = 400;

/** Workspace game brief (`.cowork/GAME.md`) section cap, for game tasks only. */
export const GAME_BRIEF_SECTION_TOKENS = 900;
/** Smallest useful game brief section; below this the composer drops it. */
export const GAME_BRIEF_MIN_TOKENS = 300;
/** The rendered game brief text is clamped to this many characters, keeping the start. */
export const GAME_BRIEF_SOURCE_MAX_CHARS = 3200;

/** Repo-root AGENTS.md / CLAUDE.md plus docs map files. */
export const PROJECT_GUIDANCE_SECTION_TOKENS = 1000;
export const PROJECT_GUIDANCE_MIN_TOKENS = 300;

/** Transcript span hits selected by the query orchestrator. */
export const TRANSCRIPT_CONTEXT_SECTION_TOKENS = 400;

/**
 * MemoryContextBuilder budgets (the one budget owner for memory_items text).
 * L0: identity, rules, pinned/explicit preferences, open commitments and curated hot
 * memory — the pinned `<cowork_user_profile>` block on step/follow-up turns, the memory
 * section on planning and chat. L1: memory_items recall for the current query; on plan
 * steps it takes the synthesizer's former hot-memory share of `memory_context`.
 */
export const MEMORY_L0_TOKENS = 600;
export const MEMORY_L1_ITEMS_TOKENS = 400;
/** L1 on compact surfaces (planning, chat, follow-up system prompt). */
export const MEMORY_L1_COMPACT_TOKENS = 250;

/**
 * The `<cowork_memory_repo>` block (docs/memory-repo-phase1-design.md §6.1): the memory
 * folder's MEMORY.md (500) plus the current workspace's file (300) and, in a bot's tasks, the
 * bot's own file (300), then the MEMORY.md of up to 3 team memory repos (300 each,
 * docs/memory-repo-phase4-design.md §2), then linked memory (950): 2,950 at most.
 */
export const MEMORY_REPO_ENTRY_FILE_TOKENS = 500;
export const MEMORY_REPO_WORKSPACE_FILE_TOKENS = 300;
/** A bot's own file (`bots/<slug>.md`), in that bot's tasks only. */
export const MEMORY_REPO_BOT_FILE_TOKENS = 300;
export const MEMORY_REPO_TEAM_FILE_TOKENS = 300;
/**
 * Linked Markdown files pinned in the memory folder block (docs/linked-memory-design.md §3.2),
 * shared by all pinned files, plus the one-line-per-source list of linked sources.
 */
export const MEMORY_LINKED_PINNED_FILE_TOKENS = 800;
export const MEMORY_LINKED_SOURCE_LIST_TOKENS = 150;
export const MEMORY_REPO_MAX_TEAM_REPOS = 3;
export const MEMORY_REPO_TOKENS =
  MEMORY_REPO_ENTRY_FILE_TOKENS +
  MEMORY_REPO_WORKSPACE_FILE_TOKENS +
  MEMORY_REPO_BOT_FILE_TOKENS +
  MEMORY_REPO_TEAM_FILE_TOKENS * MEMORY_REPO_MAX_TEAM_REPOS +
  MEMORY_LINKED_PINNED_FILE_TOKENS +
  MEMORY_LINKED_SOURCE_LIST_TOKENS;
