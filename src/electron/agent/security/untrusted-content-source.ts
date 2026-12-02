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

const MAX_INITIAL_UNTRUSTED_SOURCES = 12;

/**
 * The untrusted sources a task's own prompt carries (`AgentConfig.initialUntrustedSources`),
 * reduced to well-formed untrusted refs. Anything that is not marked untrusted is dropped,
 * so the field can only add taint to a run.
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
    const path = typeof ref.path === "string" ? ref.path.trim().slice(0, 300) : "";
    if (!path) continue;
    sources.push({
      path,
      sourceKind: "unknown",
      trustLevel: "untrusted",
      ...(typeof ref.sourceLabel === "string" ? { sourceLabel: ref.sourceLabel.slice(0, 40) } : {}),
      ...(typeof ref.recordedAt === "number" && Number.isFinite(ref.recordedAt)
        ? { recordedAt: ref.recordedAt }
        : {}),
      ...(ref.metadata && typeof ref.metadata === "object" ? { metadata: ref.metadata } : {}),
    });
    if (sources.length >= MAX_INITIAL_UNTRUSTED_SOURCES) break;
  }
  return sources;
}

/**
 * The task-carried untrusted sources a task derived from `parent` starts with: the parent's,
 * plus any the derived task's own config adds. Used where a child or delegate is created, so
 * text from the parent's prompt never reaches a run that looks clean.
 */
export function mergeInitialUntrustedSources(
  parent: { initialUntrustedSources?: unknown } | null | undefined,
  child: { initialUntrustedSources?: unknown } | null | undefined,
): SensitiveSourceRef[] {
  const merged: SensitiveSourceRef[] = [];
  for (const source of [
    ...initialUntrustedSourcesForTask(parent),
    ...initialUntrustedSourcesForTask(child),
  ]) {
    if (merged.some((item) => item.path === source.path)) continue;
    merged.push(source);
    if (merged.length >= MAX_INITIAL_UNTRUSTED_SOURCES) break;
  }
  return merged;
}
