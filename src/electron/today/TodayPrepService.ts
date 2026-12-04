/**
 * Morning prep for Today (opt-in, off by default). Once a day, at the time the user picks,
 * it starts up to three suggestions as read-only background tasks, so their cards can open a
 * finished result instead of a blank session.
 *
 * The tasks are created read-only (see `startReadOnlyTask` in the IPC wiring): no file
 * changes, no shell, nothing sent, and no approvals to ask for. Nothing here changes what
 * Start on a card runs; that is still the suggestion's own prompt, shown on the card.
 *
 * It runs only while the app is open: if the computer is asleep at the chosen time, prep
 * starts at the first check after it, the same day.
 */
import {
  DEFAULT_TODAY_PREP_SETTINGS,
  TODAY_PREP_MAX_PER_DAY,
  isValidPrepTime,
  localDayKey,
  prepDueAt,
  type TodayPrepCard,
  type TodayPrepSettings,
  type TodayPrepState,
} from "../../shared/today-prep";

export interface TodayPrepEntry {
  suggestionId: string;
  workspaceId: string;
  taskId: string;
  at: number;
}

export interface TodayPrepStoredState {
  settings: TodayPrepSettings;
  /** The local day prep last ran (or was skipped by turning it on after the time). */
  lastRunDay?: string;
  prepared: TodayPrepEntry[];
}

export interface TodayPrepCandidate {
  workspaceId: string;
  suggestion: { id: string; title: string; actionPrompt?: string };
}

export interface TodayPrepDeps {
  loadState: () => TodayPrepStoredState | undefined;
  /** Applies `mutate` to the stored state; false when it couldn't be saved. */
  updateState: (mutate: (current: TodayPrepStoredState) => TodayPrepStoredState) => boolean;
  /** Active suggestions, best first, across the saved workspaces. */
  listCandidates: () => Promise<TodayPrepCandidate[]>;
  /** Creates and starts a read-only background task. */
  startReadOnlyTask: (input: {
    title: string;
    prompt: string;
    workspaceId: string;
  }) => Promise<{ id: string }>;
  /** Where a prep task stands, or null when it no longer exists. */
  getTaskState: (taskId: string) => Promise<TodayPrepState | null>;
  /** False while prep's results would have nowhere to show (the Today preview is off). */
  isSurfaceOn?: () => boolean;
  now?: () => number;
  onChanged?: () => void;
  log?: (message: string, error?: unknown) => void;
}

/** Prepared cards are shown for this long after their task started. */
const SHOW_MS = 24 * 60 * 60 * 1000;
/** Entries are kept this long, so a suggestion isn't prepared twice in a row. */
const KEEP_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_TITLE = 120;

export const EMPTY_TODAY_PREP_STATE: TodayPrepStoredState = {
  settings: DEFAULT_TODAY_PREP_SETTINGS,
  prepared: [],
};

/** The instruction a prep task runs: the suggestion's prompt, within a read-only brief. */
export function prepPrompt(prompt: string): string {
  return [
    "Prepare this ahead of time, before I start my day. You can read and research only:",
    "don't change files, send anything or contact anyone. Gather what's needed and give me a",
    "short, finished result I can act on, ending with the next step you'd take.",
    "",
    `Task: ${prompt.trim()}`,
  ].join("\n");
}

export class TodayPrepService {
  private running: Promise<number> | null = null;

  constructor(private readonly deps: TodayPrepDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  private state(): TodayPrepStoredState {
    const stored = this.deps.loadState();
    if (!stored) return EMPTY_TODAY_PREP_STATE;
    return {
      settings: {
        enabled: stored.settings?.enabled === true,
        time: isValidPrepTime(stored.settings?.time)
          ? stored.settings.time
          : DEFAULT_TODAY_PREP_SETTINGS.time,
      },
      ...(typeof stored.lastRunDay === "string" ? { lastRunDay: stored.lastRunDay } : {}),
      prepared: Array.isArray(stored.prepared) ? stored.prepared : [],
    };
  }

  getSettings(): TodayPrepSettings {
    return this.state().settings;
  }

  /**
   * Turns prep on or off, or moves its time. Turning it on after today's time waits until
   * tomorrow, so switching it on in the evening doesn't start work right away.
   */
  setSettings(patch: Partial<TodayPrepSettings>): TodayPrepSettings | null {
    const current = this.state().settings;
    const next: TodayPrepSettings = {
      enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
      time: isValidPrepTime(patch.time) ? patch.time : current.time,
    };
    const now = this.now();
    const turnedOnLate = next.enabled && !current.enabled && now >= prepDueAt(now, next.time);
    const saved = this.deps.updateState((state) => ({
      ...state,
      settings: next,
      ...(turnedOnLate ? { lastRunDay: localDayKey(now) } : {}),
    }));
    if (!saved) return null;
    this.deps.onChanged?.();
    return next;
  }

  /** Starts today's prep when it's on, due, and hasn't run today. Returns how many started. */
  runIfDue(): Promise<number> {
    this.running ??= this.runNow().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runNow(): Promise<number> {
    const state = this.state();
    const now = this.now();
    const today = localDayKey(now);
    if (!state.settings.enabled || state.lastRunDay === today) return 0;
    if (this.deps.isSurfaceOn && !this.deps.isSurfaceOn()) return 0;
    if (now < prepDueAt(now, state.settings.time)) return 0;

    // Recorded first: a failure (no model set up, say) waits for tomorrow, not the next tick.
    if (!this.deps.updateState((current) => ({ ...current, lastRunDay: today }))) return 0;

    const recent = new Set(
      state.prepared.filter((entry) => entry.at > now - KEEP_MS).map((entry) => entry.suggestionId),
    );
    const candidates = (await this.deps.listCandidates())
      .filter(({ suggestion }) => suggestion.actionPrompt?.trim() && !recent.has(suggestion.id))
      .slice(0, TODAY_PREP_MAX_PER_DAY);

    const started: TodayPrepEntry[] = [];
    for (const { workspaceId, suggestion } of candidates) {
      try {
        const task = await this.deps.startReadOnlyTask({
          title: `Prep: ${suggestion.title.trim().slice(0, MAX_TITLE)}`,
          prompt: prepPrompt(suggestion.actionPrompt!),
          workspaceId,
        });
        started.push({ suggestionId: suggestion.id, workspaceId, taskId: task.id, at: this.now() });
      } catch (error) {
        // The same cause (no model, no access) would stop the rest too.
        this.deps.log?.("[TodayPrep] Could not start a prep task", error);
        break;
      }
    }
    if (started.length > 0) {
      this.deps.updateState((current) => ({
        ...current,
        prepared: [...current.prepared.filter((entry) => entry.at > now - KEEP_MS), ...started],
      }));
      this.deps.onChanged?.();
    }
    return started.length;
  }

  /** Prep tasks from the last day whose task still exists, with how each one stands. */
  async list(): Promise<TodayPrepCard[]> {
    const now = this.now();
    const shown = this.state().prepared.filter((entry) => entry.at > now - SHOW_MS);
    const cards: TodayPrepCard[] = [];
    for (const entry of shown) {
      const state = await this.deps.getTaskState(entry.taskId);
      if (state) cards.push({ ...entry, state });
    }
    return cards;
  }
}
