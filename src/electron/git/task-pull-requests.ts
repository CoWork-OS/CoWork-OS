import {
  parsePullRequestUrl,
  pullRequestsOpenedIn,
  type PullRequestRef,
  type PullRequestStatusResult,
} from "../../shared/pull-request-follow-up";
import type { PullRequestStatusReader } from "./pull-request-status";

/** Event types that can show a pull request being opened. */
export const PULL_REQUEST_EVENT_TYPES = ["tool_call", "tool_result"] as const;
/** The most recent tool events read per session. */
export const PULL_REQUEST_SCAN_MAX_EVENTS = 4000;
const LIST_FRESH_MS = 10_000;
/** A forced re-read of one session's events happens at most this often. */
const RESCAN_MIN_MS = 3_000;
const MAX_CACHED_TASKS = 100;

type ToolEvent = {
  type?: string;
  legacyType?: string;
  payload?: unknown;
  seq?: number;
  timestamp?: number;
};

function order(event: ToolEvent): number {
  if (typeof event.seq === "number") return event.seq;
  return typeof event.timestamp === "number" ? event.timestamp : 0;
}

/**
 * The pull requests each session opened, read from its own tool events, and their status.
 * A status is only read for a pull request the session opened.
 */
export class TaskPullRequestIndex {
  private readonly lists = new Map<string, { at: number; refs: PullRequestRef[] }>();
  private readonly scanning = new Map<string, Promise<PullRequestRef[]>>();

  constructor(
    private readonly deps: {
      readToolEvents: (taskId: string, types: string[], max: number) => Promise<ToolEvent[]>;
      reader: Pick<PullRequestStatusReader, "read">;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  async list(taskId: string, options: { fresh?: boolean } = {}): Promise<PullRequestRef[]> {
    const cached = this.lists.get(taskId);
    const age = cached ? this.now() - cached.at : Infinity;
    if (cached && (age < RESCAN_MIN_MS || (!options.fresh && age < LIST_FRESH_MS)))
      return cached.refs;
    const pending = this.scanning.get(taskId);
    if (pending) return pending;
    const scan = this.scan(taskId).finally(() => this.scanning.delete(taskId));
    this.scanning.set(taskId, scan);
    return scan;
  }

  private async scan(taskId: string): Promise<PullRequestRef[]> {
    // The latest events of a long session, oldest first (a call before its result).
    const events = await this.deps.readToolEvents(
      taskId,
      [...PULL_REQUEST_EVENT_TYPES],
      PULL_REQUEST_SCAN_MAX_EVENTS,
    );
    const ordered = events
      .map((event, index) => ({ event, index }))
      .sort((a, b) => order(a.event) - order(b.event) || a.index - b.index)
      .map(({ event }) => ({ type: event.legacyType || event.type, payload: event.payload }));
    const refs = pullRequestsOpenedIn(ordered);
    if (this.lists.size >= MAX_CACHED_TASKS && !this.lists.has(taskId)) {
      const oldest = this.lists.keys().next().value;
      if (oldest !== undefined) this.lists.delete(oldest);
    }
    this.lists.set(taskId, { at: this.now(), refs });
    return refs;
  }

  async status(taskId: string, url: unknown, force = false): Promise<PullRequestStatusResult> {
    const ref = parsePullRequestUrl(url);
    if (!ref) throw new Error("Invalid pull request URL");
    const key = ref.url.toLowerCase();
    let refs = await this.list(taskId);
    if (!refs.some((item) => item.url.toLowerCase() === key))
      refs = await this.list(taskId, { fresh: true });
    const opened = refs.find((item) => item.url.toLowerCase() === key);
    if (!opened) throw new Error("This session didn't open that pull request");
    return this.deps.reader.read(opened, { force });
  }
}
