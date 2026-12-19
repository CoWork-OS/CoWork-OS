/**
 * Letta as a linked source (docs/linked-memory-design.md step 4): read-only search of one
 * agent's archival memory on Letta Cloud or a self-hosted server. The only request ever sent
 * is the documented passage search,
 * `GET {baseUrl}/v1/agents/{agent_id}/archival-memory/search?query=...&top_k=N`, with the
 * user's API key as a bearer token (a self-hosted server may run without one). The agent id is
 * checked against `agent-<uuid>` before it goes into the path; the server URL is https, or
 * http only on this computer. Letta has no official MCP server, so this is a native adapter.
 */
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
import { lettaAgentIdProblem, lettaBaseUrlProblem, lettaNeedsKey } from "./linked-hosted";

export interface LettaLinkedSourceOptions extends HostedLinkedSourceOptions {
  /** The server, as stored (no trailing slash). */
  baseUrl: string;
  agentId: string;
}

type Json = Record<string, unknown>;

/** One archival memory passage: `{ id, content, timestamp, tags }`. */
export function lettaItem(entry: unknown): LinkedRemoteItem | null {
  if (!entry || typeof entry !== "object") return null;
  const record = entry as Json;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const content = cleanLinkedRemoteText(record.content, LINKED_REMOTE_SNIPPET_MAX);
  if (!id || !content) return null;
  const tags = Array.isArray(record.tags)
    ? record.tags
        .filter((tag): tag is string => typeof tag === "string")
        .slice(0, 10)
        .map((tag) => cleanLinkedRemoteTitle(tag).slice(0, 40))
        .filter(Boolean)
    : [];
  const updatedAt = timeOf(record.timestamp);
  return {
    id: id.slice(0, 300),
    title: cleanLinkedRemoteTitle(firstLineOf(content)).slice(0, 120) || "Archival memory",
    text: tags.length > 0 ? `${content}\nTags: ${tags.join(", ")}` : content,
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export class LettaLinkedSource extends HostedLinkedSource {
  readonly kind = "letta" as const;
  private readonly baseUrl: string;
  private readonly agentId: string;

  constructor(options: LettaLinkedSourceOptions) {
    super(options, "Letta");
    this.baseUrl = options.baseUrl;
    this.agentId = options.agentId;
  }

  protected keyRequired(): boolean {
    return lettaNeedsKey(this.baseUrl);
  }

  protected searchRequest(query: string, count: number): HostedSearchRequest {
    // Checked again here: the stored values were checked on save and load, but only values
    // that pass go into the URL.
    const problem = lettaBaseUrlProblem(this.baseUrl) ?? lettaAgentIdProblem(this.agentId);
    if (problem) throw new Error(problem);
    const url = new URL(
      `${this.baseUrl}/v1/agents/${encodeURIComponent(this.agentId)}/archival-memory/search`,
    );
    url.searchParams.set("query", query);
    url.searchParams.set("top_k", String(count));
    return { method: "GET", url: url.toString() };
  }

  protected parseSearch(data: unknown): LinkedRemoteItem[] {
    const results = data && typeof data === "object" ? (data as Json).results : undefined;
    if (!Array.isArray(results)) return [];
    const items: LinkedRemoteItem[] = [];
    for (const entry of results.slice(0, LINKED_REMOTE_MAX_ITEMS * 2)) {
      const item = lettaItem(entry);
      if (item) items.push(item);
    }
    return items;
  }
}
