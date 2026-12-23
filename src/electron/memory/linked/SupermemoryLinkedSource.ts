/**
 * Supermemory as a linked source (docs/linked-memory-design.md step 4): read-only search of
 * one namespace with the user's own API key. The only request ever sent is the documented
 * memory search, `POST https://api.supermemory.ai/ns/{namespace}/search` with
 * `{ query, searchMode: "memories", limit }` (API v5; v3 and v4 shut down on 2026-12-31).
 * Supermemory's hosted MCP server also has write tools, so it is not used. Nothing is ever
 * written to Supermemory and no CoWork memory is mirrored there.
 */
import { SUPERMEMORY_API_BASE_URL } from "../../../shared/linked-memory-types";
import {
  LINKED_REMOTE_MAX_ITEMS,
  LINKED_REMOTE_SNIPPET_MAX,
  cleanLinkedRemoteText,
  cleanLinkedRemoteTitle,
  type LinkedRemoteItem,
} from "./linked-remote";
import {
  HostedLinkedSource,
  firstLineOf,
  timeOf,
  type HostedLinkedSourceOptions,
  type HostedSearchRequest,
} from "./HostedLinkedSource";

export interface SupermemoryLinkedSourceOptions extends HostedLinkedSourceOptions {
  /** The namespace searched (validated before it is stored). */
  namespace: string;
}

type Json = Record<string, unknown>;

/** One search result: a memory (or a source chunk) with its id and last change. */
export function supermemoryItem(entry: unknown): LinkedRemoteItem | null {
  if (!entry || typeof entry !== "object") return null;
  const record = entry as Json;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const raw =
    typeof record.memory === "string"
      ? record.memory
      : typeof record.chunk === "string"
        ? record.chunk
        : "";
  const text = cleanLinkedRemoteText(raw, LINKED_REMOTE_SNIPPET_MAX);
  if (!id || !text) return null;
  const system = record.system && typeof record.system === "object" ? (record.system as Json) : {};
  const updatedAt = timeOf(system.updatedAt) ?? timeOf(record.updatedAt);
  return {
    id: id.slice(0, 300),
    title: cleanLinkedRemoteTitle(firstLineOf(text)).slice(0, 120) || "Memory",
    text,
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export class SupermemoryLinkedSource extends HostedLinkedSource {
  readonly kind = "supermemory" as const;
  private readonly namespace: string;

  constructor(options: SupermemoryLinkedSourceOptions) {
    super(options, "Supermemory");
    this.namespace = options.namespace;
  }

  protected searchRequest(query: string, count: number): HostedSearchRequest {
    return {
      method: "POST",
      url: `${SUPERMEMORY_API_BASE_URL}/ns/${encodeURIComponent(this.namespace)}/search`,
      body: { query, searchMode: "memories", limit: count },
    };
  }

  protected parseSearch(data: unknown): LinkedRemoteItem[] {
    const results = data && typeof data === "object" ? (data as Json).results : undefined;
    if (!Array.isArray(results)) return [];
    const items: LinkedRemoteItem[] = [];
    for (const entry of results.slice(0, LINKED_REMOTE_MAX_ITEMS * 2)) {
      const item = supermemoryItem(entry);
      if (item) items.push(item);
    }
    return items;
  }
}
