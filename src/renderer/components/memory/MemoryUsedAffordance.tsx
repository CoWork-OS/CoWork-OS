import { useEffect, useState, useSyncExternalStore } from "react";
import type {
  MemoryHubItemDetail,
  MemoryHubMutationResult,
  MemoryHubSource,
  MemoryHubWhy,
} from "../../../shared/memory-hub-types";
import { GAME_BRIEF_FILE } from "../../../shared/game-brief";
import {
  parseMemoryUsedRef,
  type MemoryUsedLane,
  type MemoryUsedReply,
} from "../../../shared/memory-used";
import {
  MEMORY_REPO_READ_LINES_MAX,
  type MemoryRepoEntryActionResult,
  type MemoryRepoLine,
} from "../../../shared/memory-repo-types";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../../i18n/index";
import { useTranslation } from "../../i18n/useTranslation";
import { isBrowserHost } from "../../host/browser-capabilities";
import { sourceTone, type SourceTone } from "./memory-knowledge-model";
import { requestMemoryHubFocus } from "./memory-hub-focus";
import { getMemoryUsedStore, type MemoryUsedStore } from "./memory-used-store";
import "./memory-used.css";

/** One remembered thing a reply used, resolved for display. */
export interface MemoryUsedEntry {
  ref: string;
  lane: MemoryUsedLane;
  /** The memory item id, for "Open in Memory Hub" (memory lane only). */
  itemId?: string;
  /** A memory folder line's ref and content hash, to correct or remove it (repo lane only). */
  repoLine?: { ref: string; hash: string; text: string; path: string; by: "user" | "agent" | null };
  /** A workspace kit file read into its own prompt section, e.g. `.cowork/GAME.md` (kit lane only). */
  kitRelPath?: string;
  text: string;
  badge: { label: string; tone: SourceTone };
  /** The fact was deleted or is not visible from this workspace any more. */
  unavailable?: boolean;
}

export interface MemoryUsedApi {
  getMemoryItem: (data: { workspaceId: string; id: string }) => Promise<MemoryHubItemDetail>;
  getMemoryDetails?: (data: {
    workspaceId: string;
    ids: string[];
  }) => Promise<Array<{ id: string; content?: string; summary?: string }>>;
  /** Memory folder line text for `repo:` refs (`memoryRepo:readLines`). */
  readMemoryRepoLines?: (refs: string[]) => Promise<MemoryRepoLine[]>;
}

/** Acting on a remembered fact from the reply that used it. */
export interface MemoryUsedActionsApi {
  getMemoryItemWhy: (data: { workspaceId: string; id: string }) => Promise<MemoryHubWhy>;
  updateMemoryItem: (data: {
    workspaceId: string;
    id: string;
    content: string;
  }) => Promise<MemoryHubMutationResult>;
  deleteMemoryItem: (data: { workspaceId: string; id: string }) => Promise<MemoryHubMutationResult>;
  /** Memory folder lines: changed or removed by ref and the hash of their text. */
  updateMemoryRepoEntry?: (data: {
    workspaceId: string;
    ref: string;
    hash: string;
    text: string;
  }) => Promise<MemoryRepoEntryActionResult>;
  removeMemoryRepoEntry?: (data: {
    workspaceId: string;
    ref: string;
    hash: string;
  }) => Promise<MemoryRepoEntryActionResult>;
}

/** Where a memory folder line lives and who wrote it, for Why. */
export function describeRepoLineWhy(
  line: NonNullable<MemoryUsedEntry["repoLine"]>,
  language: SupportedLanguage = "en",
): string {
  return translate(
    language,
    line.by === "agent"
      ? "conversation.memoryUsed.repoWhy.agent"
      : "conversation.memoryUsed.repoWhy.user",
    { path: line.path },
  );
}

/** Opening a workspace kit file (the game brief) from the reply that read it. */
export interface MemoryUsedKitApi {
  openWorkspaceKitFile: (data: { workspaceId: string; relPath: string }) => Promise<boolean>;
}

/** Opens the kit file an entry names; false when there is none or it could not be opened. */
export async function openMemoryUsedKitFile(
  entry: MemoryUsedEntry,
  workspaceId: string,
  api: MemoryUsedKitApi,
): Promise<boolean> {
  if (entry.lane !== "kit" || !entry.kitRelPath) return false;
  try {
    return Boolean(await api.openWorkspaceKitFile({ workspaceId, relPath: entry.kitRelPath }));
  } catch {
    return false;
  }
}

/** Each action's outcome: an error to show, or null when it worked. */
export interface MemoryUsedEntryActions {
  why: (entry: MemoryUsedEntry) => Promise<string>;
  correct: (entry: MemoryUsedEntry, text: string) => Promise<string | null>;
  remove: (entry: MemoryUsedEntry) => Promise<string | null>;
}

/** Why a fact was remembered, in a sentence or two. */
export function describeMemoryWhy(why: MemoryHubWhy, language: SupportedLanguage = "en"): string {
  const parts = [why.summary.trim()];
  if (why.task?.title)
    parts.push(
      translate(language, "conversation.memoryUsed.why.fromSession", { title: why.task.title }),
    );
  if (why.reinforcedCount > 1)
    parts.push(
      translate(language, "conversation.memoryUsed.why.confirmedTimes", {
        count: why.reinforcedCount,
      }),
    );
  return parts.filter(Boolean).join(" ");
}

const LANE_BADGE_KEYS: Record<Exclude<MemoryUsedLane, "memory">, CatalogStringKey> = {
  archive: "conversation.memoryUsed.badge.archive",
  repo: "conversation.memoryUsed.badge.repo",
  kit: "conversation.memoryUsed.badge.kit",
};

const SOURCE_LABEL_KEYS: Record<MemoryHubSource, CatalogStringKey> = {
  user_stated: "conversation.memoryUsed.source.user_stated",
  user_confirmed: "conversation.memoryUsed.source.user_confirmed",
  curated: "conversation.memoryUsed.source.curated",
  inferred: "conversation.memoryUsed.source.inferred",
  third_party: "conversation.memoryUsed.source.third_party",
  import: "conversation.memoryUsed.source.import",
  system: "conversation.memoryUsed.source.system",
};

function sourceBadgeLabel(source: MemoryHubSource, language: SupportedLanguage): string {
  const key = SOURCE_LABEL_KEYS[source];
  return key ? translate(language, key) : source;
}

/** `repo:workspaces/x.md#L4` → `workspaces/x.md, line 4` (when the line text is unavailable). */
function repoRefLabel(id: string, language: SupportedLanguage = "en"): string {
  const match = /^(.*)#L(\d+)$/.exec(id);
  return match
    ? translate(language, "conversation.memoryUsed.entry.repoRefLine", {
        path: match[1],
        line: match[2],
      })
    : id;
}

function snippet(text: string, max = 280): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Resolve a reply's refs to displayable entries (facts through the Memory Hub's `get`). */
export async function resolveMemoryUsedEntries(
  refs: string[],
  workspaceId: string,
  api: MemoryUsedApi,
  language: SupportedLanguage = "en",
): Promise<MemoryUsedEntry[]> {
  const parsed = refs
    .map(parseMemoryUsedRef)
    .filter((ref): ref is NonNullable<typeof ref> => ref !== null);
  const archiveIds = parsed.filter((ref) => ref.lane === "archive").map((ref) => ref.id);
  const archive = new Map<string, string>();
  if (archiveIds.length > 0 && api.getMemoryDetails) {
    try {
      for (const row of await api.getMemoryDetails({
        workspaceId,
        ids: archiveIds.slice(0, 50),
      })) {
        archive.set(row.id, String(row.summary || row.content || ""));
      }
    } catch {
      // Shown as unavailable below.
    }
  }
  const repoRefs = parsed.filter((ref) => ref.lane === "repo").map((ref) => ref.ref);
  const repoLines = new Map<string, MemoryRepoLine>();
  if (repoRefs.length > 0 && typeof api.readMemoryRepoLines === "function") {
    try {
      const rows = await api.readMemoryRepoLines(repoRefs.slice(0, MEMORY_REPO_READ_LINES_MAX));
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row && typeof row.ref === "string") repoLines.set(row.ref, row);
      }
    } catch {
      // Falls back to the file and line below.
    }
  }
  return Promise.all(
    parsed.map(async (ref): Promise<MemoryUsedEntry> => {
      if (ref.lane === "memory") {
        try {
          const detail = await api.getMemoryItem({ workspaceId, id: ref.id });
          const item = detail.item;
          const source = item.source as MemoryHubSource;
          const unavailable = item.status === "deleted";
          return {
            ref: ref.ref,
            lane: "memory",
            itemId: item.id,
            text: unavailable
              ? translate(language, "conversation.memoryUsed.entry.memoryDeleted")
              : snippet(item.content),
            badge: { label: sourceBadgeLabel(source, language), tone: sourceTone(source) },
            ...(unavailable ? { unavailable } : {}),
          };
        } catch {
          return {
            ref: ref.ref,
            lane: "memory",
            text: translate(language, "conversation.memoryUsed.entry.memoryUnavailable"),
            badge: {
              label: translate(language, "conversation.memoryUsed.badge.memory"),
              tone: "neutral",
            },
            unavailable: true,
          };
        }
      }
      if (ref.lane === "archive") {
        const text = archive.get(ref.id);
        return {
          ref: ref.ref,
          lane: "archive",
          text: text
            ? snippet(text)
            : translate(language, "conversation.memoryUsed.entry.archiveUnavailable"),
          badge: {
            label: translate(language, LANE_BADGE_KEYS.archive),
            tone: "neutral",
          },
          ...(text ? {} : { unavailable: true }),
        };
      }
      if (ref.lane === "kit") {
        const isGameBrief = ref.id === GAME_BRIEF_FILE;
        return {
          ref: ref.ref,
          lane: "kit",
          kitRelPath: `.cowork/${ref.id}`,
          text: isGameBrief
            ? translate(language, "conversation.memoryUsed.entry.kitGameBriefRead")
            : translate(language, "conversation.memoryUsed.entry.kitRead", { file: ref.id }),
          badge: isGameBrief
            ? { label: translate(language, LANE_BADGE_KEYS.kit), tone: "neutral" }
            : {
                label: translate(language, "conversation.memoryUsed.badge.kitGeneric"),
                tone: "neutral",
              },
        };
      }
      const line = repoLines.get(ref.ref);
      const text = line?.text ? snippet(line.text) : "";
      return {
        ref: ref.ref,
        lane: "repo",
        text: text
          ? `${text}${
              line?.by === "agent"
                ? translate(language, "conversation.memoryUsed.entry.repoSavedByAgentSuffix")
                : ""
            }`
          : translate(language, "conversation.memoryUsed.entry.repoUnavailable", {
              ref: repoRefLabel(ref.id, language),
            }),
        badge: { label: translate(language, LANE_BADGE_KEYS.repo), tone: "success" },
        ...(line?.text && line.hash
          ? {
              repoLine: {
                ref: ref.ref,
                hash: line.hash,
                text: line.text,
                path: line.path,
                by: line.by,
              },
            }
          : {}),
      };
    }),
  );
}

export interface MemoryUsedViewProps {
  count: number;
  expanded: boolean;
  loading: boolean;
  entries: MemoryUsedEntry[] | null;
  error: string | null;
  canOpenHub: boolean;
  onToggle: () => void;
  onOpen: (entry: MemoryUsedEntry) => void;
  /** Opens a kit entry's file (desktop only); without it kit entries have no Open button. */
  onOpenKitFile?: (entry: MemoryUsedEntry) => void;
  /** Why / Correct / Delete on a remembered fact; without it the list only opens the Hub. */
  actions?: MemoryUsedEntryActions;
}

/** Why, Correct and Delete for one remembered fact, right where the reply used it. */
function MemoryUsedEntryControls({
  entry,
  actions,
}: {
  entry: MemoryUsedEntry;
  actions: MemoryUsedEntryActions;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"idle" | "why" | "correct" | "delete">("idle");
  const [note, setNote] = useState<string | null>(null);
  const original = entry.repoLine?.text ?? entry.text;
  const [draft, setDraft] = useState(original);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<string | null>, after: "idle" | "why") => {
    setBusy(true);
    try {
      const error = await work();
      if (error) setNote(error);
      else setMode(after);
    } catch {
      setNote(translate(getLanguage(), "conversation.memoryUsed.controls.tryAgain"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="memory-used-controls">
      {mode === "idle" && (
        <div className="memory-used-actions">
          <button
            type="button"
            className="memory-used-action"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                setNote(await actions.why(entry));
                return null;
              }, "why")
            }
          >
            {t("conversation.memoryUsed.controls.why")}
          </button>
          <button
            type="button"
            className="memory-used-action"
            onClick={() => {
              setDraft(original);
              setNote(null);
              setMode("correct");
            }}
          >
            {t("conversation.memoryUsed.controls.correct")}
          </button>
          <button
            type="button"
            className="memory-used-action"
            onClick={() => {
              setNote(null);
              setMode("delete");
            }}
          >
            {t("conversation.memoryUsed.controls.delete")}
          </button>
        </div>
      )}
      {mode === "why" && note && (
        <div className="memory-used-note">
          {note}{" "}
          <button type="button" className="memory-used-action" onClick={() => setMode("idle")}>
            {t("conversation.memoryUsed.controls.close")}
          </button>
        </div>
      )}
      {mode === "correct" && (
        <form
          className="memory-used-correct"
          onSubmit={(event) => {
            event.preventDefault();
            const text = draft.trim();
            if (!text || text === original) {
              setMode("idle");
              return;
            }
            void run(() => actions.correct(entry, text), "idle");
          }}
        >
          <textarea
            className="memory-used-correct-field"
            aria-label={t("conversation.memoryUsed.controls.correctedMemoryAria")}
            value={draft}
            rows={2}
            maxLength={2000}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="memory-used-actions">
            <button type="button" className="memory-used-action" onClick={() => setMode("idle")}>
              {t("conversation.memoryUsed.controls.cancel")}
            </button>
            <button
              type="submit"
              className="memory-used-action memory-used-action--primary"
              disabled={busy}
            >
              {t("conversation.memoryUsed.controls.save")}
            </button>
          </div>
        </form>
      )}
      {mode === "delete" && (
        <div className="memory-used-note">
          {t("conversation.memoryUsed.controls.forgetsForever")}{" "}
          <button type="button" className="memory-used-action" onClick={() => setMode("idle")}>
            {t("conversation.memoryUsed.controls.keepIt")}
          </button>
          <button
            type="button"
            className="memory-used-action memory-used-action--danger"
            disabled={busy}
            onClick={() => void run(() => actions.remove(entry), "idle")}
          >
            {t("conversation.memoryUsed.controls.delete")}
          </button>
        </div>
      )}
      {mode !== "why" && note && (
        <div className="memory-used-note" role="alert">
          {note}
        </div>
      )}
    </div>
  );
}

/** "Memory used (N)" and, expanded, the list of what the reply used. */
export function MemoryUsedView(props: MemoryUsedViewProps) {
  const { t, language } = useTranslation();
  return (
    <div className="memory-used" lang={language}>
      <button
        type="button"
        className="memory-used-toggle"
        aria-expanded={props.expanded}
        title={t("conversation.memoryUsed.view.toggleTitle")}
        onClick={props.onToggle}
      >
        {t("conversation.memoryUsed.view.toggle", { count: props.count })}
      </button>
      {props.expanded && (
        <div className="memory-used-panel" aria-label={t("conversation.memoryUsed.view.panelAria")}>
          {props.loading && (
            <div className="memory-used-hint">{t("conversation.memoryUsed.view.loading")}</div>
          )}
          {props.error && (
            <div className="memory-used-hint" role="alert">
              {props.error}
            </div>
          )}
          {props.entries && (
            <ul className="memory-used-list">
              {props.entries.map((entry) => (
                <li
                  key={entry.ref}
                  className={`memory-used-item${entry.unavailable ? " memory-used-item--gone" : ""}`}
                >
                  <span className={`settings-badge settings-badge--${entry.badge.tone}`}>
                    {entry.badge.label}
                  </span>
                  <span className="memory-used-text">{entry.text}</span>
                  {entry.lane === "memory" &&
                    entry.itemId &&
                    !entry.unavailable &&
                    props.canOpenHub && (
                      <button
                        type="button"
                        className="memory-used-open"
                        onClick={() => props.onOpen(entry)}
                      >
                        {t("conversation.memoryUsed.view.openInHub")}
                      </button>
                    )}
                  {entry.lane === "kit" && entry.kitRelPath && props.onOpenKitFile && (
                    <button
                      type="button"
                      className="memory-used-open"
                      onClick={() => props.onOpenKitFile?.(entry)}
                    >
                      {t("conversation.memoryUsed.view.openFile", {
                        file: entry.kitRelPath.replace(".cowork/", ""),
                      })}
                    </button>
                  )}
                  {!entry.unavailable &&
                    props.actions &&
                    ((entry.lane === "memory" && entry.itemId) ||
                      (entry.lane === "repo" && entry.repoLine)) && (
                      <MemoryUsedEntryControls entry={entry} actions={props.actions} />
                    )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function useMemoryUsedReply(
  store: MemoryUsedStore | null,
  taskId: string | undefined,
  workspaceId: string | undefined,
  eventId: string | undefined,
): MemoryUsedReply | null {
  const snapshot = () => (store && taskId && eventId ? store.getReply(taskId, eventId) : null);
  const reply = useSyncExternalStore(
    (listener) => (store ? store.subscribe(listener) : () => undefined),
    snapshot,
    snapshot,
  );
  useEffect(() => {
    if (store && taskId && workspaceId && eventId) store.request(taskId, workspaceId, eventId);
  }, [store, taskId, workspaceId, eventId]);
  return reply;
}

export interface MemoryUsedAffordanceProps {
  taskId?: string;
  workspaceId?: string;
  /** The reply's event id. */
  eventId?: string;
  /** Opens Settings > Memory; without it the list has no "Open in Memory Hub" links. */
  onOpenMemoryHub?: () => void;
  /** Injected in tests. */
  store?: MemoryUsedStore | null;
  api?: MemoryUsedApi;
  actionApi?: MemoryUsedActionsApi;
  kitApi?: MemoryUsedKitApi;
}

/**
 * The per-reply "Memory used" affordance: nothing when the reply used no memory; else a
 * small toggle that lists the facts, history notes and external context it used.
 */
export function MemoryUsedAffordance({
  taskId,
  workspaceId,
  eventId,
  onOpenMemoryHub,
  store = getMemoryUsedStore(),
  api,
  actionApi,
  kitApi,
}: MemoryUsedAffordanceProps) {
  const { language } = useTranslation();
  const reply = useMemoryUsedReply(store, taskId, workspaceId, eventId);
  const [expanded, setExpanded] = useState(false);
  const [entries, setEntries] = useState<MemoryUsedEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refsKey = reply?.refs.join("\n") ?? "";

  useEffect(() => {
    setEntries(null);
  }, [refsKey, language]);

  useEffect(() => {
    if (!expanded || entries || !reply || !workspaceId) return;
    const resolvedApi = api ?? (window.electronAPI as unknown as MemoryUsedApi);
    let cancelled = false;
    setLoading(true);
    setError(null);
    resolveMemoryUsedEntries(reply.refs, workspaceId, resolvedApi, language)
      .then((resolved) => {
        if (!cancelled) setEntries(resolved);
      })
      .catch(() => {
        if (!cancelled) setError(translate(getLanguage(), "conversation.memoryUsed.loadFailed"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [expanded, entries, reply, workspaceId, api, language]);

  if (!reply || reply.refs.length === 0) return null;
  const actionsApi = (actionApi ?? (window.electronAPI as unknown)) as
    | Partial<MemoryUsedActionsApi>
    | undefined;
  const canAct =
    Boolean(workspaceId) &&
    typeof actionsApi?.getMemoryItemWhy === "function" &&
    typeof actionsApi?.updateMemoryItem === "function" &&
    typeof actionsApi?.deleteMemoryItem === "function";
  const resolvedKitApi = (kitApi ??
    (typeof window !== "undefined" ? (window.electronAPI as unknown) : undefined)) as
    | Partial<MemoryUsedKitApi>
    | undefined;
  // The browser host has no desktop file opener; the kit file stays readable in Settings there.
  const canOpenKitFile =
    Boolean(workspaceId) &&
    !isBrowserHost() &&
    typeof resolvedKitApi?.openWorkspaceKitFile === "function";
  const replaceEntry = (ref: string, change: Partial<MemoryUsedEntry>) =>
    setEntries((current) =>
      current ? current.map((item) => (item.ref === ref ? { ...item, ...change } : item)) : current,
    );
  const actions: MemoryUsedEntryActions | undefined =
    canAct && workspaceId
      ? {
          why: async (entry) =>
            entry.repoLine
              ? describeRepoLineWhy(entry.repoLine, getLanguage())
              : describeMemoryWhy(
                  await (actionsApi as MemoryUsedActionsApi).getMemoryItemWhy({
                    workspaceId,
                    id: entry.itemId as string,
                  }),
                  getLanguage(),
                ),
          correct: async (entry, text) => {
            if (entry.repoLine) {
              if (typeof actionsApi?.updateMemoryRepoEntry !== "function") {
                return translate(getLanguage(), "conversation.memoryUsed.actions.changeInHub");
              }
              const result = await actionsApi.updateMemoryRepoEntry({
                workspaceId,
                ref: entry.repoLine.ref,
                hash: entry.repoLine.hash,
                text,
              });
              if (!result.ok)
                return (
                  result.error ||
                  translate(getLanguage(), "conversation.memoryUsed.actions.changedInHub")
                );
              // Its hash is new now; further changes go through the Memory Hub.
              replaceEntry(entry.ref, { text, repoLine: undefined });
              return null;
            }
            const result = await (actionsApi as MemoryUsedActionsApi).updateMemoryItem({
              workspaceId,
              id: entry.itemId as string,
              content: text,
            });
            if (!result.success) return result.error;
            replaceEntry(entry.ref, { text });
            return null;
          },
          remove: async (entry) => {
            if (entry.repoLine) {
              if (typeof actionsApi?.removeMemoryRepoEntry !== "function") {
                return translate(getLanguage(), "conversation.memoryUsed.actions.removeInHub");
              }
              const result = await actionsApi.removeMemoryRepoEntry({
                workspaceId,
                ref: entry.repoLine.ref,
                hash: entry.repoLine.hash,
              });
              if (!result.ok)
                return (
                  result.error ||
                  translate(getLanguage(), "conversation.memoryUsed.actions.changedInHub")
                );
              replaceEntry(entry.ref, {
                unavailable: true,
                repoLine: undefined,
                text: translate(getLanguage(), "conversation.memoryUsed.actions.deleted"),
              });
              return null;
            }
            const result = await (actionsApi as MemoryUsedActionsApi).deleteMemoryItem({
              workspaceId,
              id: entry.itemId as string,
            });
            if (!result.success) return result.error;
            replaceEntry(entry.ref, {
              unavailable: true,
              text: translate(getLanguage(), "conversation.memoryUsed.actions.deleted"),
            });
            return null;
          },
        }
      : undefined;
  return (
    <MemoryUsedView
      actions={actions}
      count={reply.refs.length}
      expanded={expanded}
      loading={loading}
      entries={entries}
      error={error}
      canOpenHub={Boolean(onOpenMemoryHub)}
      onToggle={() => setExpanded((value) => !value)}
      onOpenKitFile={
        canOpenKitFile && workspaceId
          ? (entry) => {
              void openMemoryUsedKitFile(entry, workspaceId, resolvedKitApi as MemoryUsedKitApi);
            }
          : undefined
      }
      onOpen={(entry) => {
        if (!entry.itemId) return;
        requestMemoryHubFocus({ itemId: entry.itemId, query: entry.text, workspaceId });
        onOpenMemoryHub?.();
      }}
    />
  );
}
