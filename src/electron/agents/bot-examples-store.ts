/**
 * Bots' reference examples, stored encrypted in the "bot-examples" settings row as
 * `{ byBot: { <agent role id>: BotExample[] } }`. Examples are user-written text, so they
 * live with other settings rather than in the bot's memory file, which the agent writes.
 */
import { randomUUID } from "node:crypto";
import {
  BOT_EXAMPLES_MAX,
  BOT_EXAMPLE_MAX_NOTE_LENGTH,
  BOT_EXAMPLE_MAX_TEXT_LENGTH,
  BOT_EXAMPLE_MAX_TITLE_LENGTH,
  suggestBotExampleTitle,
  type BotExample,
  type BotExampleDraft,
} from "../../shared/bot-examples";
import { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { buildBotExamplesPrompt } from "./bot-examples-prompt";

interface StoredBotExamples {
  version: 1;
  byBot: Record<string, BotExample[]>;
}

export interface BotExamplesBackend {
  load(): Partial<StoredBotExamples> | undefined;
  save(value: StoredBotExamples): void;
}

function clip(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/** One stored example, repaired, or null when it can't be used. */
function normalizeExample(raw: unknown, now: number): BotExample | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<BotExample>;
  if (typeof value.id !== "string" || !value.id) return null;
  // Text keeps its inner whitespace: line breaks and indentation are part of the example.
  const text =
    typeof value.text === "string" && value.text.trim()
      ? value.text.slice(0, BOT_EXAMPLE_MAX_TEXT_LENGTH)
      : undefined;
  if (!text) return null;
  const note = clip(value.note, BOT_EXAMPLE_MAX_NOTE_LENGTH);
  const sourceName = clip(value.sourceName, 200);
  return {
    id: value.id,
    title: clip(value.title, BOT_EXAMPLE_MAX_TITLE_LENGTH) ?? suggestBotExampleTitle(text),
    text,
    ...(note ? { note } : {}),
    ...(sourceName ? { sourceName } : {}),
    addedAt: typeof value.addedAt === "number" ? value.addedAt : now,
  };
}

export class BotExamplesStore {
  private cached: StoredBotExamples | null = null;
  private readonly now: () => number;
  private readonly createId: () => string;

  constructor(
    private readonly backend: BotExamplesBackend,
    options: { now?: () => number; createId?: () => string } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.createId = options.createId ?? randomUUID;
  }

  private loadAll(): StoredBotExamples {
    if (this.cached) return this.cached;
    const stored = this.backend.load();
    const byBot: Record<string, BotExample[]> = {};
    const rawByBot = stored && typeof stored.byBot === "object" && stored.byBot ? stored.byBot : {};
    for (const [roleId, list] of Object.entries(rawByBot)) {
      if (!Array.isArray(list)) continue;
      const examples = list
        .map((item) => normalizeExample(item, this.now()))
        .filter((item): item is BotExample => item !== null)
        .slice(0, BOT_EXAMPLES_MAX);
      if (examples.length > 0) byBot[roleId] = examples;
    }
    this.cached = { version: 1, byBot };
    return this.cached;
  }

  list(roleId: string): BotExample[] {
    return [...(this.loadAll().byBot[roleId] ?? [])];
  }

  /**
   * Replace a bot's examples with `drafts` (already validated). Existing ids are kept so an
   * edit doesn't reshuffle them; anything else gets a new id.
   */
  replace(roleId: string, drafts: readonly BotExampleDraft[]): BotExample[] {
    const all = this.loadAll();
    const existing = new Map((all.byBot[roleId] ?? []).map((example) => [example.id, example]));
    const next: BotExample[] = [];
    for (const draft of drafts) {
      if (next.length >= BOT_EXAMPLES_MAX) break;
      const text =
        typeof draft.text === "string" && draft.text.trim()
          ? draft.text.slice(0, BOT_EXAMPLE_MAX_TEXT_LENGTH)
          : undefined;
      if (!text) continue;
      const previous = draft.id ? existing.get(draft.id) : undefined;
      const note = clip(draft.note, BOT_EXAMPLE_MAX_NOTE_LENGTH);
      const sourceName = clip(draft.sourceName, 200);
      next.push({
        id: previous?.id ?? this.createId(),
        title: clip(draft.title, BOT_EXAMPLE_MAX_TITLE_LENGTH) ?? suggestBotExampleTitle(text),
        text,
        ...(note ? { note } : {}),
        ...(sourceName ? { sourceName } : {}),
        addedAt: previous?.addedAt ?? this.now(),
      });
    }
    const byBot = { ...all.byBot };
    if (next.length > 0) byBot[roleId] = next;
    else delete byBot[roleId];
    const saved: StoredBotExamples = { version: 1, byBot };
    this.backend.save(saved);
    this.cached = saved;
    return [...next];
  }

  /** Forget a deleted bot's examples. */
  remove(roleId: string): void {
    const all = this.loadAll();
    if (!all.byBot[roleId]) return;
    const byBot = { ...all.byBot };
    delete byBot[roleId];
    const saved: StoredBotExamples = { version: 1, byBot };
    this.backend.save(saved);
    this.cached = saved;
  }

  getPrompt(roleId: string): string {
    try {
      return buildBotExamplesPrompt(this.list(roleId));
    } catch {
      return "";
    }
  }
}

let defaultStore: BotExamplesStore | null = null;

/** The app's examples store, backed by encrypted settings. */
export function getBotExamplesStore(): BotExamplesStore {
  if (defaultStore) return defaultStore;
  defaultStore = new BotExamplesStore({
    load: () =>
      SecureSettingsRepository.isInitialized()
        ? SecureSettingsRepository.getInstance().load<Partial<StoredBotExamples>>("bot-examples")
        : undefined,
    save: (value) => {
      if (!SecureSettingsRepository.isInitialized()) {
        throw new Error("Settings storage is not ready yet.");
      }
      if (!SecureSettingsRepository.getInstance().save("bot-examples", value)) {
        throw new Error("The examples could not be saved.");
      }
    },
  });
  return defaultStore;
}

/** A bot's examples block for its tasks; empty when it has none or storage isn't ready. */
export function getBotExamplesPromptSafe(roleId: string): string {
  try {
    return getBotExamplesStore().getPrompt(roleId);
  } catch {
    return "";
  }
}
