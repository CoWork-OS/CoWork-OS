import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MEMORY_HUB_ADDABLE_KINDS,
  type MemoryHubAddableKind,
  type MemoryHubItem,
  type MemoryHubKind,
  type MemoryHubListRequest,
  type MemoryHubSource,
  type MemoryHubWhy,
} from "../../../shared/memory-hub-types";
import type {
  MemoryRepoEntriesReport,
  MemoryRepoHubEntry,
  MemoryRepoKeepTarget,
} from "../../../shared/memory-repo-types";
import { hasHostMethod } from "../../host/browser-capabilities";
import type { CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import { takeMemoryHubFocus } from "./memory-hub-focus";
import "./memory-knowledge.css";
import { MemoryFolderKnowledge, type MemoryFolderKnowledgeProps } from "./MemoryFolderKnowledge";
import {
  MEMORY_FOLDER_METHODS,
  countFolderEntries,
  deleteFolderEntry,
  editFolderEntry,
  filterFolderFiles,
  keepFolderEntry,
  pinFolderEntry,
  type FolderFlowResult,
  type MemoryFolderApi,
} from "./memory-folder-model";
import {
  KIND_LABEL_KEYS,
  MEMORY_KNOWLEDGE_PAGE_SIZE,
  SOURCE_LABEL_KEYS,
  addKnowledgeItem,
  clearGlobalKnowledge,
  deleteKnowledgeItem,
  editKnowledgeItem,
  formatPercent,
  formatRelative,
  groupKnowledge,
  scopeLabel,
  sourceTone,
  toggleKnowledgePin,
  type MemoryKnowledgeApi,
} from "./memory-knowledge-model";

export const SOURCE_FILTERS: Array<{ value: MemoryHubSource | ""; labelKey: CatalogStringKey }> = [
  { value: "", labelKey: "settings.memory.knowledge.filter.anySource" },
  { value: "user_stated", labelKey: "settings.memory.source.userStated" },
  { value: "user_confirmed", labelKey: "settings.memory.source.userConfirmed" },
  { value: "curated", labelKey: "settings.memory.source.curated" },
  { value: "inferred", labelKey: "settings.memory.source.inferred" },
  { value: "import", labelKey: "settings.memory.source.import" },
  { value: "third_party", labelKey: "settings.memory.source.thirdParty" },
];

const KIND_FILTERS: Array<{ value: MemoryHubKind | ""; labelKey: CatalogStringKey }> = [
  { value: "", labelKey: "settings.memory.knowledge.filter.allKinds" },
  ...(Object.keys(KIND_LABEL_KEYS) as MemoryHubKind[]).map((kind) => ({
    value: kind,
    labelKey: KIND_LABEL_KEYS[kind],
  })),
];

export interface KnowledgeWhyState {
  id: string;
  loading: boolean;
  data: MemoryHubWhy | null;
  error: string | null;
}

export interface MemoryKnowledgeViewProps {
  items: MemoryHubItem[];
  total: number;
  hasMore: boolean;
  loading: boolean;
  error: string | null;
  notice: string | null;
  query: string;
  kindFilter: MemoryHubKind | "";
  sourceFilter: MemoryHubSource | "";
  pinnedOnly: boolean;
  editing: { id: string; draft: string } | null;
  why: KnowledgeWhyState | null;
  busyId: string | null;
  addDraft: { content: string; kind: MemoryHubAddableKind; scope: "global" | "workspace" };
  canWrite: boolean;
  canDelete: boolean;
  onQueryChange: (value: string) => void;
  onKindFilterChange: (value: MemoryHubKind | "") => void;
  onSourceFilterChange: (value: MemoryHubSource | "") => void;
  onPinnedOnlyChange: (value: boolean) => void;
  onAddDraftChange: (draft: MemoryKnowledgeViewProps["addDraft"]) => void;
  onAdd: () => void;
  onStartEdit: (item: MemoryHubItem) => void;
  onEditDraftChange: (value: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onTogglePin: (item: MemoryHubItem) => void;
  onDelete: (item: MemoryHubItem) => void;
  onToggleWhy: (item: MemoryHubItem) => void;
  onClearGlobal: () => void;
  onLoadMore: () => void;
  onDismissMessage: () => void;
  /**
   * The memory folder (docs/memory-repo-phase3-design.md §5). When it is available, facts
   * come from its files and `items` only supply commitments and "From other people".
   */
  folderView?: { report: MemoryRepoEntriesReport } & Omit<
    MemoryFolderKnowledgeProps,
    "files" | "inbox" | "bots"
  >;
}

function WhyPanel({ why }: { why: KnowledgeWhyState }) {
  const { t, language } = useTranslation();
  if (why.loading) {
    return (
      <div className="memory-knowledge-why">{t("settings.memory.knowledge.loadingProvenance")}</div>
    );
  }
  if (why.error || !why.data) {
    return (
      <div className="memory-knowledge-why" role="alert">
        {why.error || t("settings.memory.knowledge.provenanceUnavailable")}
      </div>
    );
  }
  const data = why.data;
  const details = Object.entries(data.details).filter(([key]) => key !== "editedVia");
  return (
    <div
      className="memory-knowledge-why"
      role="note"
      aria-label={t("settings.memory.knowledge.whyAria")}
    >
      <div className="memory-knowledge-why-summary">{data.summary}</div>
      <dl>
        <dt>{t("settings.memory.knowledge.whySource")}</dt>
        <dd>
          {t(SOURCE_LABEL_KEYS[data.source])}
          {data.store ? ` (${data.store})` : ""}
        </dd>
        {data.task && (
          <>
            <dt>{t("settings.memory.knowledge.whyLearnedInTask")}</dt>
            <dd>
              {data.task.available && data.task.title
                ? data.task.title
                : t("settings.memory.knowledge.whyTaskUnavailable")}
            </dd>
          </>
        )}
        {details.map(([key, value]) => (
          <div key={key} className="memory-knowledge-why-detail">
            <dt>{key}</dt>
            <dd>{String(value)}</dd>
          </div>
        ))}
        <dt>{t("settings.memory.knowledge.whyTrust")}</dt>
        <dd>
          {formatPercent(data.trust)} / {formatPercent(data.confidence)}
        </dd>
        <dt>{t("settings.memory.knowledge.whySeenAgain")}</dt>
        <dd>
          {data.reinforcedCount === 1
            ? t("settings.memory.knowledge.seenTimesOne", { count: data.reinforcedCount })
            : t("settings.memory.knowledge.seenTimesMany", { count: data.reinforcedCount })}
          {data.mergedRecords > 0
            ? t("settings.memory.knowledge.mergedFrom", { count: data.mergedRecords + 1 })
            : ""}
        </dd>
        <dt>{t("settings.memory.knowledge.whyEarlierVersions")}</dt>
        <dd>{data.revisionCount}</dd>
        <dt>{t("settings.memory.knowledge.whyFirstLearned")}</dt>
        <dd>{new Date(data.createdAt).toLocaleString(language)}</dd>
      </dl>
    </div>
  );
}

function KnowledgeItemRow({
  item,
  props,
}: {
  item: MemoryHubItem;
  props: MemoryKnowledgeViewProps;
}) {
  const { t, language } = useTranslation();
  const editing = props.editing?.id === item.id ? props.editing : null;
  const busy = props.busyId === item.id;
  const whyOpen = props.why?.id === item.id;
  return (
    <li className="memory-knowledge-item" data-item-id={item.id}>
      {editing ? (
        <div className="memory-knowledge-edit">
          <textarea
            className="settings-input"
            aria-label={t("settings.memory.knowledge.editAria")}
            value={editing.draft}
            maxLength={1000}
            onChange={(event) => props.onEditDraftChange(event.target.value)}
            disabled={busy}
          />
          <div className="memory-knowledge-actions">
            <button
              type="button"
              className="settings-button"
              onClick={props.onSaveEdit}
              disabled={busy || !editing.draft.trim()}
            >
              {busy ? t("settings.memory.common.saving") : t("settings.memory.common.save")}
            </button>
            <button
              type="button"
              className="memory-inline-btn"
              onClick={props.onCancelEdit}
              disabled={busy}
            >
              {t("settings.memory.common.cancel")}
            </button>
          </div>
        </div>
      ) : (
        <div className="memory-knowledge-content">{item.content}</div>
      )}
      <div className="memory-knowledge-meta">
        <span className={`settings-badge settings-badge--${sourceTone(item.source)}`}>
          {t(SOURCE_LABEL_KEYS[item.source])}
        </span>
        <span className="settings-badge settings-badge--outline">{scopeLabel(item, language)}</span>
        {item.kind !== "identity" && item.kind !== "preference" && (
          <span className="memory-knowledge-kind">{t(KIND_LABEL_KEYS[item.kind])}</span>
        )}
        {item.private && (
          <span className="settings-badge settings-badge--neutral">
            {t("settings.memory.knowledge.private")}
          </span>
        )}
        <span>
          {t("settings.memory.knowledge.confidence", {
            percent: formatPercent(item.confidence),
          })}
        </span>
        <span>
          {t("settings.memory.knowledge.lastUsed", {
            when: formatRelative(item.lastUsedAt, undefined, language),
          })}
        </span>
        <span title={item.originBotId ?? undefined}>
          {item.originBotId
            ? t("settings.memory.knowledge.botSource", {
                name: item.originBotName ?? item.originBotId,
              })
            : item.private
              ? t("settings.memory.knowledge.privateContext")
              : t("settings.memory.knowledge.sharedContext")}
        </span>
        <span>
          {t("settings.memory.knowledge.recorded", {
            date: new Date(item.createdAt).toLocaleDateString(language),
          })}
        </span>
      </div>
      {!editing && (
        <div className="memory-knowledge-actions">
          <button
            type="button"
            className={`memory-inline-btn${item.pinned ? " active" : ""}`}
            aria-pressed={item.pinned}
            onClick={() => props.onTogglePin(item)}
            disabled={busy || !props.canWrite}
          >
            {item.pinned
              ? t("settings.memory.knowledge.pinnedState")
              : t("settings.memory.knowledge.pin")}
          </button>
          <button
            type="button"
            className="memory-inline-btn"
            onClick={() => props.onStartEdit(item)}
            disabled={busy || !props.canWrite}
          >
            {t("settings.memory.common.edit")}
          </button>
          <button
            type="button"
            className="memory-inline-btn"
            aria-expanded={whyOpen}
            onClick={() => props.onToggleWhy(item)}
          >
            {t("settings.memory.knowledge.why")}
          </button>
          <button
            type="button"
            className="memory-inline-btn danger"
            onClick={() => props.onDelete(item)}
            disabled={busy || !props.canDelete}
          >
            {t("settings.memory.common.delete")}
          </button>
        </div>
      )}
      {whyOpen && props.why && <WhyPanel why={props.why} />}
    </li>
  );
}

/** Presentational view of the tab; MemoryKnowledgeTab owns the state and IPC. */
export function MemoryKnowledgeView(props: MemoryKnowledgeViewProps) {
  const { t, language } = useTranslation();
  const folder = props.folderView?.report.available ? props.folderView : null;
  const { groups: allGroups, fromOthers } = useMemo(
    () => groupKnowledge(props.items, language),
    [props.items, language],
  );
  // With the memory folder, facts are its entries; memory_items keeps the commitments.
  const groups = folder ? allGroups.filter((group) => group.id === "commitments") : allGroups;
  const filters = {
    query: props.query,
    kind: props.kindFilter,
    source: props.sourceFilter,
    pinnedOnly: props.pinnedOnly,
  };
  const folderFiles = folder ? filterFolderFiles(folder.report.files, filters) : [];
  const folderInbox = folder?.report.inbox
    ? (filterFolderFiles([folder.report.inbox], filters)[0] ?? null)
    : null;
  const folderBots = folder ? filterFolderFiles(folder.report.bots ?? [], filters) : [];
  const folderCount =
    [...folderFiles, ...folderBots].reduce((total, file) => total + file.entries.length, 0) +
    (folderInbox?.entries.length ?? 0);
  const hasGlobal =
    props.items.some((item) => item.scope === "global") ||
    (folder ? countFolderEntries(folder.report) > 0 : false);
  const filtered =
    Boolean(props.query.trim()) || Boolean(props.kindFilter) || Boolean(props.sourceFilter);

  return (
    <div className="memory-knowledge">
      <p className="settings-form-hint">
        {folder ? t("settings.memory.knowledge.hintFolder") : t("settings.memory.knowledge.hint")}
      </p>
      {props.notice && (
        <div role="status" className="memory-knowledge-notice">
          {props.notice}
        </div>
      )}
      {props.error && (
        <div role="alert" className="memory-knowledge-error">
          {props.error}
          <button type="button" className="memory-inline-btn" onClick={props.onDismissMessage}>
            {t("settings.memory.common.dismiss")}
          </button>
        </div>
      )}

      <div className="memory-knowledge-filters">
        <input
          className="settings-input"
          type="search"
          aria-label={t("settings.memory.knowledge.searchAria")}
          placeholder={t("settings.memory.knowledge.searchPlaceholder")}
          value={props.query}
          maxLength={500}
          onChange={(event) => props.onQueryChange(event.target.value)}
        />
        <select
          className="settings-select"
          aria-label={t("settings.memory.knowledge.filterKindAria")}
          value={props.kindFilter}
          onChange={(event) => props.onKindFilterChange(event.target.value as MemoryHubKind | "")}
        >
          {KIND_FILTERS.map((option) => (
            <option key={option.value || "all"} value={option.value}>
              {t(option.labelKey)}
            </option>
          ))}
        </select>
        <select
          className="settings-select"
          aria-label={t("settings.memory.knowledge.filterSourceAria")}
          value={props.sourceFilter}
          onChange={(event) =>
            props.onSourceFilterChange(event.target.value as MemoryHubSource | "")
          }
        >
          {SOURCE_FILTERS.map((option) => (
            <option key={option.value || "any"} value={option.value}>
              {t(option.labelKey)}
            </option>
          ))}
        </select>
        <label className="memory-knowledge-checkbox">
          <input
            type="checkbox"
            checked={props.pinnedOnly}
            onChange={(event) => props.onPinnedOnlyChange(event.target.checked)}
          />
          {t("settings.memory.knowledge.pinnedOnly")}
        </label>
      </div>

      {props.canWrite && (
        <div className="memory-knowledge-add">
          <input
            className="settings-input"
            aria-label={t("settings.memory.knowledge.newAria")}
            placeholder={t("settings.memory.knowledge.addPlaceholder")}
            value={props.addDraft.content}
            maxLength={1000}
            onChange={(event) =>
              props.onAddDraftChange({ ...props.addDraft, content: event.target.value })
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                props.onAdd();
              }
            }}
          />
          <select
            className="settings-select"
            aria-label={t("settings.memory.knowledge.kindAria")}
            value={props.addDraft.kind}
            onChange={(event) =>
              props.onAddDraftChange({
                ...props.addDraft,
                kind: event.target.value as MemoryHubAddableKind,
              })
            }
          >
            {MEMORY_HUB_ADDABLE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(KIND_LABEL_KEYS[kind])}
              </option>
            ))}
          </select>
          <select
            className="settings-select"
            aria-label={t("settings.memory.knowledge.scopeAria")}
            value={props.addDraft.scope}
            onChange={(event) =>
              props.onAddDraftChange({
                ...props.addDraft,
                scope: event.target.value === "global" ? "global" : "workspace",
              })
            }
          >
            <option value="global">{t("settings.memory.knowledge.everywhere")}</option>
            <option value="workspace">{t("settings.memory.knowledge.thisWorkspace")}</option>
          </select>
          <button
            type="button"
            className="settings-button"
            onClick={props.onAdd}
            disabled={!props.addDraft.content.trim() || props.busyId === "add"}
          >
            {props.busyId === "add"
              ? t("settings.memory.knowledge.adding")
              : t("settings.memory.knowledge.add")}
          </button>
        </div>
      )}

      {folder && (
        <MemoryFolderKnowledge
          {...folder}
          files={folderFiles}
          inbox={folderInbox}
          bots={folderBots}
        />
      )}

      {props.loading && props.items.length === 0 && folderCount === 0 ? (
        <div className="settings-loading" role="status">
          {t("settings.memory.knowledge.loading")}
        </div>
      ) : !props.error && groups.length === 0 && fromOthers.length === 0 && folderCount === 0 ? (
        <div className="settings-empty">
          {filtered ? t("settings.memory.knowledge.noMatch") : t("settings.memory.knowledge.empty")}
        </div>
      ) : null}

      {groups.map((group) => (
        <section
          key={group.id}
          className="memory-knowledge-group"
          aria-label={group.title}
          data-group={group.id}
        >
          <h4>
            {group.title} <span className="memory-knowledge-count">{group.items.length}</span>
          </h4>
          <ul className="memory-knowledge-list">
            {group.items.map((item) => (
              <KnowledgeItemRow key={item.id} item={item} props={props} />
            ))}
          </ul>
        </section>
      ))}

      {fromOthers.length > 0 && (
        <details className="memory-knowledge-group memory-knowledge-others" data-group="others">
          <summary>
            {t("settings.memory.knowledge.fromOthers")}{" "}
            <span className="memory-knowledge-count">{fromOthers.length}</span>
          </summary>
          <p className="settings-form-hint">{t("settings.memory.knowledge.fromOthersHint")}</p>
          <ul className="memory-knowledge-list">
            {fromOthers.map((item) => (
              <KnowledgeItemRow key={item.id} item={item} props={props} />
            ))}
          </ul>
        </details>
      )}

      <div className="memory-knowledge-footer">
        <span className="settings-form-hint">
          {folder
            ? t("settings.memory.knowledge.footerFolder", {
                folderCount,
                items: props.items.length,
                total: props.total,
              })
            : t("settings.memory.knowledge.footerItems", {
                items: props.items.length,
                total: props.total,
              })}
        </span>
        {props.hasMore && (
          <button
            type="button"
            className="memory-inline-btn"
            onClick={props.onLoadMore}
            disabled={props.loading}
          >
            {props.loading
              ? t("settings.memory.common.loading")
              : t("settings.memory.common.loadMore")}
          </button>
        )}
        {props.canDelete && (
          <button
            type="button"
            className="memory-inline-btn danger"
            onClick={props.onClearGlobal}
            disabled={!hasGlobal || props.busyId === "clear-global"}
            title={hasGlobal ? undefined : t("settings.memory.knowledge.noGlobalToClear")}
          >
            {props.busyId === "clear-global"
              ? t("settings.memory.knowledge.clearing")
              : t("settings.memory.knowledge.clearGlobal")}
          </button>
        )}
      </div>
    </div>
  );
}

function knowledgeApi(): MemoryKnowledgeApi & Partial<MemoryFolderApi> {
  return window.electronAPI;
}

export const MEMORY_KNOWLEDGE_METHODS = [
  "listMemoryItems",
  "addMemoryItem",
  "updateMemoryItem",
  "setMemoryItemPinned",
  "deleteMemoryItem",
  "getMemoryItemWhy",
  "clearGlobalMemoryItems",
] as const;

interface KnowledgeList {
  request: MemoryHubListRequest;
  items: MemoryHubItem[];
  total: number;
  hasMore: boolean;
  loading: boolean;
  error?: string;
}

export function MemoryKnowledgeTab({
  workspaceId,
  canWrite = true,
  canDelete = true,
  api = knowledgeApi,
  confirm = (message: string) => window.confirm(message),
  initialSourceFilter = "",
  onOpenTask,
  focusBotId,
}: {
  workspaceId: string;
  canWrite?: boolean;
  canDelete?: boolean;
  /** Source filter to start with ("Show" in the Sources tab). */
  initialSourceFilter?: MemoryHubSource | "";
  api?: () => MemoryKnowledgeApi & Partial<MemoryFolderApi>;
  confirm?: (message: string) => boolean;
  /** Open the task a memory folder entry was learned in. */
  onOpenTask?: (taskId: string) => void;
  /** Bring this bot's own memory into view (opened from the bot's "What this bot knows"). */
  focusBotId?: string;
}) {
  const { t, language } = useTranslation();
  const [list, setList] = useState<KnowledgeList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // "Open in Memory Hub" (per-reply Memory used) starts the tab filtered to that item.
  const [query, setQuery] = useState(() => takeMemoryHubFocus(workspaceId)?.query ?? "");
  const [kindFilter, setKindFilter] = useState<MemoryHubKind | "">("");
  const [sourceFilter, setSourceFilter] = useState<MemoryHubSource | "">(initialSourceFilter);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null);
  const [why, setWhy] = useState<KnowledgeWhyState | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [addDraft, setAddDraft] = useState<MemoryKnowledgeViewProps["addDraft"]>({
    content: "",
    kind: "preference",
    scope: "global",
  });
  const search = query.trim();
  const request = useMemo<MemoryHubListRequest>(
    () => ({
      workspaceId,
      query: search || undefined,
      kinds: kindFilter ? [kindFilter] : undefined,
      sources: sourceFilter ? [sourceFilter] : undefined,
      pinnedOnly: pinnedOnly || undefined,
      limit: MEMORY_KNOWLEDGE_PAGE_SIZE,
    }),
    [workspaceId, search, kindFilter, sourceFilter, pinnedOnly],
  );
  const visibleList = list?.request === request ? list : null;
  const items = visibleList?.items ?? [];
  const activeRequest = useRef(request);
  activeRequest.current = request;
  const generation = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const available = MEMORY_KNOWLEDGE_METHODS.every((method) => hasHostMethod(method));
  const folderAvailable = MEMORY_FOLDER_METHODS.every(
    (method) => hasHostMethod(method) && typeof api()[method] === "function",
  );
  const canOpenFile =
    hasHostMethod("openMemoryRepoFile") && typeof api().openMemoryRepoFile === "function";
  const canKeep =
    hasHostMethod("keepMemoryRepoEntry") && typeof api().keepMemoryRepoEntry === "function";
  const [folderReport, setFolderReport] = useState<MemoryRepoEntriesReport | null>(null);
  const [folderEditing, setFolderEditing] = useState<{ ref: string; draft: string } | null>(null);
  const [folderBusyRef, setFolderBusyRef] = useState<string | null>(null);
  const folderRef = useRef(folderReport);
  folderRef.current = folderReport;
  const folderApi = api as () => MemoryFolderApi;

  const loadFolder = useCallback(async () => {
    if (!workspaceId || !folderAvailable) return;
    try {
      setFolderReport(await folderApi().getMemoryRepoEntries({ workspaceId }));
    } catch (folderError) {
      setFolderReport(null);
      setError(
        folderError instanceof Error
          ? folderError.message
          : t("settings.memory.knowledge.loadFolderFailed"),
      );
    }
  }, [folderApi, workspaceId, folderAvailable, t]);

  useEffect(() => {
    setFolderEditing(null);
    if (available) void loadFolder();
  }, [loadFolder, available]);

  const applyFolder = async (
    busy: string,
    run: (report: MemoryRepoEntriesReport) => Promise<FolderFlowResult>,
  ) => {
    const report = folderRef.current;
    if (!report) return null;
    setFolderBusyRef(busy);
    try {
      const result = await run(report);
      setFolderReport(result.report);
      if (!result.cancelled) {
        setError(result.error ?? null);
        setNotice(result.error ? null : (result.notice ?? null));
      }
      return result;
    } finally {
      setFolderBusyRef(null);
    }
  };

  const load = useCallback(
    async (offset: number) => {
      if (!request.workspaceId) return;
      const current = ++generation.current;
      setList((previous) =>
        previous?.request === request
          ? { ...previous, loading: true, error: undefined }
          : { request, items: [], total: 0, hasMore: false, loading: true },
      );
      try {
        const page = await api().listMemoryItems({ ...request, offset });
        if (current !== generation.current || activeRequest.current !== request) return;
        setList((previous) => ({
          request,
          items:
            offset && previous?.request === request
              ? [...previous.items, ...page.items]
              : page.items,
          total: page.total,
          hasMore: page.hasMore,
          loading: false,
        }));
        setError(null);
      } catch (loadError) {
        if (current !== generation.current || activeRequest.current !== request) return;
        setList((previous) =>
          previous?.request === request
            ? {
                ...previous,
                loading: false,
                error:
                  loadError instanceof Error
                    ? loadError.message
                    : t("settings.memory.knowledge.loadMemoriesFailed"),
              }
            : previous,
        );
      }
    },
    [api, request, t],
  );
  const loadCurrent = useRef(load);
  loadCurrent.current = load;

  useEffect(() => {
    setEditing(null);
    setWhy(null);
    setNotice(null);
    if (!available) return;
    const timer = setTimeout(() => void load(0), search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, available, search]);

  const apply = async (
    busy: string,
    run: () => Promise<{
      items: MemoryHubItem[];
      error?: string;
      notice?: string;
      cancelled?: boolean;
    }>,
  ) => {
    const previousItems = itemsRef.current;
    setBusyId(busy);
    try {
      const result = await run();
      if (!result.error && !result.cancelled && result.items !== previousItems) {
        if (activeRequest.current !== request || itemsRef.current !== previousItems) {
          // Re-read the active filter instead of restoring the rows the action started with.
          void loadCurrent.current(0);
        } else {
          const delta = result.items.length - previousItems.length;
          setList((previous) =>
            previous?.request === request
              ? { ...previous, items: result.items, total: Math.max(0, previous.total + delta) }
              : previous,
          );
        }
      }
      setError(result.error ?? null);
      setNotice(result.error ? null : (result.notice ?? null));
      return result;
    } finally {
      setBusyId((current) => (current === busy ? null : current));
    }
  };

  if (!available) {
    return <p className="settings-form-hint">{t("settings.memory.knowledge.notConnected")}</p>;
  }

  return (
    <MemoryKnowledgeView
      items={items}
      total={visibleList?.total ?? 0}
      hasMore={visibleList?.hasMore ?? false}
      loading={Boolean(workspaceId) && (visibleList?.loading ?? true)}
      error={error ?? visibleList?.error ?? null}
      notice={notice}
      query={query}
      kindFilter={kindFilter}
      sourceFilter={sourceFilter}
      pinnedOnly={pinnedOnly}
      editing={editing}
      why={why}
      busyId={busyId}
      addDraft={addDraft}
      canWrite={canWrite}
      canDelete={canDelete}
      onQueryChange={setQuery}
      onKindFilterChange={setKindFilter}
      onSourceFilterChange={setSourceFilter}
      onPinnedOnlyChange={setPinnedOnly}
      onAddDraftChange={setAddDraft}
      onAdd={() =>
        void apply("add", () =>
          addKnowledgeItem(api(), workspaceId, itemsRef.current, addDraft, language),
        ).then((result) => {
          if (result.error) return;
          setAddDraft((draft) => ({ ...draft, content: "" }));
          // A fact added while the folder runs is a line in it.
          void loadFolder();
        })
      }
      onStartEdit={(item) => {
        setWhy(null);
        setEditing({ id: item.id, draft: item.content });
      }}
      onEditDraftChange={(draft) => setEditing((value) => (value ? { ...value, draft } : value))}
      onSaveEdit={() => {
        const target = editing;
        if (!target) return;
        void apply(target.id, () =>
          editKnowledgeItem(
            api(),
            workspaceId,
            itemsRef.current,
            target.id,
            target.draft,
            language,
          ),
        ).then((result) => {
          if (!result.error) setEditing((current) => (current === target ? null : current));
        });
      }}
      onCancelEdit={() => setEditing(null)}
      onTogglePin={(item) =>
        void apply(item.id, () =>
          toggleKnowledgePin(api(), workspaceId, itemsRef.current, item, language),
        )
      }
      onDelete={(item) =>
        void apply(item.id, () =>
          deleteKnowledgeItem(api(), workspaceId, itemsRef.current, item, confirm, language),
        )
      }
      onToggleWhy={(item) => {
        if (why?.id === item.id) {
          setWhy(null);
          return;
        }
        setWhy({ id: item.id, loading: true, data: null, error: null });
        api()
          .getMemoryItemWhy({ workspaceId, id: item.id })
          .then((data) =>
            setWhy((value) =>
              value?.id === item.id ? { id: item.id, loading: false, data, error: null } : value,
            ),
          )
          .catch((whyError: unknown) =>
            setWhy((value) =>
              value?.id === item.id
                ? {
                    id: item.id,
                    loading: false,
                    data: null,
                    error:
                      whyError instanceof Error
                        ? whyError.message
                        : t("settings.memory.knowledge.provenanceUnavailable"),
                  }
                : value,
            ),
          );
      }}
      onClearGlobal={() =>
        void apply("clear-global", () =>
          clearGlobalKnowledge(api(), workspaceId, itemsRef.current, confirm, language),
        ).then(() => void loadFolder())
      }
      onLoadMore={() => void load(items.length)}
      onDismissMessage={() => {
        setError(null);
        setNotice(null);
        setList((previous) =>
          previous?.request === request ? { ...previous, error: undefined } : previous,
        );
      }}
      folderView={
        folderReport
          ? {
              report: folderReport,
              editing: folderEditing,
              busyRef: folderBusyRef,
              canWrite: canWrite && folderReport.writable,
              canDelete: canDelete && folderReport.writable,
              canOpenFile,
              onOpenTask,
              focusBotId,
              onStartEdit: (entry: MemoryRepoHubEntry) =>
                setFolderEditing({ ref: entry.ref, draft: entry.text }),
              onEditDraftChange: (draft: string) =>
                setFolderEditing((value) => (value ? { ...value, draft } : value)),
              onCancelEdit: () => setFolderEditing(null),
              onSaveEdit: () => {
                const target = folderEditing;
                const entry = target ? findFolderEntry(folderReport, target.ref) : null;
                if (!target || !entry) return;
                void applyFolder(entry.ref, (report) =>
                  editFolderEntry(folderApi(), workspaceId, report, entry, target.draft, language),
                ).then((result) => {
                  if (result && !result.error) setFolderEditing(null);
                });
              },
              onPin: (entry: MemoryRepoHubEntry) =>
                void applyFolder(entry.ref, (report) =>
                  pinFolderEntry(folderApi(), workspaceId, report, entry, language),
                ),
              onDelete: (entry: MemoryRepoHubEntry) =>
                void applyFolder(entry.ref, (report) =>
                  deleteFolderEntry(folderApi(), workspaceId, report, entry, confirm, language),
                ),
              ...(canKeep
                ? {
                    onKeep: (entry: MemoryRepoHubEntry, target: MemoryRepoKeepTarget) =>
                      void applyFolder(entry.ref, (report) =>
                        keepFolderEntry(folderApi(), workspaceId, report, entry, target, language),
                      ),
                  }
                : {}),
              onOpenFile: (path: string) => {
                const open = api().openMemoryRepoFile;
                if (!open) return;
                open({ workspaceId, path }).catch((openError: unknown) =>
                  setError(
                    openError instanceof Error
                      ? openError.message
                      : t("settings.memory.knowledge.openFileFailed"),
                  ),
                );
              },
            }
          : undefined
      }
    />
  );
}

function findFolderEntry(report: MemoryRepoEntriesReport, ref: string): MemoryRepoHubEntry | null {
  for (const file of [
    ...report.files,
    ...(report.bots ?? []),
    ...(report.inbox ? [report.inbox] : []),
  ]) {
    const entry = file.entries.find((candidate) => candidate.ref === ref);
    if (entry) return entry;
  }
  return null;
}
