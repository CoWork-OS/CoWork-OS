import { useEffect, useRef } from "react";
import type {
  MemoryRepoHubEntry,
  MemoryRepoHubFile,
  MemoryRepoKeepTarget,
} from "../../../shared/memory-repo-types";
import type { CatalogStringKey, Translator } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import { KIND_LABEL_KEYS } from "./memory-knowledge-model";
import { folderFileHint } from "./memory-folder-model";
import type { MemoryHubKind } from "../../../shared/memory-hub-types";

export interface MemoryFolderKnowledgeProps {
  /** The files to show (already filtered), inbox excluded. */
  files: MemoryRepoHubFile[];
  /** `inbox.md` (filtered), shown apart as "Unreviewed". */
  inbox: MemoryRepoHubFile | null;
  /** Bots' own files (filtered), shown together under "Bots". */
  bots?: MemoryRepoHubFile[];
  /** The bot whose section to bring into view (opened from that bot). */
  focusBotId?: string;
  editing: { ref: string; draft: string } | null;
  busyRef: string | null;
  canWrite: boolean;
  canDelete: boolean;
  canOpenFile: boolean;
  onStartEdit: (entry: MemoryRepoHubEntry) => void;
  onEditDraftChange: (value: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onPin: (entry: MemoryRepoHubEntry) => void;
  /** Keep an inbox entry as yours (absent: only "Keep and pin" is offered). */
  onKeep?: (entry: MemoryRepoHubEntry, target: MemoryRepoKeepTarget) => void;
  onDelete: (entry: MemoryRepoHubEntry) => void;
  onOpenFile: (path: string) => void;
  /** Open the task an entry was learned in (absent: the task is shown, not linked). */
  onOpenTask?: (taskId: string) => void;
}

function kindLabel(kind: string | null, t: Translator): string | null {
  if (!kind || kind === "identity" || kind === "preference") return null;
  const key = KIND_LABEL_KEYS[kind as MemoryHubKind];
  return key ? t(key) : null;
}

const KEEP_ACTIONS: ReadonlyArray<{
  target: MemoryRepoKeepTarget;
  labelKey: CatalogStringKey;
  titleKey: CatalogStringKey;
}> = [
  {
    target: "me",
    labelKey: "settings.memory.folder.keepAboutMe",
    titleKey: "settings.memory.folder.keepAboutMeTitle",
  },
  {
    target: "lessons",
    labelKey: "settings.memory.folder.keepLesson",
    titleKey: "settings.memory.folder.keepLessonTitle",
  },
  {
    target: "workspace",
    labelKey: "settings.memory.folder.keepWorkspace",
    titleKey: "settings.memory.folder.keepWorkspaceTitle",
  },
];

function FolderEntryRow({
  entry,
  file,
  props,
}: {
  entry: MemoryRepoHubEntry;
  file: MemoryRepoHubFile;
  props: MemoryFolderKnowledgeProps;
}) {
  const { t } = useTranslation();
  const editing = props.editing?.ref === entry.ref ? props.editing : null;
  const busy = props.busyRef === entry.ref;
  const kind = kindLabel(entry.kind, t);
  return (
    <li className="memory-knowledge-item" data-entry-ref={entry.ref}>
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
        <div className="memory-knowledge-content">{entry.text}</div>
      )}
      <div className="memory-knowledge-meta">
        <span
          className={`settings-badge settings-badge--${entry.by === "user" ? "success" : "neutral"}`}
        >
          {entry.by === "user"
            ? t("settings.memory.folder.byYou")
            : t("settings.memory.folder.byCoWork")}
        </span>
        {entry.source === "import" && (
          <span className="settings-badge settings-badge--outline">
            {t("settings.memory.folder.imported")}
          </span>
        )}
        {kind && <span className="memory-knowledge-kind">{kind}</span>}
        {entry.added && <span>{t("settings.memory.folder.added", { date: entry.added })}</span>}
        {entry.taskId &&
          (props.onOpenTask ? (
            <button
              type="button"
              className="memory-inline-btn"
              onClick={() => props.onOpenTask?.(entry.taskId as string)}
            >
              {t("settings.memory.folder.sourceTask")}
            </button>
          ) : (
            <span>{t("settings.memory.folder.fromTask")}</span>
          ))}
      </div>
      {!editing && (
        <div className="memory-knowledge-actions">
          {file.role === "inbox" &&
            props.onKeep &&
            KEEP_ACTIONS.map((action) => (
              <button
                key={action.target}
                type="button"
                className="memory-inline-btn"
                onClick={() => props.onKeep?.(entry, action.target)}
                disabled={busy || !props.canWrite}
                title={t(action.titleKey)}
              >
                {t(action.labelKey)}
              </button>
            ))}
          {file.role !== "entry" && file.role !== "bot" && (
            <button
              type="button"
              className="memory-inline-btn"
              onClick={() => props.onPin(entry)}
              disabled={busy || !props.canWrite}
              title={t("settings.memory.folder.pinTitle")}
            >
              {file.role === "inbox"
                ? t("settings.memory.folder.keepAndPin")
                : t("settings.memory.knowledge.pin")}
            </button>
          )}
          <button
            type="button"
            className="memory-inline-btn"
            onClick={() => props.onStartEdit(entry)}
            disabled={busy || !props.canWrite}
          >
            {t("settings.memory.common.edit")}
          </button>
          <button
            type="button"
            className="memory-inline-btn danger"
            onClick={() => props.onDelete(entry)}
            disabled={busy || !props.canDelete}
          >
            {t("settings.memory.common.delete")}
          </button>
        </div>
      )}
    </li>
  );
}

function FolderFileSection({
  file,
  props,
}: {
  file: MemoryRepoHubFile;
  props: MemoryFolderKnowledgeProps;
}) {
  const { t, language } = useTranslation();
  return (
    <>
      <h4>
        {file.title} <span className="memory-knowledge-count">{file.entries.length}</span>
        {file.botDeleted && (
          <span className="settings-badge settings-badge--outline">
            {t("settings.memory.folder.botDeleted")}
          </span>
        )}
        <span className="memory-knowledge-file-path">
          {file.path} · {folderFileHint(file, language)}
        </span>
        {props.canOpenFile && (
          <button
            type="button"
            className="memory-inline-btn"
            onClick={() => props.onOpenFile(file.path)}
          >
            {t("settings.memory.folder.openFile")}
          </button>
        )}
      </h4>
      <ul className="memory-knowledge-list">
        {file.entries.map((entry) => (
          <FolderEntryRow key={entry.ref} entry={entry} file={file} props={props} />
        ))}
      </ul>
      {file.truncated && (
        <p className="settings-form-hint">{t("settings.memory.folder.truncated")}</p>
      )}
    </>
  );
}

/** The memory folder part of "What CoWork knows": one section per file, the inbox apart. */
export function MemoryFolderKnowledge(props: MemoryFolderKnowledgeProps) {
  const { t } = useTranslation();
  const botsRef = useRef<HTMLElement | null>(null);
  const bots = props.bots ?? [];
  const focusVisible = Boolean(
    props.focusBotId && bots.some((file) => file.botId === props.focusBotId),
  );
  useEffect(() => {
    if (!focusVisible || !props.focusBotId) return;
    const section = botsRef.current?.querySelector<HTMLElement>(
      `[data-bot-id="${CSS.escape(props.focusBotId)}"]`,
    );
    section?.scrollIntoView?.({ block: "start" });
  }, [focusVisible, props.focusBotId]);
  return (
    <div className="memory-folder-knowledge" data-section="memory-folder">
      {props.files.map((file) => (
        <section
          key={file.path}
          className="memory-knowledge-group"
          aria-label={file.title}
          data-file={file.path}
        >
          <FolderFileSection file={file} props={props} />
        </section>
      ))}
      {bots.length > 0 && (
        <section
          ref={botsRef}
          className="memory-knowledge-group"
          aria-label={t("settings.memory.folder.botsAria")}
          data-group="bots"
        >
          <h3 className="memory-knowledge-bots-heading">
            {t("settings.memory.folder.botsHeading")}
          </h3>
          <p className="settings-form-hint">{t("settings.memory.folder.botsHint")}</p>
          {bots.map((file) => (
            <div
              key={file.path}
              className={`memory-knowledge-bot${file.botId && file.botId === props.focusBotId ? " focused" : ""}`}
              data-file={file.path}
              data-bot-id={file.botId}
            >
              <FolderFileSection file={file} props={props} />
            </div>
          ))}
        </section>
      )}
      {props.inbox && props.inbox.entries.length > 0 && (
        <details
          className="memory-knowledge-group memory-knowledge-others"
          data-file={props.inbox.path}
          data-group="unreviewed"
        >
          <summary>
            {t("settings.memory.folder.unreviewed")}{" "}
            <span className="memory-knowledge-count">{props.inbox.entries.length}</span>
          </summary>
          <p className="settings-form-hint">{t("settings.memory.folder.inboxHint")}</p>
          <FolderFileSection file={props.inbox} props={props} />
        </details>
      )}
    </div>
  );
}
