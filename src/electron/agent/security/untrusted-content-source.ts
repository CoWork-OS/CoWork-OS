/**
 * Taint for content that did not come from the user's workspace (docs/memory-repo-phase1-design.md
 * §7.3 item 2): web pages, browser pages, mailbox messages, channel history and business-agent
 * replies (PACT, `business://<interface origin>`). Tools that hand
 * such text to the model record it as a sensitive source read; `isUntrustedExternalSource`
 * then classifies the task as having read untrusted content, so an agent memory write after it
 * goes to the memory repo's `inbox.md`, and permission prompts show the recent untrusted read.
 */
import type { SensitiveSourceRef } from "../../../shared/types";

export type UntrustedContentChannel = "web" | "browser" | "mailbox" | "channel" | "business";

/** The part of a URL worth showing: no credentials, query or fragment. */
function displayUrl(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return String(raw || "")
      .split(/[?#]/)[0]
      .slice(0, 300);
  }
}

/**
 * A sensitive-source ref for external content. `location` is a URL (web, browser) or a
 * pseudo path such as `mailbox://<thread>` or `channel://<channel>/<chat>`.
 */
export function untrustedContentSource(
  channel: UntrustedContentChannel,
  location: string,
  tool: string,
): SensitiveSourceRef {
  const isUrl = channel === "web" || channel === "browser";
  return {
    path: isUrl ? displayUrl(location) : String(location || `${channel}://`).slice(0, 300),
    sourceKind: "unknown",
    trustLevel: "untrusted",
    sourceLabel: channel,
    metadata: { tool },
  };
}

/**
 * A reply from a remote agent: external text with no task on this machine to carry sources
 * from. Named for the endpoint's host only (and port), never its path, query or credentials.
 */
export function remoteAgentReplySource(
  endpoint: string | null | undefined,
  tool: string,
): SensitiveSourceRef {
  let host = "";
  try {
    host = new URL(String(endpoint ?? "")).host;
  } catch {
    host = "";
  }
  return {
    path: `remote-agent://${host || "unknown"}`,
    sourceKind: "unknown",
    trustLevel: "untrusted",
    sourceLabel: "remote agent",
    metadata: { tool },
  };
}

/**
 * An imported handoff package: a file whose text (another session's transcript and claims,
 * possibly from another installation) is quoted into a new session's first message. Named by
 * the package id only when it has the plain id shape, never by text the package chose freely.
 */
export function handoffPackageSource(packageId: unknown): SensitiveSourceRef {
  const id =
    typeof packageId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(packageId)
      ? packageId
      : "imported";
  return {
    path: `handoff-package://${id}`,
    sourceKind: "user_imported_external",
    trustLevel: "untrusted",
    sourceLabel: "handoff package",
    metadata: { tool: "handoff_import" },
  };
}

/**
 * Linked notes (docs/linked-memory-design.md): the user linked them, but a vault often holds
 * clipped web pages, pasted mail or files other people sync, so their text counts as external.
 * Named by the source's display name and the note's path inside it.
 */
export function linkedMemorySource(
  sourceName: string,
  file: string | null,
  tool: string,
): SensitiveSourceRef {
  const name = String(sourceName || "linked notes").slice(0, 80);
  return {
    path: `linked-memory://${name}${file ? `/${String(file).slice(0, 200)}` : ""}`,
    sourceKind: "user_imported_external",
    trustLevel: "untrusted",
    sourceLabel: "linked notes",
    metadata: { tool },
  };
}

/** Structural slice of the daemon the tools call. */
interface SensitiveSourceRecorder {
  recordSensitiveSourceRead?(taskId: string, source: SensitiveSourceRef): void;
}

/** Record an untrusted read for the task; never throws (taint is best effort for the tool). */
export function recordUntrustedContentRead(
  daemon: SensitiveSourceRecorder | null | undefined,
  taskId: string,
  channel: UntrustedContentChannel,
  location: string,
  tool: string,
): void {
  try {
    daemon?.recordSensitiveSourceRead?.(taskId, untrustedContentSource(channel, location, tool));
  } catch {
    // A missing runtime (finished task, test daemon) must not fail the read itself.
  }
}

/**
 * Whether a recorded source counts as untrusted external content. This is the one rule every
 * consumer of a run's recent sources applies (permission prompts, memory routing, swarm notes).
 */
export function isUntrustedExternalSource(source: SensitiveSourceRef | null | undefined): boolean {
  return Boolean(
    source && (source.trustLevel === "untrusted" || source.sourceKind !== "workspace_native"),
  );
}

const MAX_INITIAL_UNTRUSTED_SOURCES = 12;

/** Shown in place of a source name that has no visible character. */
const UNNAMED_SOURCE = "unnamed source";

// Source names are shown in permission prompts, so they are reduced to what a reader can see.
// The patterns use property escapes and code points, so this file holds no invisible character.
// Characters that take up room but draw nothing: Hangul fillers and the blank Braille pattern.
const BLANK_GLYPHS = new RegExp(
  `[${String.fromCodePoint(0x115f, 0x1160, 0x3164, 0xffa0, 0x2800)}]+`,
  "gu",
);
// Characters with no width: bidi overrides and marks, joiners, variation selectors, tags.
const ZERO_WIDTH = /[\p{Cf}\p{Default_Ignorable_Code_Point}]+/gu;
// Line breaks, tabs, other control characters and every kind of space.
const SPACING = /[\p{Cc}\p{Z}]+/gu;
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/**
 * Text as a prompt can show it: blank glyphs, line breaks, tabs and control characters become
 * one space (so "a\nb" reads "a b"), zero-width characters are removed. Empty unless at least
 * one letter, digit, punctuation mark or symbol is left to see.
 */
function displayable(value: string, limit: number): string {
  const cleaned = value
    .replace(BLANK_GLYPHS, " ")
    .replace(ZERO_WIDTH, "")
    .replace(SPACING, " ")
    .trim()
    .slice(0, limit)
    .trim();
  return VISIBLE.test(cleaned) ? cleaned : "";
}

/** The only metadata an entry keeps: the name of the tool that recorded the read. */
function recordingTool(metadata: unknown): string {
  const tool =
    metadata && typeof metadata === "object" ? (metadata as { tool?: unknown }).tool : undefined;
  return typeof tool === "string" ? displayable(tool, 80) : "";
}

/**
 * The untrusted sources stored with a task (`AgentConfig.initialUntrustedSources`): content its
 * own prompt quotes, what the run that created it had already read, and what its own run has
 * read since. Reduced to well-formed untrusted refs. Anything that is not marked untrusted is
 * dropped, so the field can only add taint to a run. Names are made safe to display; a name
 * with nothing visible keeps its entry under a placeholder, so cleaning a name never removes
 * taint. Of the metadata only a cleaned tool name is kept.
 */
export function initialUntrustedSourcesForTask(
  agentConfig: { initialUntrustedSources?: unknown } | null | undefined,
): SensitiveSourceRef[] {
  const raw = agentConfig?.initialUntrustedSources;
  if (!Array.isArray(raw)) return [];
  const sources: SensitiveSourceRef[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const ref = entry as Partial<SensitiveSourceRef>;
    if (ref.trustLevel !== "untrusted") continue;
    if (typeof ref.path !== "string" || !ref.path.trim()) continue;
    const path = displayable(ref.path, 300) || UNNAMED_SOURCE;
    const sourceLabel = typeof ref.sourceLabel === "string" ? displayable(ref.sourceLabel, 40) : "";
    const tool = recordingTool(ref.metadata);
    sources.push({
      path,
      sourceKind: "unknown",
      trustLevel: "untrusted",
      ...(sourceLabel ? { sourceLabel } : {}),
      ...(typeof ref.recordedAt === "number" && Number.isFinite(ref.recordedAt)
        ? { recordedAt: ref.recordedAt }
        : {}),
      ...(tool ? { metadata: { tool } } : {}),
    });
    if (sources.length >= MAX_INITIAL_UNTRUSTED_SOURCES) break;
  }
  return sources;
}

/**
 * What a run has read so far, in the form a task created from it carries: only the sources
 * the run itself treats as untrusted (`isUntrustedExternalSource`), newest first so the most
 * recent survive the cap. Trusted workspace reads never propagate. Only the name, label, read
 * time and recording tool are kept; other provenance metadata stays with the run.
 */
function untrustedSourcesRecordedByRun(recorded: unknown): SensitiveSourceRef[] {
  if (!Array.isArray(recorded)) return [];
  const carried: SensitiveSourceRef[] = [];
  for (const entry of [...recorded].reverse()) {
    if (!entry || typeof entry !== "object") continue;
    const ref = entry as SensitiveSourceRef;
    if (!isUntrustedExternalSource(ref)) continue;
    carried.push({
      ...ref,
      // The run counts this entry as untrusted whatever its name looks like, so it is kept.
      path: typeof ref.path === "string" && ref.path.trim() ? ref.path : UNNAMED_SOURCE,
      trustLevel: "untrusted",
    });
  }
  return initialUntrustedSourcesForTask({ initialUntrustedSources: carried });
}

/**
 * A task's stored untrusted sources after `added` reach its run, in the order given: sources
 * its own tools read, or the sources of another run whose text is delivered into it. A source
 * that is trusted, already stored, or arrives when the list is full changes nothing (the task
 * is marked either way); the others are appended. The daemon stores the result with the task
 * record at that moment, so everything later derived from the record (sub-agents, started
 * suggestions, forks, the task's own next run) carries it even when the run is gone.
 */
export function withRecordedUntrustedSources(
  agentConfig: { initialUntrustedSources?: unknown } | null | undefined,
  added: ReadonlyArray<SensitiveSourceRef | null | undefined>,
): { sources: SensitiveSourceRef[]; added: boolean } {
  const stored = mergeInitialUntrustedSources(agentConfig, undefined);
  let sources = stored;
  for (const source of added) {
    if (!source) continue;
    sources = mergeInitialUntrustedSources({ initialUntrustedSources: sources }, undefined, [
      source,
    ]);
  }
  return { sources, added: sources.length > stored.length };
}

/**
 * The task-carried untrusted sources a task derived from `parent` starts with: the ones the
 * parent's own record carries, then what the parent's run has read up to now (`parentRunSources`,
 * the run's recent sensitive sources as recorded), then any the derived task's own config
 * adds. Used where a child or delegate is created, so text the parent hands on never reaches
 * a run that looks clean. The parent's entries come first, so a caller can add sources but
 * cannot push the parent's out of the capped list.
 */
export function mergeInitialUntrustedSources(
  parent: { initialUntrustedSources?: unknown } | null | undefined,
  child: { initialUntrustedSources?: unknown } | null | undefined,
  parentRunSources?: readonly SensitiveSourceRef[] | null,
): SensitiveSourceRef[] {
  const merged: SensitiveSourceRef[] = [];
  for (const source of [
    ...initialUntrustedSourcesForTask(parent),
    ...untrustedSourcesRecordedByRun(parentRunSources),
    ...initialUntrustedSourcesForTask(child),
  ]) {
    if (merged.some((item) => item.path === source.path)) continue;
    merged.push(source);
    if (merged.length >= MAX_INITIAL_UNTRUSTED_SOURCES) break;
  }
  return merged;
}
