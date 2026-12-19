import {
  LINKED_MEMORY_KIND_LABELS,
  LINKED_MEMORY_MAX_FILES,
  LINKED_MEMORY_MAX_SOURCES,
  type LinkedMemoryActionResult,
  type LinkedMemoryAddRequest,
  type LinkedMemoryAddResult,
  type LinkedMemoryListResult,
  type LinkedMemoryMcpServerChoice,
  type LinkedMemoryMcpServersResult,
  type LinkedMemorySourceKind,
  type LinkedMemorySourceStatus,
  type LinkedMemoryTestSearchHit,
  type LinkedMemoryTestSearchRequest,
  type LinkedMemoryTestSearchResult,
  type LinkedMemoryUpdateRequest,
  isLinkedMemoryRemoteKind,
} from "../../../shared/linked-memory-types";
import { formatRelative } from "./memory-knowledge-model";

/**
 * The Linked memory card's model (docs/linked-memory-design.md): status text and the actions
 * the card runs against `window.electronAPI`, kept free of React so tests call them directly.
 */

/** The host methods the card needs; in a browser session without them the card says so. */
export const LINKED_MEMORY_METHODS = [
  "listLinkedMemorySources",
  "addLinkedMemorySource",
  "updateLinkedMemorySource",
  "removeLinkedMemorySource",
] as const;

/** Poll the list this often while a source is indexing. */
export const LINKED_MEMORY_POLL_MS = 2000;

/** Hits shown under a test search. */
export const LINKED_MEMORY_TEST_HITS_SHOWN = 5;

export type LinkedMemoryApi = {
  listLinkedMemorySources: () => Promise<LinkedMemoryListResult>;
  addLinkedMemorySource: (request: LinkedMemoryAddRequest) => Promise<LinkedMemoryAddResult>;
  updateLinkedMemorySource: (
    request: LinkedMemoryUpdateRequest,
  ) => Promise<LinkedMemoryActionResult>;
  removeLinkedMemorySource: (data: { id: string }) => Promise<{ success: true }>;
  refreshLinkedMemorySource?: (data: { id: string }) => Promise<LinkedMemoryActionResult>;
  testSearchLinkedMemorySource?: (
    request: LinkedMemoryTestSearchRequest,
  ) => Promise<LinkedMemoryTestSearchResult>;
  openLinkedMemorySource?: (data: { id: string }) => Promise<{ success: true }>;
  listLinkedMemoryMcpServers?: () => Promise<LinkedMemoryMcpServersResult>;
};

export type LinkedMemoryFeedback = { tone: "success" | "error"; text: string } | null;

/** The error of a call, without Electron's "Error invoking remote method" prefix. */
export function linkedMemoryErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, "").trim();
  return cleaned || fallback;
}

/** The browser host rejects a method it does not offer with this error. */
export function isUnsupportedHostError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { name?: unknown; code?: unknown };
  return (
    value.name === "UnsupportedBrowserHostMethodError" || value.code === "UNSUPPORTED_CAPABILITY"
  );
}

function count(value: number, one: string, many: string): string {
  return `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;
}

/** One line describing a source's state. */
export function linkedSourceStatusLine(
  source: LinkedMemorySourceStatus,
  now = Date.now(),
): { tone: "success" | "warning" | "neutral"; text: string } {
  if (!source.enabled || source.state === "off") return { tone: "neutral", text: "Off" };
  if (source.state === "not_connected") {
    return { tone: "warning", text: source.problem || "Not connected." };
  }
  if (source.state === "indexing") return { tone: "neutral", text: "Indexing…" };
  if (source.state === "cloning") return { tone: "neutral", text: "Cloning the repository…" };
  if (source.state === "error") {
    return { tone: "warning", text: source.problem || "This source cannot be read." };
  }
  if (isLinkedMemoryRemoteKind(source.kind)) {
    const searched = source.lastIndexedAt
      ? ` · last searched ${formatRelative(source.lastIndexedAt, now)}`
      : "";
    return { tone: "success", text: `Searched live${searched}` };
  }
  const what =
    source.kind === "markdown_file"
      ? count(source.sections, "section", "sections")
      : count(source.files, "note", "notes");
  const when =
    source.kind === "git"
      ? source.lastPulledAt
        ? ` · pulled ${formatRelative(source.lastPulledAt, now)}`
        : ""
      : source.lastIndexedAt
        ? ` · indexed ${formatRelative(source.lastIndexedAt, now)}`
        : "";
  return { tone: "success", text: `${what}${when}` };
}

/** The badge next to a source's name. */
export function linkedSourceBadge(source: LinkedMemorySourceStatus): {
  tone: "success" | "warning" | "neutral";
  label: string;
} {
  if (!source.enabled || source.state === "off") return { tone: "neutral", label: "Off" };
  if (source.state === "not_connected") return { tone: "warning", label: "Not connected" };
  if (source.state === "indexing") return { tone: "neutral", label: "Indexing" };
  if (source.state === "cloning") return { tone: "neutral", label: "Cloning" };
  if (source.state === "error") return { tone: "warning", label: "Check" };
  return { tone: "success", label: "Ready" };
}

/** The note under a folder with more notes than are indexed, or null. */
export function linkedSourceTruncatedNote(source: LinkedMemorySourceStatus): string | null {
  if (!source.truncated) return null;
  return `Only the first ${LINKED_MEMORY_MAX_FILES.toLocaleString("en-US")} notes are searched.`;
}

/** A Git source whose last pull failed (its previous copy is still searched), or null. */
export function linkedSourceSyncNote(source: LinkedMemorySourceStatus): string | null {
  if (source.kind !== "git" || !source.syncError || !source.enabled) return null;
  return `Last pull failed: ${source.syncError}`;
}

/** A remote source whose last search or read failed, or null. */
export function linkedSourceLastErrorNote(source: LinkedMemorySourceStatus): string | null {
  if (!isLinkedMemoryRemoteKind(source.kind) || !source.lastError || !source.enabled) return null;
  return `Last search failed: ${source.lastError}`;
}

/** The notice on a remote source: the search text leaves the device. */
export function linkedRemoteNotice(service: string): string {
  return `Searches send your query to ${service.trim() || "the service"}.`;
}

/** Where a remote source sends its searches, for the notice. */
export function linkedSourceService(source: LinkedMemorySourceStatus): string | null {
  if (!isLinkedMemoryRemoteKind(source.kind)) return null;
  if (source.service) return source.service;
  return source.kind === "notion" ? "Notion" : "the MCP server";
}

/** The second line under a source's name: its kind, and a Git source's remote and branch. */
export function linkedSourceKindLine(source: LinkedMemorySourceStatus): string {
  const label = LINKED_MEMORY_KIND_LABELS[source.kind];
  if (source.kind === "mcp") {
    const tools = [source.searchTool, source.readTool].filter(Boolean).join(", ");
    return [label, source.service, tools].filter(Boolean).join(" · ");
  }
  if (source.kind !== "git" || !source.remoteUrl) return label;
  return `${label} · ${source.remoteUrl}${source.branch ? ` (${source.branch})` : ""}`;
}

export function isLinkedMemoryFull(sources: readonly LinkedMemorySourceStatus[]): boolean {
  return sources.length >= LINKED_MEMORY_MAX_SOURCES;
}

export function anyLinkedSourceIndexing(sources: readonly LinkedMemorySourceStatus[]): boolean {
  return sources.some(
    (source) => source.enabled && (source.state === "indexing" || source.state === "cloning"),
  );
}

/** Replace one source in the list by id (or append it when new). */
export function upsertLinkedSource(
  sources: readonly LinkedMemorySourceStatus[],
  next: LinkedMemorySourceStatus,
): LinkedMemorySourceStatus[] {
  const index = sources.findIndex((source) => source.id === next.id);
  if (index < 0) return [...sources, next];
  return sources.map((source) => (source.id === next.id ? next : source));
}

/** What the card does after an action: the source to put in the list, and feedback. */
export interface LinkedActionOutcome {
  source?: LinkedMemorySourceStatus;
  removedId?: string;
  feedback: LinkedMemoryFeedback;
}

/** What the add form sends for a Git repository. */
export interface LinkedGitAddInput {
  remoteUrl: string;
  branch?: string;
}

/** What the add form sends for an MCP server: its id and the tools to call. */
export interface LinkedMcpAddInput {
  mcpServerId: string;
  searchTool: string;
  readTool?: string;
}

/**
 * Link a new source of `kind`. For a file, folder or vault main opens the picker (a cancelled
 * picker changes nothing); a Git repository sends its URL and optional branch, which main
 * checks before cloning. Notion sends nothing else (main uses the Notion integration); an MCP
 * server sends its id and the names of the tools to call, which main checks.
 */
export async function addLinkedSource(
  api: LinkedMemoryApi,
  kind: LinkedMemorySourceKind,
  git?: LinkedGitAddInput,
  mcp?: LinkedMcpAddInput,
): Promise<LinkedActionOutcome> {
  let request: LinkedMemoryAddRequest = { kind };
  if (kind === "git") {
    const remoteUrl = git?.remoteUrl.trim() ?? "";
    if (!remoteUrl) return { feedback: { tone: "error", text: "Enter the repository URL." } };
    const branch = git?.branch?.trim();
    request = { kind, remoteUrl, ...(branch ? { branch } : {}) };
  }
  if (kind === "mcp") {
    if (!mcp?.mcpServerId) return { feedback: { tone: "error", text: "Choose an MCP server." } };
    if (!mcp.searchTool) return { feedback: { tone: "error", text: "Choose a search tool." } };
    request = {
      kind,
      mcpServerId: mcp.mcpServerId,
      searchTool: mcp.searchTool,
      ...(mcp.readTool ? { readTool: mcp.readTool } : {}),
    };
  }
  try {
    const result = await api.addLinkedMemorySource(request);
    if ("cancelled" in result) return { feedback: null };
    if ("error" in result) return { feedback: { tone: "error", text: result.error } };
    return {
      source: result.source,
      feedback: { tone: "success", text: `Linked "${result.source.name}".` },
    };
  } catch (error) {
    return {
      feedback: {
        tone: "error",
        text: linkedMemoryErrorMessage(
          error,
          `Could not link the ${LINKED_MEMORY_KIND_LABELS[kind].toLowerCase()}.`,
        ),
      },
    };
  }
}

/** Change a source's name, switch or "Show in prompts". */
export async function updateLinkedSource(
  api: LinkedMemoryApi,
  request: LinkedMemoryUpdateRequest,
): Promise<LinkedActionOutcome> {
  try {
    const result = await api.updateLinkedMemorySource(request);
    if ("error" in result) return { feedback: { tone: "error", text: result.error } };
    return { source: result.source, feedback: null };
  } catch (error) {
    return {
      feedback: {
        tone: "error",
        text: linkedMemoryErrorMessage(error, "Could not save the linked source."),
      },
    };
  }
}

export async function refreshLinkedSource(
  api: LinkedMemoryApi,
  id: string,
): Promise<LinkedActionOutcome> {
  if (!api.refreshLinkedMemorySource) {
    return { feedback: { tone: "error", text: "Refresh needs the desktop app." } };
  }
  try {
    const result = await api.refreshLinkedMemorySource({ id });
    if ("error" in result) return { feedback: { tone: "error", text: result.error } };
    return { source: result.source, feedback: null };
  } catch (error) {
    return {
      feedback: {
        tone: "error",
        text: linkedMemoryErrorMessage(error, "Could not refresh the linked source."),
      },
    };
  }
}

/** Unlink a source. The user's files stay where they are; a Git source's copy is deleted. */
export async function removeLinkedSource(
  api: LinkedMemoryApi,
  source: Pick<LinkedMemorySourceStatus, "id" | "name"> &
    Partial<Pick<LinkedMemorySourceStatus, "kind">>,
): Promise<LinkedActionOutcome> {
  try {
    await api.removeLinkedMemorySource({ id: source.id });
    return {
      removedId: source.id,
      feedback: {
        tone: "success",
        text:
          source.kind === "git"
            ? `Unlinked "${source.name}". CoWork's copy was deleted; the repository was not changed.`
            : `Unlinked "${source.name}". Its files were not changed.`,
      },
    };
  } catch (error) {
    return {
      feedback: {
        tone: "error",
        text: linkedMemoryErrorMessage(error, "Could not unlink the source."),
      },
    };
  }
}

export async function openLinkedSource(
  api: LinkedMemoryApi,
  id: string,
): Promise<LinkedMemoryFeedback> {
  if (!api.openLinkedMemorySource) {
    return { tone: "error", text: "Opening a source needs the desktop app." };
  }
  try {
    await api.openLinkedMemorySource({ id });
    return null;
  } catch (error) {
    return { tone: "error", text: linkedMemoryErrorMessage(error, "Could not open the source.") };
  }
}

export type LinkedMcpServersState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; servers: LinkedMemoryMcpServerChoice[] }
  | { status: "error"; text: string };

/** Load the configured MCP servers and their tools for the add form. */
export async function loadLinkedMcpServers(api: LinkedMemoryApi): Promise<LinkedMcpServersState> {
  if (!api.listLinkedMemoryMcpServers) {
    return { status: "error", text: "Linking an MCP server needs the desktop app." };
  }
  try {
    const result = await api.listLinkedMemoryMcpServers();
    return { status: "done", servers: result.servers };
  } catch (error) {
    if (isUnsupportedHostError(error)) {
      return { status: "error", text: "Linking an MCP server needs the desktop app." };
    }
    return {
      status: "error",
      text: linkedMemoryErrorMessage(error, "Could not list the MCP servers."),
    };
  }
}

export type LinkedTestSearchState =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "done"; hits: LinkedMemoryTestSearchHit[] }
  | { status: "error"; text: string };

/** Run a test search; at most LINKED_MEMORY_TEST_HITS_SHOWN hits are kept. */
export async function testSearchLinkedSource(
  api: LinkedMemoryApi,
  id: string,
  query: string,
): Promise<LinkedTestSearchState> {
  const trimmed = query.trim();
  if (!trimmed) return { status: "idle" };
  if (!api.testSearchLinkedMemorySource) {
    return { status: "error", text: "Test search needs the desktop app." };
  }
  try {
    const result = await api.testSearchLinkedMemorySource({ id, query: trimmed });
    if ("error" in result) return { status: "error", text: result.error };
    return { status: "done", hits: result.hits.slice(0, LINKED_MEMORY_TEST_HITS_SHOWN) };
  } catch (error) {
    return { status: "error", text: linkedMemoryErrorMessage(error, "The search failed.") };
  }
}
