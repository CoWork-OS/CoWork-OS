/**
 * MemoryRecall — one recall query over every memory lane (docs/memory-engine.md §4, audit
 * §8.2 "MemoryRecall", RECALL-2/4/8).
 *
 * Lanes:
 *  - `memory`        memory_items (facts, preferences, rules, decisions …), FTS + trust;
 *  - `repo`          the memory repo's markdown entries (docs/memory-repo-phase1-design.md
 *                    §6.3), searched in process; `inbox.md` hits are tagged unreviewed;
 *                    plus the read-only team memory repos that apply to the workspace
 *                    (docs/memory-repo-phase4-design.md §2), hits labelled with the repo;
 *  - `archive`       the episodic `memories` archive (task outcomes, errors, saved notes,
 *                    imports), the existing hybrid search with the Phase 0 visibility filter;
 *  - `conversations` the unified conversation index of earlier tasks;
 *  - `knowledge`     knowledge-graph entities and the `.cowork/` markdown index;
 *
 * Every lane returns its own ranked list; lists are fused with weighted reciprocal-rank
 * fusion (scores of different lanes are never compared directly), duplicates across
 * lanes are merged by normalized text, and the fused score is normalized to [0, 1].
 *
 * Privacy and scope are decided once per lane, in the lane's own query: memory items only
 * from this workspace, global scope, the active task and (when given) the handled contact,
 * never `private` items unless the policy asks; archive rows only when agent-visible
 * (never suppressed or redacted) and from this workspace or a non-private import;
 * conversations, entities and files of this workspace only.
 *
 * `query` has no side effects. A use is counted with `markUsed`, which callers invoke for
 * hits they actually return in full or inject, never for a listing.
 */
import {
  getMemoryRepoBotFile,
  getMemoryRepoSwarmReadPrefix,
  isMemoryRepoReadAllowed,
} from "../security/memory-repo-access";
import * as fs from "fs/promises";
import * as path from "path";
import { createLogger } from "../utils/logger";
import {
  MemorySourceRecheckService,
  SOURCE_CHANGED_NOTE,
  type MemorySourceFlag,
} from "./MemorySourceRecheckService";
import { extractFtsTerms, foldForMatch, isFtsStopword, termCoverage } from "../database/fts-query";
import type { Memory, MemorySearchResult } from "../database/repositories";
import type {
  MemoryRecall,
  MemoryRecallHit,
  MemoryRecallLane,
  MemoryRecallPolicy,
  MemoryRecallQuery,
} from "./memory-engine-contracts";
import type { MemoryItemRecallRequest, MemoryItemRecallRow } from "./memory-recall-sql";
import { redactSensitiveMarkdownContent } from "./markdown-index-sql";
import { containsSecret } from "./sensitive-content";
import { MemoryRepoService } from "./repo/MemoryRepoService";
import {
  MEMORY_REPO_INBOX_FILE,
  isBotRepoPath,
  isSwarmRepoPath,
  memoryRepoRef,
  parseMemoryRepoEntries,
  parseMemoryRepoRef,
  parseTeamMemoryRef,
  splitLines,
  teamMemoryRef,
  type MemoryRepoEntry,
} from "./repo/memory-repo-format";
import { teamMemoryReposFor } from "./repo/memory-repo-team";
import { LinkedMemoryRegistry } from "./linked/LinkedMemoryRegistry";
import type { LinkedNotesSource, LinkedSearchHit } from "./linked/LocalNotesSource";
import type { LinkedNoteSection } from "./linked/linked-markdown";
import {
  linkedMemoryRef,
  parseLinkedMemoryRef,
  parseLinkedRemoteItemFile,
} from "./linked/linked-memory-refs";
import { cleanLinkedRemoteError } from "./linked/linked-remote";
import { MEMORY_ITEM_TRUST, type MemoryItem, type MemoryItemSource } from "./memory-items-types";
import { hasReservedImportPrefix } from "./memory-visibility";
import { MemoryService } from "./MemoryService";
import { MemoryObservationService } from "./MemoryObservationService";
import { DurableContextService } from "./DurableContextService";
import { KnowledgeGraphService } from "../knowledge-graph/KnowledgeGraphService";
import { MemoryFeaturesManager } from "../settings/memory-features-manager";

const logger = createLogger("MemoryRecall");

/** Tool-level scopes; `memory` covers both fact lanes (items and archive). */
export const MEMORY_RECALL_SCOPES = ["memory", "conversations", "knowledge"] as const;
export type MemoryRecallScope = (typeof MEMORY_RECALL_SCOPES)[number];
export const DEFAULT_MEMORY_RECALL_SCOPES: readonly MemoryRecallScope[] = [
  "memory",
  "conversations",
  "knowledge",
];

export const MEMORY_RECALL_DEFAULT_LIMIT = 10;
export const MEMORY_RECALL_MAX_LIMIT = 30;
/** Characters of one hit's content in a `full` result. */
export const MEMORY_RECALL_FULL_CHARS = 4000;
const SNIPPET_CHARS = 240;
const TITLE_CHARS = 90;
/** Reciprocal-rank-fusion constant (Cormack et al.). */
const RRF_K = 60;

/**
 * Lane weights for fusion: the curated fact store first, then episodic memory, then
 * conversations and documents. Imported archive rows (other workspaces) count half, so
 * they never tie this workspace's own results (RECALL-8).
 */
export const MEMORY_RECALL_LANE_WEIGHTS: Readonly<Record<MemoryRecallLane, number>> = {
  memory: 1,
  repo: 1,
  archive: 0.8,
  conversations: 0.7,
  knowledge: 0.6,
  // The user's own notes kept elsewhere: below saved facts, beside the archive.
  linked: 0.8,
};
const IMPORTED_ARCHIVE_FACTOR = 0.5;
/** Lines of a memory repo file returned around an entry by `detail: "full"`. */
export const MEMORY_REPO_FULL_LINES = 80;
const UNREVIEWED_PREFIX = "[unreviewed] ";
/** A memory whose file or connector record changed after it was saved (WP15). */
const SOURCE_CHANGED_PREFIX = `[${SOURCE_CHANGED_NOTE}] `;

function sourceChangedProvenance(flag: MemorySourceFlag): Record<string, unknown> {
  return {
    sourceChanged: {
      source: flag.sourceKey,
      kind: flag.sourceKind,
      changedAt: new Date(flag.changedAt).toISOString().slice(0, 10),
    },
  };
}
const teamPrefix = (name: string) => `[team ${name}] `;
const linkedPrefix = (name: string) => `[linked ${name}] `;

/** Lowest trust admitted by default: everything but `third_party`. */
const DEFAULT_MIN_TRUST = MEMORY_ITEM_TRUST.inferred;

/**
 * The distinctive terms of a recall query (stopwords dropped), used to damp candidates that
 * matched only one weak term. Fewer than two such terms: no damping.
 */
function queryFocusTerms(text: string | undefined): string[] {
  const terms = extractFtsTerms(String(text || ""), { maxTerms: 12 }).filter(
    (term) => !isFtsStopword(term),
  );
  return terms.length >= 2 ? terms : [];
}

/**
 * Weight of a candidate by how many of the query's distinctive terms its text contains:
 * every lane ranks by its own score, and rank fusion alone lets a one-term match in a
 * strong lane outrank a full match in a weaker lane.
 */
function coverageFactor(content: string, focusTerms: string[]): number {
  if (focusTerms.length === 0) return 1;
  return COVERAGE_FLOOR + (1 - COVERAGE_FLOOR) * termCoverage(content, focusTerms);
}
const COVERAGE_FLOOR = 0.4;

export function lanesForScopes(scopes: Iterable<string> | undefined): MemoryRecallLane[] {
  const requested = new Set(
    [...(scopes ?? DEFAULT_MEMORY_RECALL_SCOPES)].filter((scope): scope is MemoryRecallScope =>
      (MEMORY_RECALL_SCOPES as readonly string[]).includes(scope),
    ),
  );
  if (requested.size === 0) {
    for (const scope of DEFAULT_MEMORY_RECALL_SCOPES) requested.add(scope);
  }
  const lanes: MemoryRecallLane[] = [];
  if (requested.has("memory")) lanes.push("memory", "repo", "archive", "linked");
  if (requested.has("conversations")) lanes.push("conversations");
  if (requested.has("knowledge")) lanes.push("knowledge");
  return lanes;
}

export interface KnowledgeEntityHit {
  id: string;
  name: string;
  type?: string;
  description?: string;
  observations?: string[];
  confidence?: number;
  createdAt: number;
  score: number;
}

export interface ConversationRecallHit {
  id: string;
  taskId: string;
  role: string;
  type: string;
  snippet: string;
  timestamp: number;
  score: number;
}

/**
 * Read access to the memory repo for the `repo` lane: the running `MemoryRepoService` in
 * production (only while it is ready), a fake in tests.
 */
export interface MemoryRepoRecallSource {
  /** Root-relative markdown paths (`.git` and hidden entries skipped, capped). */
  listFiles(): Promise<string[]>;
  /** A file's text, or null when missing or unsafe. */
  readFile(relPath: string): Promise<string | null>;
  /** Changes when the file changes (mtime and size), so parsed entries can be cached. */
  stamp(relPath: string): Promise<string | null>;
}

/** A read-only team memory repo searched by the `repo` lane. */
export interface TeamMemoryRecallSource {
  name: string;
  source: MemoryRepoRecallSource;
}

/**
 * A linked memory source searched by the `linked` lane (docs/linked-memory-design.md §3.1):
 * the registry's `LocalNotesSource` or `GitNotesSource` in production, a fake in tests.
 */
export type LinkedMemoryRecallSource = Pick<
  LinkedNotesSource,
  "id" | "name" | "kind" | "search" | "readSection" | "remote"
>;

/**
 * Whether a remote linked source may be asked for this request (docs/linked-memory-design.md
 * §4): not in tasks from gateway channels unless the source opts in. Local sources always may.
 */
export function linkedSourceAllowed(
  source: Pick<LinkedMemoryRecallSource, "remote">,
  request: Pick<MemoryRecallQuery, "surface" | "fromGatewayChannel">,
): boolean {
  if (!source.remote) return true;
  const fromChannel = request.fromGatewayChannel === true || request.surface === "channel_private";
  return !fromChannel || source.remote.allowInChannels;
}

/** Backends of the lanes. Production wiring is `defaultMemoryRecallDeps`; tests inject fakes. */
export interface MemoryRecallDeps {
  searchItems(request: MemoryItemRecallRequest): Promise<MemoryItemRecallRow[]>;
  markItemsUsed(ids: string[]): Promise<void>;
  searchArchive(workspaceId: string, query: string, limit: number): Promise<MemorySearchResult[]>;
  archiveDetails(ids: string[]): Promise<Memory[]>;
  archiveHiddenIds(ids: string[]): Promise<Set<string>>;
  recordArchiveUse(ids: string[]): void;
  searchConversation(args: {
    workspaceId: string;
    taskId?: string;
    query: string;
    limit: number;
  }): Promise<ConversationRecallHit[]>;
  describeConversation(args: {
    workspaceId: string;
    id: string;
  }): Promise<{ id: string; taskId: string; text: string; timestamp: number } | null>;
  searchKnowledgeGraph(
    workspaceId: string,
    query: string,
    limit: number,
  ): Promise<KnowledgeEntityHit[]>;
  getKnowledgeEntity(workspaceId: string, id: string): Promise<KnowledgeEntityHit | null>;
  searchMarkdown(
    workspaceId: string,
    kitRoot: string,
    query: string,
    limit: number,
    readGuard?: (absolutePath: string) => boolean,
  ): Promise<MemorySearchResult[]>;
  readTextFile(absolutePath: string): Promise<string>;
  /** The memory repo, or null when it is off or not ready (the `repo` lane is skipped). */
  memoryRepo?(): MemoryRepoRecallSource | null;
  /** Team memory repos that apply to the workspace (empty when none or not readable). */
  teamMemoryRepos?(workspaceId: string | null | undefined): TeamMemoryRecallSource[];
  /** Linked memory sources that apply to the workspace (empty when none or not allowed). */
  linkedSources?(workspaceId: string | null | undefined): LinkedMemoryRecallSource[];
  /** Feature toggles from Memory settings; a lane switched off is skipped. */
  laneEnabled(lane: MemoryRecallLane): boolean;
  now(): number;
}

export interface MemoryRecallResult {
  hits: MemoryRecallHit[];
  /** Lanes that were queried. */
  lanes: MemoryRecallLane[];
  /** Lanes that failed, with a short reason; their hits are missing from `hits`. */
  laneErrors: Partial<Record<MemoryRecallLane, string>>;
  /** Refs that were asked for (ids) but are unknown or not visible here. */
  missing: string[];
}

interface LaneCandidate {
  lane: MemoryRecallLane;
  ref: string;
  title: string;
  content: string;
  source: MemoryRecallHit["source"];
  createdAt: number;
  kind?: string;
  provenance: Record<string, unknown>;
  item?: MemoryItem;
  /** Multiplier of the lane weight for this candidate (imports). */
  weightFactor?: number;
}

function collapse(text: string): string {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function cut(text: string, max: number): string {
  const value = collapse(text);
  if (value.length <= max) return value;
  const slice = value.slice(0, max);
  const space = slice.lastIndexOf(" ");
  return `${(space > max * 0.6 ? slice.slice(0, space) : slice).trimEnd()}…`;
}

/** Cut long text at a word boundary, keeping its line structure (full content). */
function truncateKeepingLines(text: string, max: number): string {
  const value = String(text || "").trim();
  if (value.length <= max) return value;
  const slice = value.slice(0, max);
  const space = slice.search(/\s\S*$/);
  return `${(space > max * 0.6 ? slice.slice(0, space) : slice).trimEnd()}…`;
}

function titleOf(text: string): string {
  const firstLine = String(text || "")
    .split(/\n/)
    .map((line) => line.replace(/^[#>*\-\s]+/, "").trim())
    .find(Boolean);
  return cut(firstLine || text, TITLE_CHARS);
}

export function estimateRecallTokens(text: string): number {
  return Math.max(1, Math.ceil(String(text || "").length / 4));
}

/** Key used to merge the same text found in two lanes. */
function dedupeKey(text: string): string {
  return foldForMatch(collapse(text))
    .replace(/[^\p{L}\p{N} ]+/gu, "")
    .slice(0, 160);
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error ?? "unknown error")).slice(0, 200);
}

function trustOfSource(source: MemoryItemSource | undefined): number {
  return source ? MEMORY_ITEM_TRUST[source] : 0;
}

/** Parse a lane-qualified ref; bare uuids are memory items, bare `md:` / `dce_` ids map too. */
export function parseRecallRef(
  raw: string,
): { lane: MemoryRecallLane; kind: string; id: string } | null {
  const ref = String(raw || "").trim();
  if (!ref) return null;
  const colon = ref.indexOf(":");
  const prefix = colon > 0 ? ref.slice(0, colon) : "";
  const rest = colon > 0 ? ref.slice(colon + 1) : ref;
  switch (prefix) {
    case "memory":
      return rest ? { lane: "memory", kind: "item", id: rest } : null;
    case "archive":
      return rest ? { lane: "archive", kind: "archive", id: rest } : null;
    case "event":
      return rest ? { lane: "conversations", kind: "event", id: rest } : null;
    case "kg":
      return rest ? { lane: "knowledge", kind: "kg", id: rest } : null;
    case "doc":
      return rest ? { lane: "knowledge", kind: "doc", id: rest } : null;
    case "repo": {
      const repoRef = parseMemoryRepoRef(ref);
      return repoRef
        ? { lane: "repo", kind: "repo", id: `${repoRef.path}#L${repoRef.line}` }
        : null;
    }
    case "linked": {
      // The source id is checked against the applicable sources when the ref is expanded.
      return parseLinkedMemoryRef(ref) ? { lane: "linked", kind: "linked", id: rest } : null;
    }
    case "team": {
      // The name is checked against the configured repos when the ref is expanded.
      const teamRef = parseTeamMemoryRef(ref);
      return teamRef
        ? { lane: "repo", kind: "team", id: `${teamRef.name}:${teamRef.path}#L${teamRef.line}` }
        : null;
    }
    default:
      if (/^dc[es]_[A-Za-z0-9_-]+$/.test(ref))
        return { lane: "conversations", kind: "event", id: ref };
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref)) {
        // A bare uuid: memory items and archive rows both use uuids; try both.
        return { lane: "memory", kind: "uuid", id: ref };
      }
      return null;
  }
}

export class MemoryRecallService implements MemoryRecall {
  private static defaultInstance: MemoryRecallService | null = null;
  /** Parsed memory repo files by path, reused while the file stamp is unchanged. */
  private readonly repoFileCache = new Map<string, { stamp: string; entries: MemoryRepoEntry[] }>();

  constructor(private readonly deps: MemoryRecallDeps) {}

  /** The process-wide recall over the production lanes. */
  static getDefault(): MemoryRecallService {
    if (!this.defaultInstance) {
      this.defaultInstance = new MemoryRecallService(defaultMemoryRecallDeps());
    }
    return this.defaultInstance;
  }

  /** Install a recall (tests) or reset to the default with null. */
  static setDefault(instance: MemoryRecallService | null): void {
    this.defaultInstance = instance;
  }

  async query(request: MemoryRecallQuery): Promise<MemoryRecallHit[]> {
    const result = await this.recall(request);
    const failed = Object.keys(result.laneErrors).length;
    if (failed > 0 && failed === result.lanes.length) {
      throw new Error(
        `Memory recall is unavailable: ${Object.values(result.laneErrors).join("; ")}`,
      );
    }
    return result.hits;
  }

  /** `query` plus the lanes that ran or failed and the refs that were not found. */
  async recall(request: MemoryRecallQuery): Promise<MemoryRecallResult> {
    // Every lane can carry owner context, including ID expansion.
    // Channel callers must present trusted owner evidence before any backend is read.
    if (
      request.surface === "channel_group" ||
      (request.surface === "channel_private" && request.gatewaySenderIsOwner !== true)
    ) {
      return { hits: [], lanes: [], laneErrors: {}, missing: [] };
    }
    const limit = Math.max(
      1,
      Math.min(MEMORY_RECALL_MAX_LIMIT, Math.floor(request.limit ?? MEMORY_RECALL_DEFAULT_LIMIT)),
    );
    const requestedLanes = request.lanes?.length
      ? [...new Set(request.lanes)]
      : lanesForScopes(DEFAULT_MEMORY_RECALL_SCOPES);
    const lanes = requestedLanes.filter((lane) => this.laneAvailable(lane, request));
    const ids = (request.ids ?? []).map((id) => String(id || "").trim()).filter(Boolean);
    if (ids.length > 0) {
      return this.expand(request, ids.slice(0, MEMORY_RECALL_MAX_LIMIT), lanes);
    }

    const perLane = Math.min(MEMORY_RECALL_MAX_LIMIT, limit * 2);
    const laneErrors: MemoryRecallResult["laneErrors"] = {};
    const lists = await Promise.all(
      lanes.map(async (lane) => {
        try {
          return await this.runLane(lane, request, perLane);
        } catch (error) {
          laneErrors[lane] = errorText(error);
          logger.warn(`Recall lane ${lane} failed:`, error);
          return [] as LaneCandidate[];
        }
      }),
    );
    const hits = this.fuse(lists, limit, request.detail === "full", queryFocusTerms(request.text));
    return { hits, lanes, laneErrors, missing: [] };
  }

  async markUsed(refs: string[]): Promise<void> {
    const itemIds: string[] = [];
    const archiveIds: string[] = [];
    for (const ref of refs) {
      const parsed = parseRecallRef(ref);
      if (!parsed) continue;
      if (parsed.lane === "memory" && parsed.kind === "item") itemIds.push(parsed.id);
      if (parsed.lane === "archive") archiveIds.push(parsed.id);
    }
    if (archiveIds.length > 0) {
      try {
        this.deps.recordArchiveUse(archiveIds);
      } catch (error) {
        logger.warn("Recording archive use failed:", error);
      }
    }
    if (itemIds.length > 0) {
      try {
        await this.deps.markItemsUsed(itemIds);
      } catch (error) {
        logger.warn("Recording memory item use failed:", error);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Lanes
  // ---------------------------------------------------------------------------

  private laneAvailable(lane: MemoryRecallLane, request: MemoryRecallQuery): boolean {
    if (lane === "repo") {
      const any =
        Boolean(this.deps.memoryRepo?.()) ||
        (this.deps.teamMemoryRepos?.(request.workspaceId) ?? []).length > 0;
      return any && this.deps.laneEnabled(lane);
    }
    if (lane === "linked") {
      const any = this.linkedSourcesFor(request).length > 0;
      return any && this.deps.laneEnabled(lane);
    }
    return this.deps.laneEnabled(lane);
  }

  private async runLane(
    lane: MemoryRecallLane,
    request: MemoryRecallQuery,
    limit: number,
  ): Promise<LaneCandidate[]> {
    const text = String(request.text || "").trim();
    switch (lane) {
      case "memory":
        return this.memoryLane(request, text, limit);
      case "repo":
        return text ? this.repoLane(text, limit, request.workspaceId) : [];
      case "archive":
        return text && request.workspaceId
          ? this.archiveLane(request.workspaceId, text, limit)
          : [];
      case "conversations":
        return text && request.workspaceId ? this.conversationLane(request, text, limit) : [];
      case "knowledge":
        return text && request.workspaceId ? this.knowledgeLane(request, text, limit) : [];
      case "linked":
        return text ? this.linkedLane(text, limit, request) : [];
      default:
        return [];
    }
  }

  private itemRequest(
    request: MemoryRecallQuery,
    text: string,
    limit: number,
  ): MemoryItemRecallRequest {
    const minTrust =
      request.minSource !== undefined
        ? trustOfSource(request.minSource)
        : request.contactRef
          ? MEMORY_ITEM_TRUST.third_party
          : DEFAULT_MIN_TRUST;
    return {
      workspaceId: request.workspaceId,
      query: text,
      ...(request.taskId ? { taskId: request.taskId } : {}),
      ...(request.contactRef ? { contactRef: request.contactRef } : {}),
      ...(request.kinds?.length ? { kinds: request.kinds } : {}),
      ...(request.scopes?.length ? { scopes: request.scopes } : {}),
      minTrust,
      includePrivate: request.policy?.includePrivate === true,
      limit,
      now: this.deps.now(),
    };
  }

  private async memoryLane(
    request: MemoryRecallQuery,
    text: string,
    limit: number,
  ): Promise<LaneCandidate[]> {
    const rows = await this.deps.searchItems(this.itemRequest(request, text, limit));
    // Lane-internal order: lexical relevance (relative to the best match), then trust and
    // pin; a listing (no text) keeps the store's pinned / trusted / recent order.
    const best = Math.max(0, ...rows.map((row) => row.lexical));
    const ranked = text
      ? rows
          .map((row) => ({
            row,
            score:
              (best > 0 ? row.lexical / best : row.coverage) * 0.65 +
              row.coverage * 0.1 +
              row.item.trust * 0.2 +
              (row.item.pinned ? 0.05 : 0),
          }))
          .sort((a, b) => b.score - a.score)
          .map((entry) => entry.row)
      : rows;
    return ranked.map((row) => this.itemCandidate(row.item));
  }

  private itemCandidate(item: MemoryItem): LaneCandidate {
    const sourceChanged = MemorySourceRecheckService.getDefault().flagForItem(item.id);
    const content = `${sourceChanged ? SOURCE_CHANGED_PREFIX : ""}${item.content}`;
    return {
      lane: "memory",
      ref: `memory:${item.id}`,
      title: titleOf(content),
      content,
      source: item.source,
      createdAt: item.updatedAt || item.createdAt,
      kind: item.kind,
      item,
      provenance: {
        scope: item.scope,
        source: item.source,
        trust: item.trust,
        ...(item.pinned ? { pinned: true } : {}),
        ...(item.subjectKey && !/^[a-z_]+:[0-9a-f]{16}$/.test(item.subjectKey)
          ? { subject: item.subjectKey }
          : {}),
        ...(typeof item.sourceRef.store === "string" ? { store: item.sourceRef.store } : {}),
        ...(sourceChanged ? sourceChangedProvenance(sourceChanged) : {}),
      },
    };
  }

  /**
   * Entries of the memory repo and the applicable team repos ranked by how many of the
   * query's terms they contain (stopwords dropped as in the fusion damping), then shorter
   * entries, then newest first. Files are parsed once per change.
   */
  private async repoLane(
    text: string,
    limit: number,
    workspaceId: string | null | undefined,
  ): Promise<LaneCandidate[]> {
    const repo = this.deps.memoryRepo?.() ?? null;
    const teams = this.deps.teamMemoryRepos?.(workspaceId) ?? [];
    if (!repo && teams.length === 0) return [];
    const terms = extractFtsTerms(text, { maxTerms: 12, dropStopwords: true });
    if (terms.length === 0) return [];
    const sources: Array<{ team: string | null; source: MemoryRepoRecallSource }> = [
      ...(repo ? [{ team: null, source: repo }] : []),
      ...teams.map((entry) => ({ team: entry.name, source: entry.source })),
    ];
    const live = new Set<string>();
    const scored: Array<{ candidate: LaneCandidate; coverage: number; density: number }> = [];
    for (const { team, source } of sources) {
      for (const file of await source.listFiles()) {
        const cacheKey = team === null ? file : `team:${team}:${file}`;
        live.add(cacheKey);
        for (const entry of await this.repoEntries(source, file, cacheKey)) {
          const coverage = termCoverage(entry.text, terms);
          if (coverage === 0) continue;
          scored.push({
            candidate:
              team === null
                ? this.repoCandidate(file, entry, entry.text)
                : this.teamCandidate(team, file, entry, entry.text),
            coverage,
            // Shorter entries carry less unrelated text per matched term.
            density: 1 / Math.max(1, entry.text.length),
          });
        }
      }
    }
    for (const cached of this.repoFileCache.keys()) {
      if (!live.has(cached)) this.repoFileCache.delete(cached);
    }
    return scored
      .sort(
        (a, b) =>
          b.coverage - a.coverage ||
          b.density - a.density ||
          b.candidate.createdAt - a.candidate.createdAt,
      )
      .slice(0, limit)
      .map((entry) => entry.candidate);
  }

  private async repoEntries(
    repo: MemoryRepoRecallSource,
    file: string,
    cacheKey: string = file,
  ): Promise<MemoryRepoEntry[]> {
    const stamp = await repo.stamp(file).catch(() => null);
    const cached = stamp ? this.repoFileCache.get(cacheKey) : undefined;
    if (cached && cached.stamp === stamp) return cached.entries;
    const entries = parseMemoryRepoEntries((await repo.readFile(file)) ?? "");
    if (stamp) this.repoFileCache.set(cacheKey, { stamp, entries });
    else this.repoFileCache.delete(cacheKey);
    return entries;
  }

  /**
   * Sections of the applicable linked sources, ranked across sources by how many query terms
   * they contain, then shorter sections, then newer files. A source that fails (a remote one
   * that times out) is skipped; the lane fails only when every source does. Remote sources
   * are not asked when the text holds a secret value: the query would leave the device.
   */
  private async linkedLane(
    text: string,
    limit: number,
    request: MemoryRecallQuery,
  ): Promise<LaneCandidate[]> {
    const withSecret = containsSecret(text);
    const sources = this.linkedSourcesFor(request).filter(
      (source) => !(withSecret && source.remote),
    );
    if (sources.length === 0) return [];
    const errors: string[] = [];
    const lists = await Promise.all(
      sources.map(async (source) => {
        try {
          return (await source.search(text, limit)).map((hit) => ({ source, hit }));
        } catch (error) {
          // A remote error may echo the request or a token: redacted and capped first.
          errors.push(source.remote ? cleanLinkedRemoteError(error) : errorText(error));
          return [];
        }
      }),
    );
    if (errors.length === sources.length) throw new Error(errors.join("; "));
    if (errors.length > 0) logger.warn(`Linked memory sources failed: ${errors.join("; ")}`);
    return lists
      .flat()
      .sort(
        (a, b) =>
          b.hit.coverage - a.hit.coverage ||
          a.hit.section.text.length - b.hit.section.text.length ||
          b.hit.mtimeMs - a.hit.mtimeMs,
      )
      .slice(0, limit)
      .map(({ source, hit }) => this.linkedCandidate(source, hit));
  }

  /** Linked sources that apply to the workspace and may be asked for this request. */
  private linkedSourcesFor(request: MemoryRecallQuery): LinkedMemoryRecallSource[] {
    return (this.deps.linkedSources?.(request.workspaceId) ?? []).filter((source) =>
      linkedSourceAllowed(source, request),
    );
  }

  /** A linked note section, labelled with its source; read-only and counted as external text. */
  private linkedCandidate(
    source: LinkedMemoryRecallSource,
    hit: Pick<LinkedSearchHit, "file" | "mtimeMs"> & { section: LinkedNoteSection },
  ): LaneCandidate {
    const body = redactSensitiveMarkdownContent(hit.section.text);
    const content = `${linkedPrefix(source.name)}${hit.section.title}\n${body}`;
    return {
      lane: "linked",
      ref: linkedMemoryRef(source.id, hit.file, hit.section.index),
      title: titleOf(`${linkedPrefix(source.name)}${hit.section.title}`),
      content,
      source: "import",
      createdAt: Math.round(hit.mtimeMs) || 0,
      kind: "note",
      provenance: {
        store: "linked_memory",
        linkedSource: source.name,
        sourceKind: source.kind,
        file: hit.file,
        line: hit.section.line,
        ...(source.remote ? { remoteService: source.remote.service } : {}),
      },
    };
  }

  /** A team repo entry: written by teammates, labelled with the repo, never this user's. */
  private teamCandidate(
    team: string,
    file: string,
    entry: MemoryRepoEntry,
    content: string,
  ): LaneCandidate {
    const added = entry.metadata.added ? Date.parse(entry.metadata.added) : NaN;
    const text = `${teamPrefix(team)}${redactSensitiveMarkdownContent(content)}`;
    return {
      lane: "repo",
      ref: teamMemoryRef(team, file, entry.line),
      title: titleOf(text),
      content: text,
      source: "third_party",
      createdAt: Number.isFinite(added) ? added : 0,
      ...(entry.kind ? { kind: entry.kind } : {}),
      provenance: {
        store: "team_memory",
        team,
        file,
        line: entry.line,
        by: entry.by,
        ...(entry.metadata.added ? { added: entry.metadata.added } : {}),
      },
    };
  }

  private repoCandidate(file: string, entry: MemoryRepoEntry, content: string): LaneCandidate {
    const unreviewed = file === MEMORY_REPO_INBOX_FILE;
    const added = entry.metadata.added ? Date.parse(entry.metadata.added) : NaN;
    const sourceChanged = MemorySourceRecheckService.getDefault().flagForRepoEntry(
      file,
      entry.hash,
    );
    // Hand-written secrets are not redacted on disk (the user's file); recall never shows them.
    const text = `${unreviewed ? UNREVIEWED_PREFIX : ""}${sourceChanged ? SOURCE_CHANGED_PREFIX : ""}${redactSensitiveMarkdownContent(content)}`;
    return {
      lane: "repo",
      ref: memoryRepoRef(file, entry.line),
      title: titleOf(text),
      content: text,
      source: entry.by === "user" ? "user_stated" : "inferred",
      createdAt: Number.isFinite(added) ? added : 0,
      ...(entry.kind ? { kind: entry.kind } : {}),
      provenance: {
        store: "memory_repo",
        file,
        line: entry.line,
        by: entry.by,
        ...(entry.metadata.source ? { source: entry.metadata.source } : {}),
        ...(entry.metadata.added ? { added: entry.metadata.added } : {}),
        ...(entry.metadata.workspace ? { workspace: entry.metadata.workspace } : {}),
        ...(unreviewed ? { unreviewed: true } : {}),
        ...(sourceChanged ? sourceChangedProvenance(sourceChanged) : {}),
      },
    };
  }

  private async archiveLane(
    workspaceId: string,
    text: string,
    limit: number,
  ): Promise<LaneCandidate[]> {
    const results = await this.deps.searchArchive(workspaceId, text, limit);
    return results
      .filter((result) => result.source !== "markdown")
      .map((result) =>
        this.archiveCandidate(
          result.id,
          result.snippet,
          result.type,
          result.createdAt,
          result.taskId,
        ),
      );
  }

  private archiveCandidate(
    id: string,
    content: string,
    type: string,
    createdAt: number,
    taskId?: string,
  ): LaneCandidate {
    const imported = hasReservedImportPrefix(content);
    return {
      lane: "archive",
      ref: `archive:${id}`,
      title: titleOf(content),
      content,
      source: imported ? "import" : "system",
      createdAt,
      kind: type,
      provenance: {
        store: "archive",
        ...(taskId ? { taskId } : {}),
        ...(imported ? { imported: true } : {}),
      },
      ...(imported ? { weightFactor: IMPORTED_ARCHIVE_FACTOR } : {}),
    };
  }

  private async conversationLane(
    request: MemoryRecallQuery,
    text: string,
    limit: number,
  ): Promise<LaneCandidate[]> {
    const workspaceId = request.workspaceId as string;
    const onlyTask = request.policy?.conversationTaskId;
    const excludeTask =
      !onlyTask && request.policy?.excludeActiveTaskConversation !== false
        ? request.taskId
        : undefined;
    const hits = await this.deps.searchConversation({
      workspaceId,
      ...(onlyTask ? { taskId: onlyTask } : {}),
      query: text,
      limit: excludeTask ? limit + 10 : limit,
    });
    return hits
      .filter((hit) => !excludeTask || hit.taskId !== excludeTask)
      .slice(0, limit)
      .map((hit) => ({
        lane: "conversations" as const,
        ref: `event:${hit.id}`,
        title: titleOf(hit.snippet),
        content: hit.snippet,
        source: "event" as const,
        createdAt: hit.timestamp,
        kind: hit.role,
        provenance: { taskId: hit.taskId, role: hit.role, type: hit.type },
      }));
  }

  private async knowledgeLane(
    request: MemoryRecallQuery,
    text: string,
    limit: number,
  ): Promise<LaneCandidate[]> {
    const workspaceId = request.workspaceId as string;
    const policy = request.policy;
    const workspacePath = policy?.workspacePath;
    const [entities, documents] = await Promise.all([
      this.deps.searchKnowledgeGraph(workspaceId, text, limit).catch((error) => {
        logger.debug?.("Knowledge graph recall failed:", error);
        return [] as KnowledgeEntityHit[];
      }),
      workspacePath
        ? this.deps.searchMarkdown(
            workspaceId,
            path.join(workspacePath, ".cowork"),
            text,
            limit,
            policy?.readGuard,
          )
        : Promise.resolve([] as MemorySearchResult[]),
    ]);
    const entityCandidates = entities.map((entity) => this.entityCandidate(entity, false));
    const documentCandidates = documents
      .filter(
        (doc): doc is Extract<MemorySearchResult, { source: "markdown" }> =>
          doc.source === "markdown",
      )
      .map((doc) => ({
        lane: "knowledge" as const,
        ref: `doc:${doc.startLine}-${doc.endLine}:${doc.path}`,
        title: `${doc.path}:${doc.startLine}`,
        content: doc.snippet,
        source: "document" as const,
        createdAt: doc.createdAt,
        kind: "document",
        provenance: { path: `.cowork/${doc.path}`, startLine: doc.startLine, endLine: doc.endLine },
      }));
    // Interleave the sources so one of them cannot crowd out the other.
    const merged: LaneCandidate[] = [];
    const sources = [entityCandidates, documentCandidates];
    for (let index = 0; merged.length < limit; index += 1) {
      let added = false;
      for (const list of sources) {
        if (index < list.length) {
          merged.push(list[index]);
          added = true;
        }
      }
      if (!added) break;
    }
    return merged.slice(0, limit);
  }

  private entityCandidate(entity: KnowledgeEntityHit, full: boolean): LaneCandidate {
    const lines = [
      `${entity.name}${entity.type ? ` (${entity.type})` : ""}`,
      entity.description || "",
      ...(entity.observations ?? [])
        .slice(0, full ? 20 : 3)
        .map((observation) => `- ${observation}`),
    ].filter(Boolean);
    return {
      lane: "knowledge",
      ref: `kg:${entity.id}`,
      title: cut(`${entity.name}${entity.type ? ` (${entity.type})` : ""}`, TITLE_CHARS),
      content: lines.join("\n"),
      source: "document",
      createdAt: entity.createdAt,
      kind: entity.type || "entity",
      provenance: {
        store: "knowledge_graph",
        entityId: entity.id,
        ...(typeof entity.confidence === "number" ? { confidence: entity.confidence } : {}),
      },
    };
  }

  private fuse(
    lists: LaneCandidate[][],
    limit: number,
    full: boolean,
    focusTerms: string[] = [],
  ): MemoryRecallHit[] {
    interface Fused {
      candidate: LaneCandidate;
      score: number;
      laneRanks: Partial<Record<MemoryRecallLane, number>>;
    }
    const byKey = new Map<string, Fused>();
    const order: Fused[] = [];
    for (const list of lists) {
      list.forEach((candidate, index) => {
        const rank = index + 1;
        const contribution =
          ((MEMORY_RECALL_LANE_WEIGHTS[candidate.lane] * (candidate.weightFactor ?? 1)) /
            (RRF_K + rank)) *
          coverageFactor(candidate.content, focusTerms);
        const key = dedupeKey(candidate.content) || candidate.ref;
        const existing = byKey.get(key);
        if (existing) {
          existing.score += contribution;
          if (existing.laneRanks[candidate.lane] === undefined) {
            existing.laneRanks[candidate.lane] = rank;
          }
          // Keep the representative from the stronger lane (memory items over files …).
          if (
            MEMORY_RECALL_LANE_WEIGHTS[candidate.lane] >
            MEMORY_RECALL_LANE_WEIGHTS[existing.candidate.lane]
          ) {
            existing.candidate = candidate;
          }
          return;
        }
        const fused: Fused = {
          candidate,
          score: contribution,
          laneRanks: { [candidate.lane]: rank },
        };
        byKey.set(key, fused);
        order.push(fused);
      });
    }
    const ranked = order
      .sort((a, b) => b.score - a.score || b.candidate.createdAt - a.candidate.createdAt)
      .slice(0, limit);
    const top = ranked[0]?.score ?? 0;
    return ranked.map((entry) =>
      this.toHit(entry.candidate, {
        score: entry.score,
        relevance: top > 0 ? Math.round((entry.score / top) * 1000) / 1000 : 0,
        laneRanks: entry.laneRanks,
        full,
      }),
    );
  }

  private toHit(
    candidate: LaneCandidate,
    meta: {
      score: number;
      relevance: number;
      laneRanks: Partial<Record<MemoryRecallLane, number>>;
      full: boolean;
    },
  ): MemoryRecallHit {
    const content = truncateKeepingLines(candidate.content, MEMORY_RECALL_FULL_CHARS);
    return {
      lane: candidate.lane,
      ref: candidate.ref,
      ...(candidate.item ? { item: candidate.item } : {}),
      title: candidate.title,
      ...(meta.full ? { content } : {}),
      snippet: cut(candidate.content, SNIPPET_CHARS),
      score: Math.round(meta.score * 1e6) / 1e6,
      relevance: meta.relevance,
      laneRanks: meta.laneRanks,
      source: candidate.source,
      createdAt: candidate.createdAt,
      tokenEstimate: estimateRecallTokens(content),
      ...(candidate.kind ? { kind: candidate.kind } : {}),
      provenance: candidate.provenance,
    };
  }

  // ---------------------------------------------------------------------------
  // Expansion (detail: full with ids)
  // ---------------------------------------------------------------------------

  private async expand(
    request: MemoryRecallQuery,
    refs: string[],
    lanes: MemoryRecallLane[],
  ): Promise<MemoryRecallResult> {
    const allowed = new Set(lanes);
    const laneErrors: MemoryRecallResult["laneErrors"] = {};
    const missing: string[] = [];
    const found: LaneCandidate[] = [];
    for (const ref of refs) {
      const parsed = parseRecallRef(ref);
      if (!parsed || !request.workspaceId) {
        missing.push(ref);
        continue;
      }
      // A bare uuid may be a memory item or an archive row.
      const laneOk =
        parsed.kind === "uuid"
          ? allowed.has("memory") || allowed.has("archive")
          : allowed.has(parsed.lane);
      if (!laneOk) {
        missing.push(ref);
        continue;
      }
      try {
        const candidate = await this.expandOne(request, parsed, allowed);
        if (candidate) found.push(candidate);
        else missing.push(ref);
      } catch (error) {
        laneErrors[parsed.lane] = errorText(error);
        missing.push(ref);
      }
    }
    const hits = found.map((candidate, index) =>
      this.toHit(candidate, {
        score: 0,
        relevance: 1,
        laneRanks: { [candidate.lane]: index + 1 },
        full: true,
      }),
    );
    return { hits, lanes, laneErrors, missing };
  }

  private async expandOne(
    request: MemoryRecallQuery,
    parsed: { lane: MemoryRecallLane; kind: string; id: string },
    allowed: Set<MemoryRecallLane>,
  ): Promise<LaneCandidate | null> {
    const workspaceId = request.workspaceId as string;
    switch (parsed.kind) {
      case "item":
        return this.expandItem(request, parsed.id);
      case "uuid":
        return (
          (allowed.has("memory") ? await this.expandItem(request, parsed.id) : null) ??
          (allowed.has("archive") ? await this.expandArchive(workspaceId, parsed.id) : null)
        );
      case "archive":
        return this.expandArchive(workspaceId, parsed.id);
      case "event": {
        const event = await this.deps.describeConversation({ workspaceId, id: parsed.id });
        if (!event) return null;
        return {
          lane: "conversations",
          ref: `event:${event.id}`,
          title: titleOf(event.text),
          content: event.text,
          source: "event",
          createdAt: event.timestamp,
          provenance: { taskId: event.taskId },
        };
      }
      case "kg": {
        const entity = await this.deps.getKnowledgeEntity(workspaceId, parsed.id);
        return entity ? this.entityCandidate(entity, true) : null;
      }
      case "doc":
        return this.expandDocument(request.policy, parsed.id);
      case "repo":
        return this.expandRepo(parsed.id);
      case "team":
        return this.expandTeam(request.workspaceId, parsed.id);
      case "linked":
        return this.expandLinked(request, parsed.id);
      default:
        // External hits carry their text in the listing; there is no fetch by id.
        return null;
    }
  }

  private async expandItem(request: MemoryRecallQuery, id: string): Promise<LaneCandidate | null> {
    const rows = await this.deps.searchItems({
      ...this.itemRequest(request, "", 1),
      ids: [id],
    });
    return rows[0] ? this.itemCandidate(rows[0].item) : null;
  }

  private async expandArchive(workspaceId: string, id: string): Promise<LaneCandidate | null> {
    const [memory] = await this.deps.archiveDetails([id]);
    if (!memory) return null;
    const ownRow = memory.workspaceId === workspaceId;
    const sharedImport = !memory.isPrivate && hasReservedImportPrefix(memory.content);
    if (!ownRow && !sharedImport) return null;
    const hidden = await this.deps.archiveHiddenIds([id]);
    if (hidden.has(id)) return null;
    return this.archiveCandidate(
      memory.id,
      memory.content || memory.summary || "",
      memory.type,
      memory.createdAt,
      memory.taskId,
    );
  }

  /** The entry plus the file lines around it (at most `MEMORY_REPO_FULL_LINES`). */
  private async expandRepo(id: string): Promise<LaneCandidate | null> {
    const ref = parseMemoryRepoRef(`repo:${id}`);
    const repo = this.deps.memoryRepo?.();
    if (!ref || !repo) return null;
    const raw = await repo.readFile(ref.path);
    if (raw === null) return null;
    const entry = parseMemoryRepoEntries(raw).find((candidate) => candidate.line === ref.line);
    if (!entry) return null;
    const lines = splitLines(raw);
    const start = Math.max(1, ref.line - Math.floor(MEMORY_REPO_FULL_LINES / 2));
    const end = Math.min(lines.length, start + MEMORY_REPO_FULL_LINES - 1);
    const section = lines.slice(start - 1, end).join("\n");
    const candidate = this.repoCandidate(ref.path, entry, section);
    return {
      ...candidate,
      title: titleOf(entry.text),
      provenance: { ...candidate.provenance, startLine: start, endLine: end },
    };
  }

  /** A team repo entry plus the lines around it, only from a repo that applies here. */
  private async expandTeam(
    workspaceId: string | null | undefined,
    id: string,
  ): Promise<LaneCandidate | null> {
    const ref = parseTeamMemoryRef(`team:${id}`);
    if (!ref) return null;
    const team = (this.deps.teamMemoryRepos?.(workspaceId) ?? []).find(
      (entry) => entry.name === ref.name,
    );
    if (!team) return null;
    const raw = await team.source.readFile(ref.path);
    if (raw === null) return null;
    const entry = parseMemoryRepoEntries(raw).find((candidate) => candidate.line === ref.line);
    if (!entry) return null;
    const lines = splitLines(raw);
    const start = Math.max(1, ref.line - Math.floor(MEMORY_REPO_FULL_LINES / 2));
    const end = Math.min(lines.length, start + MEMORY_REPO_FULL_LINES - 1);
    const section = lines.slice(start - 1, end).join("\n");
    const candidate = this.teamCandidate(team.name, ref.path, entry, section);
    return {
      ...candidate,
      title: titleOf(`${teamPrefix(team.name)}${entry.text}`),
      provenance: { ...candidate.provenance, startLine: start, endLine: end },
    };
  }

  /** A linked note section read fresh, only from a source that applies here. */
  private async expandLinked(
    request: MemoryRecallQuery,
    id: string,
  ): Promise<LaneCandidate | null> {
    const ref = parseLinkedMemoryRef(`linked:${id}`);
    if (!ref) return null;
    const source = this.linkedSourcesFor(request).find((entry) => entry.id === ref.sourceId);
    if (!source) return null;
    if (source.remote) {
      // A ref is agent-supplied text: an id holding a secret value is never sent to a service.
      const remoteId = parseLinkedRemoteItemFile(ref.file);
      if (!remoteId || containsSecret(remoteId)) return null;
    }
    let found: Awaited<ReturnType<LinkedMemoryRecallSource["readSection"]>>;
    try {
      found = await source.readSection(ref.file, ref.index);
    } catch (error) {
      throw new Error(source.remote ? cleanLinkedRemoteError(error) : errorText(error));
    }
    return found ? this.linkedCandidate(source, found) : null;
  }

  private async expandDocument(
    policy: MemoryRecallPolicy | undefined,
    id: string,
  ): Promise<LaneCandidate | null> {
    const match = /^(\d+)-(\d+):(.+)$/.exec(id);
    if (!match || !policy?.workspacePath) return null;
    const root = path.resolve(policy.workspacePath, ".cowork");
    const absolute = path.resolve(root, match[3]);
    if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) return null;
    if (!absolute.toLowerCase().endsWith(".md")) return null;
    if (policy.readGuard && policy.readGuard(absolute) !== true) return null;
    const start = Math.max(1, Number(match[1]));
    const end = Math.min(start + 400, Math.max(start, Number(match[2])));
    const raw = await this.deps.readTextFile(absolute).catch(() => "");
    if (!raw) return null;
    const lines = raw.split(/\r?\n/).slice(start - 1, end);
    const relative = path.relative(root, absolute).split(path.sep).join("/");
    return {
      lane: "knowledge",
      ref: `doc:${start}-${end}:${relative}`,
      title: `${relative}:${start}`,
      content: lines.join("\n"),
      source: "document",
      createdAt: 0,
      kind: "document",
      provenance: { path: `.cowork/${relative}`, startLine: start, endLine: end },
    };
  }
}

// ---------------------------------------------------------------------------
// Production wiring
// ---------------------------------------------------------------------------

/**
 * A memory folder source limited to `include`. Refs expanded by id are served only when the
 * path is an exact member of the filtered listing: the filters compare canonical names, and on
 * a case-insensitive file system `Inbox.md` or `BOTS/x.md` would otherwise open the real file.
 */
export function memoryRepoRecallSource(
  service: Pick<MemoryRepoService, "root" | "listFiles" | "readFile">,
  include: (relPath: string) => boolean = () => true,
): MemoryRepoRecallSource {
  const listed = async () => (await service.listFiles()).filter(include);
  return {
    listFiles: listed,
    readFile: async (relPath) =>
      (await listed()).includes(relPath) ? service.readFile(relPath) : null,
    async stamp(relPath) {
      try {
        const stat = await fs.stat(path.join(service.root, relPath));
        return `${service.root}:${stat.mtimeMs}:${stat.size}`;
      } catch {
        return null;
      }
    },
  };
}

/** Lane backends over the running services. */
export function defaultMemoryRecallDeps(): MemoryRecallDeps {
  const featureSettings = () => {
    try {
      return MemoryFeaturesManager.loadSettings();
    } catch {
      return null;
    }
  };
  return {
    async searchItems(request) {
      const sql = MemoryService.getStatements();
      if (!sql) throw new Error("memory store is not initialized");
      return sql.unit("memoryRecall_searchItems", [request]);
    },
    async markItemsUsed(ids) {
      const sql = MemoryService.getStatements();
      if (!sql) return;
      await sql.unit("memoryItems_markUsed", [ids, Date.now()]);
    },
    searchArchive: (workspaceId, query, limit) =>
      MemoryService.searchForRecallAsync(workspaceId, query, limit),
    archiveDetails: (ids) => MemoryService.getFullDetails(ids),
    async archiveHiddenIds(ids) {
      try {
        return await MemoryObservationService.suppressedIds(ids);
      } catch {
        // Without the observation store nothing can be checked: hide everything asked for.
        return new Set(ids);
      }
    },
    recordArchiveUse(ids) {
      MemoryService.recordPromptInjection(ids);
    },
    async searchConversation(args) {
      const hits = await DurableContextService.searchConversation({
        workspaceId: args.workspaceId,
        ...(args.taskId ? { taskId: args.taskId } : {}),
        query: args.query,
        limit: args.limit,
        mode: "auto",
      });
      return hits.map((hit) => ({
        id: hit.id,
        taskId: hit.taskId,
        role: hit.role,
        type: hit.type,
        snippet: hit.snippet,
        timestamp: hit.timestamp,
        score: hit.score,
      }));
    },
    async describeConversation(args) {
      const description = await DurableContextService.describeConversationHit(args);
      if (!description || description.workspaceId !== args.workspaceId) return null;
      const sources = (description.sourceMessages ?? [])
        .map((message) => `${message.role}: ${message.text}`)
        .join("\n");
      return {
        id: description.id,
        taskId: description.taskId,
        text: sources ? `${description.text}\n\nSource messages:\n${sources}` : description.text,
        timestamp: description.timestamp,
      };
    },
    async searchKnowledgeGraph(workspaceId, query, limit) {
      if (!KnowledgeGraphService.isInitialized()) return [];
      const results = await KnowledgeGraphService.search(workspaceId, query, Math.min(limit, 20));
      return results
        .filter((result) => result.entity.workspaceId === workspaceId)
        .map((result) => ({
          id: result.entity.id,
          name: result.entity.name,
          type: result.entity.entityTypeName,
          description: result.entity.description,
          observations: (result.observations ?? []).map((observation) => observation.content),
          confidence: result.entity.confidence,
          createdAt: result.entity.updatedAt || result.entity.createdAt,
          score: result.score,
        }));
    },
    async getKnowledgeEntity(workspaceId, id) {
      if (!KnowledgeGraphService.isInitialized()) return null;
      const entity = await KnowledgeGraphService.getEntity(workspaceId, id);
      if (!entity || entity.workspaceId !== workspaceId) return null;
      const observations = await KnowledgeGraphService.getObservations(workspaceId, id, 20);
      return {
        id: entity.id,
        name: entity.name,
        type: entity.entityTypeName,
        description: entity.description,
        observations: observations.map((observation) => observation.content),
        confidence: entity.confidence,
        createdAt: entity.updatedAt || entity.createdAt,
        score: 0,
      };
    },
    searchMarkdown: (workspaceId, kitRoot, query, limit, readGuard) =>
      MemoryService.searchWorkspaceMarkdown(workspaceId, kitRoot, query, limit, readGuard),
    async readTextFile(absolutePath) {
      const stat = await fs.stat(absolutePath);
      if (!stat.isFile() || stat.size > 2_000_000) return "";
      return fs.readFile(absolutePath, "utf8");
    },
    memoryRepo() {
      const service = MemoryRepoService.get();
      // Only for a task whose memoryRepo layer is on (private, not a sub-agent, memory on):
      // the tool call runs inside that task's memory-repo access scope.
      if (!service?.isReady()) return null;
      // Swarm folders (docs/memory-repo-phase5-design.md §2): only the task's own swarm. A
      // swarm member without the memoryRepo layer recalls from that folder alone.
      const swarmPrefix = getMemoryRepoSwarmReadPrefix();
      const inOwnSwarm = (file: string) => !!swarmPrefix && file.startsWith(`${swarmPrefix}/`);
      // Bot files (`bots/<slug>.md`): only the task's own bot's file.
      const ownBotFile = getMemoryRepoBotFile();
      if (isMemoryRepoReadAllowed()) {
        return memoryRepoRecallSource(
          service,
          (file) =>
            (!isSwarmRepoPath(file) || inOwnSwarm(file)) &&
            (!isBotRepoPath(file) || file === ownBotFile),
        );
      }
      return swarmPrefix ? memoryRepoRecallSource(service, inOwnSwarm) : null;
    },
    teamMemoryRepos(workspaceId) {
      // Same gate as the personal folder: the task's memory-repo access scope.
      if (!isMemoryRepoReadAllowed()) return [];
      return teamMemoryReposFor(workspaceId).map((repo) => ({
        name: repo.name,
        source: memoryRepoRecallSource(repo.service),
      }));
    },
    linkedSources(workspaceId) {
      // Same gate as the memory folder: the task's memory-repo access scope (a private,
      // owner task with memory on; never a group channel or a sub-agent).
      if (!isMemoryRepoReadAllowed()) return [];
      return LinkedMemoryRegistry.get().sourcesFor(workspaceId);
    },
    laneEnabled(lane) {
      const settings = featureSettings();
      if (!settings) return true;
      if (lane === "conversations") return settings.sessionRecallEnabled !== false;
      return true;
    },
    now: () => Date.now(),
  };
}
