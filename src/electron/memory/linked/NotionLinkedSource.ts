/**
 * Notion as a linked source (docs/linked-memory-design.md §2.2, step 3), on the existing
 * Notion integration (Settings > Integrations > Notion): no new sign-in and no new secret.
 * The key is read from `NotionSettingsManager` at call time and only ever passed to
 * `notionRequest`; nothing about it is stored in linked memory settings or returned.
 *
 * Search is Notion's `POST /search` with the recall text; a result is a page or data source
 * title with its link. Reading a result fetches the page's top-level blocks (one page of
 * them) as plain text, capped. Same rules as MCP sources: 4 s per call, an in-memory LRU, and
 * text cleaned, redacted and capped here.
 */
import type { LinkedMemorySourceKind } from "../../../shared/linked-memory-types";
import type { NotionSettingsData } from "../../../shared/types";
import type { NotionRequestOptions, NotionRequestResult } from "../../utils/notion-api";
import { termCoverage } from "../../database/fts-query";
import type { LinkedNoteSection } from "./linked-markdown";
import { linkedRemoteItemFile, parseLinkedRemoteItemFile } from "./linked-memory-refs";
import {
  LINKED_REMOTE_MAX_ITEMS,
  LINKED_REMOTE_READ_MAX,
  LINKED_REMOTE_TIMEOUT_MS,
  LinkedRemoteCache,
  cleanLinkedRemoteText,
  cleanLinkedRemoteTitle,
  cleanLinkedRemoteUrl,
  linkedSearchCacheKey,
  withLinkedTimeout,
  type LinkedRemoteItem,
} from "./linked-remote";
import type {
  LinkedNotesSource,
  LinkedRemoteInfo,
  LinkedSearchHit,
  LinkedSourceSnapshot,
} from "./LocalNotesSource";

export const NOTION_NOT_CONNECTED =
  "Notion is not connected. Connect it in Settings > Integrations > Notion.";

/** Notion ids: 32 hex characters, with or without the four dashes. */
const NOTION_ID =
  /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function isNotionId(value: string): boolean {
  return NOTION_ID.test(value);
}

/** The Notion integration is usable: switched on with a key. */
export function notionConnected(settings: Pick<NotionSettingsData, "enabled" | "apiKey">): boolean {
  return settings.enabled === true && typeof settings.apiKey === "string" && !!settings.apiKey;
}

export interface NotionLinkedSourceOptions {
  id: string;
  name: string;
  allowInChannels?: boolean;
  /** The Notion integration settings (production: `NotionSettingsManager.loadSettings`). */
  loadSettings: () => NotionSettingsData;
  /** `notionRequest` in production; a fake in tests. */
  request: (
    settings: NotionSettingsData,
    options: NotionRequestOptions,
  ) => Promise<NotionRequestResult>;
  timeoutMs?: number;
  now?: () => number;
}

type Json = Record<string, unknown>;

function plainText(richText: unknown): string {
  if (!Array.isArray(richText)) return "";
  return richText
    .map((part) =>
      part && typeof part === "object" && typeof (part as Json).plain_text === "string"
        ? ((part as Json).plain_text as string)
        : "",
    )
    .join("");
}

/** A page's title (its `title` property) or a data source's title. */
export function notionTitle(object: Json): string {
  if (Array.isArray(object.title)) return plainText(object.title);
  const properties = object.properties;
  if (properties && typeof properties === "object") {
    for (const value of Object.values(properties as Json)) {
      if (value && typeof value === "object" && (value as Json).type === "title") {
        return plainText((value as Json).title);
      }
    }
  }
  return "";
}

const BLOCK_PREFIX: Record<string, string> = {
  heading_1: "# ",
  heading_2: "## ",
  heading_3: "### ",
  bulleted_list_item: "- ",
  numbered_list_item: "1. ",
  to_do: "- [ ] ",
  quote: "> ",
};

/** Plain text of a list of blocks, one line per block that has rich text. */
export function notionBlocksText(blocks: unknown): string {
  if (!Array.isArray(blocks)) return "";
  const lines: string[] = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const type = (block as Json).type;
    if (typeof type !== "string") continue;
    const body = (block as Json)[type];
    if (!body || typeof body !== "object") continue;
    const text = plainText((body as Json).rich_text);
    if (!text.trim()) continue;
    const checked = type === "to_do" && (body as Json).checked === true;
    lines.push(`${checked ? "- [x] " : (BLOCK_PREFIX[type] ?? "")}${text}`);
  }
  return lines.join("\n");
}

function itemOf(object: Json): LinkedRemoteItem | null {
  const id = typeof object.id === "string" ? object.id : "";
  if (!isNotionId(id)) return null;
  const title = cleanLinkedRemoteTitle(notionTitle(object)) || "Untitled";
  const url = cleanLinkedRemoteUrl(object.url);
  const edited =
    typeof object.last_edited_time === "string" ? Date.parse(object.last_edited_time) : NaN;
  const kind =
    object.object === "data_source" || object.object === "database" ? "database" : "page";
  return {
    id,
    title,
    text: `Notion ${kind}: ${title}`,
    ...(url ? { url } : {}),
    ...(Number.isFinite(edited) && edited > 0 ? { updatedAt: edited } : {}),
  };
}

export class NotionLinkedSource implements LinkedNotesSource {
  readonly id: string;
  readonly name: string;
  readonly kind: LinkedMemorySourceKind = "notion";
  readonly remote: LinkedRemoteInfo;
  private readonly timeoutMs: number;
  private readonly searches: LinkedRemoteCache<LinkedRemoteItem[]>;
  private readonly items: LinkedRemoteCache<LinkedRemoteItem>;
  private lastError: string | undefined;
  private lastSuccessAt: number | null = null;
  private disposed = false;
  private readonly now: () => number;

  constructor(private readonly options: NotionLinkedSourceOptions) {
    this.id = options.id;
    this.name = options.name;
    this.remote = { service: "Notion", allowInChannels: options.allowInChannels === true };
    this.timeoutMs = options.timeoutMs ?? LINKED_REMOTE_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
    this.searches = new LinkedRemoteCache(undefined, undefined, this.now);
    this.items = new LinkedRemoteCache(200, undefined, this.now);
  }

  snapshot(): LinkedSourceSnapshot {
    const base = {
      files: 0,
      sections: 0,
      truncated: false,
      lastIndexedAt: this.lastSuccessAt,
      service: "Notion",
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
    if (!this.connected()) {
      return { ...base, state: "not_connected", problem: NOTION_NOT_CONNECTED };
    }
    return { ...base, state: "ready" };
  }

  warm(): void {}

  async refresh(): Promise<LinkedSourceSnapshot> {
    this.searches.clear();
    this.items.clear();
    this.lastError = undefined;
    return this.snapshot();
  }

  async search(text: string, limit: number): Promise<LinkedSearchHit[]> {
    const query = text.trim().slice(0, 300);
    if (!query || this.disposed) return [];
    const count = Math.max(1, Math.min(LINKED_REMOTE_MAX_ITEMS, Math.floor(limit)));
    const key = linkedSearchCacheKey(query, count);
    const cached = this.searches.get(key);
    if (cached) return this.toHits(cached, query);
    const result = await this.call({
      method: "POST",
      path: "/search",
      body: { query, page_size: count },
    });
    const results = Array.isArray((result.data as Json | undefined)?.results)
      ? ((result.data as Json).results as unknown[])
      : [];
    const items = results
      .map((entry) => (entry && typeof entry === "object" ? itemOf(entry as Json) : null))
      .filter((item): item is LinkedRemoteItem => item !== null)
      .slice(0, count);
    this.searches.set(key, items);
    for (const item of items) this.items.set(item.id, item);
    return this.toHits(items, query);
  }

  async readSection(
    file: string,
    index: number,
  ): Promise<{ file: string; section: LinkedNoteSection; mtimeMs: number } | null> {
    if (index !== 0 || this.disposed) return null;
    const id = parseLinkedRemoteItemFile(file);
    // Only a Notion id goes into a request path.
    if (!id || !isNotionId(id)) return null;
    const cached = this.items.get(id);
    let blocks: NotionRequestResult;
    try {
      blocks = await this.call({ method: "GET", path: `/blocks/${id}/children?page_size=100` });
    } catch (error) {
      if (cached) return this.toSection(file, cached);
      throw error;
    }
    const body = notionBlocksText((blocks.data as Json | undefined)?.results);
    let title = cached?.title;
    if (!title) {
      try {
        const page = await this.call({ method: "GET", path: `/pages/${id}` });
        title = page.data ? itemOf(page.data as Json)?.title : undefined;
      } catch {
        // The title is a nicety; the text was read.
      }
    }
    const item: LinkedRemoteItem = {
      id,
      title: title || "Untitled",
      text: cleanLinkedRemoteText(body, LINKED_REMOTE_READ_MAX) || cached?.text || "",
      ...(cached?.url ? { url: cached.url } : {}),
      ...(cached?.updatedAt ? { updatedAt: cached.updatedAt } : {}),
    };
    return this.toSection(file, item);
  }

  async readPinnedText(): Promise<null> {
    return null;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.searches.clear();
    this.items.clear();
  }

  // ---------------------------------------------------------------------------

  private connected(): boolean {
    try {
      return notionConnected(this.options.loadSettings());
    } catch {
      return false;
    }
  }

  private async call(options: NotionRequestOptions): Promise<NotionRequestResult> {
    const settings = this.options.loadSettings();
    if (!notionConnected(settings)) throw new Error(`${this.name}: ${NOTION_NOT_CONNECTED}`);
    try {
      const result = await withLinkedTimeout(
        this.options.request(settings, { ...options, timeoutMs: this.timeoutMs }),
        this.timeoutMs,
        "Notion",
      );
      this.lastError = undefined;
      this.lastSuccessAt = this.now();
      return result;
    } catch (error) {
      // notionRequest messages carry the status and Notion's message, never the key.
      this.lastError = cleanLinkedRemoteTitle(
        error instanceof Error ? error.message : String(error),
      );
      throw new Error(`${this.name}: ${this.lastError}`);
    }
  }

  private toHits(items: LinkedRemoteItem[], query: string): LinkedSearchHit[] {
    const hits: LinkedSearchHit[] = [];
    items.forEach((item, rank) => {
      const file = linkedRemoteItemFile(item.id);
      if (!file) return;
      const section = this.sectionOf(item);
      const coverage = Math.max(termCoverage(section.searchText, query), 0.5 / (1 + rank));
      hits.push({ file, section, coverage, mtimeMs: item.updatedAt ?? 0 });
    });
    return hits;
  }

  private sectionOf(item: LinkedRemoteItem): LinkedNoteSection {
    const text = item.url ? `${item.text}\n${item.url}` : item.text;
    return {
      index: 0,
      title: item.title,
      text: text || item.title,
      line: 1,
      searchText: `${item.title}\n${item.text}`,
    };
  }

  private toSection(file: string, item: LinkedRemoteItem) {
    return { file, section: this.sectionOf(item), mtimeMs: item.updatedAt ?? 0 };
  }
}
