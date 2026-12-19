import {
  LINKED_MEMORY_KIND_LABELS,
  LINKED_MEMORY_MAX_FILES,
  LINKED_MEMORY_MAX_SOURCES,
  type LinkedMemoryActionResult,
  type LinkedMemoryAddRequest,
  type LinkedMemoryAddResult,
  type LinkedMemoryListResult,
  type LinkedMemorySourceKind,
  type LinkedMemorySourceStatus,
  type LinkedMemoryTestSearchHit,
  type LinkedMemoryTestSearchRequest,
  type LinkedMemoryTestSearchResult,
  type LinkedMemoryUpdateRequest,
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
  if (source.state === "indexing") return { tone: "neutral", text: "Indexing…" };
  if (source.state === "error") {
    return { tone: "warning", text: source.problem || "This source cannot be read." };
  }
  const what =
    source.kind === "markdown_file"
      ? count(source.sections, "section", "sections")
      : count(source.files, "note", "notes");
  const when = source.lastIndexedAt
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
  if (source.state === "indexing") return { tone: "neutral", label: "Indexing" };
  if (source.state === "error") return { tone: "warning", label: "Check" };
  return { tone: "success", label: "Ready" };
}

/** The note under a folder with more notes than are indexed, or null. */
export function linkedSourceTruncatedNote(source: LinkedMemorySourceStatus): string | null {
  if (!source.truncated) return null;
  return `Only the first ${LINKED_MEMORY_MAX_FILES.toLocaleString("en-US")} notes are searched.`;
}

export function isLinkedMemoryFull(sources: readonly LinkedMemorySourceStatus[]): boolean {
  return sources.length >= LINKED_MEMORY_MAX_SOURCES;
}

export function anyLinkedSourceIndexing(sources: readonly LinkedMemorySourceStatus[]): boolean {
  return sources.some((source) => source.enabled && source.state === "indexing");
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

/** Link a new source of `kind`. Main opens the picker; a cancelled picker changes nothing. */
export async function addLinkedSource(
  api: LinkedMemoryApi,
  kind: LinkedMemorySourceKind,
): Promise<LinkedActionOutcome> {
  try {
    const result = await api.addLinkedMemorySource({ kind });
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

/** Unlink a source. The user's files stay where they are. */
export async function removeLinkedSource(
  api: LinkedMemoryApi,
  source: Pick<LinkedMemorySourceStatus, "id" | "name">,
): Promise<LinkedActionOutcome> {
  try {
    await api.removeLinkedMemorySource({ id: source.id });
    return {
      removedId: source.id,
      feedback: {
        tone: "success",
        text: `Unlinked "${source.name}". Its files were not changed.`,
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
