import { useCallback, useEffect, useRef, useState } from "react";
import type {
  MemoryRepoCompactResult,
  MemoryRepoDreamNowResult,
  MemoryRepoDreamsReport,
  MemoryRepoImportResult,
  MemoryRepoStatusReport,
  MemoryRepoSyncNowResult,
} from "../../../shared/memory-repo-types";
import type { MemoryFeaturesSettings, MemoryRepoTeamRepoSetting } from "../../../shared/types";
import { translate } from "../../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../../i18n/index";
import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { useTranslation } from "../../i18n/useTranslation";
import { hasHostMethod } from "../../host/browser-capabilities";
import {
  dreamLastLine,
  dreamNowMessage,
  dreamScheduleHint,
  dreamUpkeepHint,
} from "./memory-repo-dreams-model";
import { formatMemoryRelative } from "./memory-settings-model";
import {
  MemoryRepoSyncView,
  MemoryRepoTeamView,
  memoryRepoSyncLine,
  syncNowMessage,
  teamRepoStatusFor,
  teamRepoStatusLine,
  type SectionMessage,
} from "./MemoryRepoSyncTeam";
import {
  DisclosureButton,
  SettingsBadge,
  SettingsFeedback,
  SettingsRow,
  SettingsSwitch,
} from "./SettingsRow";

/** `memoryRepoDreamDailyTokenBudget` when unset (the settings manager's default). */
export const MEMORY_REPO_DREAM_DEFAULT_BUDGET = 50_000;

/** The preload methods the memory folder settings use (injected in tests). */
export type MemoryRepoApi = {
  getMemoryFeaturesSettings: () => Promise<MemoryFeaturesSettings>;
  saveMemoryFeaturesSettings: (settings: MemoryFeaturesSettings) => Promise<{ success: boolean }>;
  getMemoryRepoStatus: () => Promise<MemoryRepoStatusReport>;
  openMemoryRepoFolder?: () => Promise<{ success: true }>;
  compactMemoryRepoHistory: () => Promise<MemoryRepoCompactResult>;
  getMemoryRepoDreams?: () => Promise<MemoryRepoDreamsReport>;
  dreamMemoryRepoNow?: () => Promise<MemoryRepoDreamNowResult>;
  syncMemoryRepoNow?: () => Promise<MemoryRepoSyncNowResult>;
  /** Desktop only: main opens a folder picker and imports its notes into the inbox. */
  importMemoryRepoFolder?: () => Promise<MemoryRepoImportResult>;
};

/** The host methods without which the memory folder settings are not shown. */
export const MEMORY_REPO_METHODS = ["getMemoryRepoStatus", "compactMemoryRepoHistory"] as const;

/** The result line of "Folder of notes"; null when the picker was closed. */
export function importResultMessage(
  result: MemoryRepoImportResult,
  language: SupportedLanguage = "en",
): { tone: "success" | "error"; text: string } | null {
  if (result.cancelled) return null;
  if (result.error) return { tone: "error", text: result.error };
  if (result.imported === 0) {
    const why =
      result.files === 0
        ? translate(language, "settings.memory.repo.import.reason.noFiles")
        : result.duplicates > 0
          ? translate(language, "settings.memory.repo.import.reason.duplicates")
          : translate(language, "settings.memory.repo.import.reason.unkept");
    const text = result.folderName
      ? translate(language, "settings.memory.repo.import.nothing.withFolder", {
          folder: result.folderName,
          reason: why,
        })
      : translate(language, "settings.memory.repo.import.nothing.withoutFolder", { reason: why });
    return { tone: "success", text };
  }
  const extra = [
    result.duplicates > 0
      ? result.duplicates === 1
        ? translate(language, "settings.memory.repo.import.duplicateLeftOut.one")
        : translate(language, "settings.memory.repo.import.duplicateLeftOut.many", {
            count: result.duplicates,
          })
      : "",
    result.skipped > 0
      ? translate(language, "settings.memory.repo.import.skipped", { count: result.skipped })
      : "",
    result.truncated ? translate(language, "settings.memory.repo.import.truncated") : "",
  ].filter(Boolean);
  const extraText = extra.length ? ` (${extra.join("; ")})` : "";
  if (result.imported === 1) {
    return {
      tone: "success",
      text: result.folderName
        ? translate(language, "settings.memory.repo.import.done.one.withFolder", {
            folder: result.folderName,
            extra: extraText,
          })
        : translate(language, "settings.memory.repo.import.done.one.withoutFolder", {
            extra: extraText,
          }),
    };
  }
  return {
    tone: "success",
    text: result.folderName
      ? translate(language, "settings.memory.repo.import.done.many.withFolder", {
          count: result.imported,
          folder: result.folderName,
          extra: extraText,
        })
      : translate(language, "settings.memory.repo.import.done.many.withoutFolder", {
          count: result.imported,
          extra: extraText,
        }),
  };
}

export const COMPACT_HISTORY_CONFIRM =
  "Compact the memory folder's history?\n\nRemoves old versions so deleted memories are really gone. This can't be undone.";

/** The compact confirmation; with sync on the remote's history is replaced too. */
export function compactHistoryConfirm(
  syncConfigured: boolean,
  language: SupportedLanguage = "en",
): string {
  const base =
    language === "en"
      ? COMPACT_HISTORY_CONFIRM
      : translate(language, "settings.memory.repo.compactConfirm");
  if (!syncConfigured) return base;
  const suffix =
    language === "en"
      ? "It also replaces the history of your synced repository."
      : translate(language, "settings.memory.repo.compactConfirmSyncSuffix");
  return `${base} ${suffix}`;
}

/** The message of an error from main, without Electron's "Error invoking remote method" prefix. */
export function memoryRepoErrorMessage(
  error: unknown,
  fallback: string,
  language: SupportedLanguage = "en",
): string {
  void language;
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, "").trim();
  return cleaned || fallback;
}

/** One line describing the folder's state. */
export function memoryRepoStatusLine(
  status: MemoryRepoStatusReport | null,
  language: SupportedLanguage = "en",
): {
  tone: "success" | "warning" | "neutral";
  text: string;
} {
  if (!status)
    return {
      tone: "neutral",
      text: translate(language, "settings.memory.repo.status.checking"),
    };
  if (!status.enabled)
    return {
      tone: "neutral",
      text: translate(language, "settings.memory.repo.status.disabled"),
    };
  if (!status.ready) {
    return {
      tone: "warning",
      text: status.problem
        ? translate(language, "settings.memory.repo.status.notReadyWithProblem", {
            problem: status.problem,
          })
        : translate(language, "settings.memory.repo.status.notReady"),
    };
  }
  const parts: string[] = [translate(language, "settings.memory.repo.status.ready")];
  if (!status.gitAvailable) parts.push(translate(language, "settings.memory.repo.status.noGit"));
  else if (status.lastCommitAt)
    parts.push(
      translate(language, "settings.memory.repo.status.lastChange", {
        when: formatMemoryRelative(status.lastCommitAt, language),
      }),
    );
  if (status.clean === false)
    parts.push(translate(language, "settings.memory.repo.status.uncommitted"));
  if (status.lastWriteError)
    parts.push(
      translate(language, "settings.memory.repo.status.lastWriteFailed", {
        error: status.lastWriteError,
      }),
    );
  const warn = !status.gitAvailable || Boolean(status.lastWriteError);
  return { tone: warn ? "warning" : "success", text: `${parts.join("; ")}.` };
}

/** The badge next to "Memory folder". */
export function memoryRepoBadge(
  status: MemoryRepoStatusReport | null,
  language: SupportedLanguage = "en",
): {
  tone: "success" | "warning" | "neutral";
  label: string;
} {
  if (!status) return { tone: "neutral", label: "..." };
  if (!status.enabled) {
    return { tone: "neutral", label: translate(language, "settings.memory.common.off") };
  }
  const line = memoryRepoStatusLine(status, language);
  return line.tone === "warning"
    ? { tone: "warning", label: translate(language, "settings.memory.common.check") }
    : { tone: "success", label: translate(language, "settings.memory.common.ready") };
}

/** The Team memory row's summary: none, or how many repos and their names. */
export function teamMemorySummary(
  repos: readonly MemoryRepoTeamRepoSetting[],
  language: SupportedLanguage = "en",
): string {
  if (repos.length === 0) return translate(language, "settings.memory.repo.teamNone");
  const names = repos.map((repo) => repo.name).join(", ");
  if (repos.length === 1) {
    return translate(language, "settings.memory.repo.teamSummary.one", { names });
  }
  return translate(language, "settings.memory.repo.teamSummary.many", {
    count: repos.length,
    names,
  });
}

function defaultApi(): MemoryRepoApi {
  return window.electronAPI;
}

type Feedback = { tone: "success" | "error"; text: string } | null;

export interface MemoryRepoControllerOptions {
  features: MemoryFeaturesSettings;
  /** Called with the stored settings after a save. */
  onFeaturesSaved: (settings: MemoryFeaturesSettings) => void;
  api?: () => MemoryRepoApi;
  confirm?: (message: string) => boolean;
  /** Re-read the status this long after a save, once main has restarted the folder. */
  settleMs?: number;
  /** False where the host has no memory folder: nothing is loaded. */
  available?: boolean;
}

/** The state and actions of the memory folder, shared by its row, Import and Advanced. */
export interface MemoryRepoController {
  features: MemoryFeaturesSettings;
  status: MemoryRepoStatusReport | null;
  enabled: boolean;
  /** The folder is on and ready. */
  ready: boolean;
  busy: "save" | "open" | "compact" | "import" | null;
  /** Results of the folder switch, Open and Dreaming switch. */
  message: Feedback;
  /** Results of the folder location and Compact history (Advanced). */
  locationMessage: Feedback;
  /** Result of "Folder of notes" (Import). */
  importMessage: Feedback;
  syncMessage: SectionMessage;
  teamMessage: SectionMessage;
  dreamMessage: Feedback;
  dreams: MemoryRepoDreamsReport | null;
  syncing: boolean;
  dreaming: boolean;
  canOpen: boolean;
  canImport: boolean;
  canSyncNow: boolean;
  canListDreams: boolean;
  canDreamNow: boolean;
  pathDraft: string;
  setPathDraft: (path: string) => void;
  setEnabled: (on: boolean) => void;
  setDreamingEnabled: (on: boolean) => void;
  savePath: () => void;
  saveRemoteUrl: (url: string) => void;
  setConfirmedPrivate: (confirmed: boolean) => void;
  saveTeamRepos: (repos: MemoryRepoTeamRepoSetting[], done: string) => Promise<boolean>;
  syncNow: () => void;
  openFolder: () => void;
  importFolder: () => void;
  compact: () => void;
  dreamNow: () => void;
}

/**
 * The memory folder (docs/memory-repo-phase1-design.md §9): switch the markdown + git
 * memory folder on or off, choose where it lives, open it, import notes, compact its
 * history, dream, sync and read team memory. The path is only ever sent as the
 * `memoryRepoPath` setting; main validates it on save.
 */
export function useMemoryRepoController({
  features,
  onFeaturesSaved,
  api = defaultApi,
  confirm = (message: string) => window.confirm(message),
  settleMs = 1500,
  available = true,
}: MemoryRepoControllerOptions): MemoryRepoController {
  const [status, setStatus] = useState<MemoryRepoStatusReport | null>(null);
  const [pathDraft, setPathDraft] = useState(features.memoryRepoPath ?? "");
  const [busy, setBusy] = useState<MemoryRepoController["busy"]>(null);
  const [message, setMessage] = useState<Feedback>(null);
  const [locationMessage, setLocationMessage] = useState<Feedback>(null);
  const [importMessage, setImportMessage] = useState<Feedback>(null);
  const [syncMessage, setSyncMessage] = useState<SectionMessage>(null);
  const [teamMessage, setTeamMessage] = useState<SectionMessage>(null);
  const [syncing, setSyncing] = useState(false);
  const [dreams, setDreams] = useState<MemoryRepoDreamsReport | null>(null);
  const [dreaming, setDreaming] = useState(false);
  const [dreamMessage, setDreamMessage] = useState<Feedback>(null);
  const generation = useRef(0);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canOpen = hasHostMethod("openMemoryRepoFolder");
  // Desktop only: the browser host has no native folder picker (and no such method).
  const canImport = hasHostMethod("importMemoryRepoFolder");
  const canSyncNow = hasHostMethod("syncMemoryRepoNow");
  const canListDreams = hasHostMethod("getMemoryRepoDreams");
  const canDreamNow = hasHostMethod("dreamMemoryRepoNow");
  const enabled = features.memoryRepoEnabled === true;

  useEffect(() => setPathDraft(features.memoryRepoPath ?? ""), [features.memoryRepoPath]);

  const loadDreams = useCallback(async () => {
    const list = api().getMemoryRepoDreams;
    if (!canListDreams || !list) return;
    try {
      setDreams(await list());
    } catch {
      // The dream line stays as it was; the status line reports folder problems.
    }
  }, [api, canListDreams]);

  const loadStatus = useCallback(async () => {
    if (!available) return;
    const current = ++generation.current;
    try {
      const next = await api().getMemoryRepoStatus();
      if (current === generation.current) setStatus(next);
      if (current === generation.current && next.enabled && next.ready) void loadDreams();
    } catch (error) {
      if (current !== generation.current) return;
      setMessage({
        tone: "error",
        text: memoryRepoErrorMessage(
          error,
          translate(getLanguage(), "settings.memory.repo.controller.statusReadFailed"),
        ),
      });
    }
  }, [api, available, loadDreams]);

  useEffect(() => {
    void loadStatus();
    return () => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
    };
  }, [loadStatus]);

  const save = async (
    updates: Partial<MemoryFeaturesSettings>,
    done: string,
    section: "folder" | "location" | "sync" | "team" = "folder",
  ): Promise<boolean> => {
    // Each part shows its own result (main's validation error next to the field saved).
    const setFeedback =
      section === "sync"
        ? setSyncMessage
        : section === "team"
          ? setTeamMessage
          : section === "location"
            ? setLocationMessage
            : setMessage;
    setBusy("save");
    setMessage(null);
    setLocationMessage(null);
    setSyncMessage(null);
    setTeamMessage(null);
    try {
      // Merge into the stored settings, not this copy (other settings save the same object).
      const stored = await api()
        .getMemoryFeaturesSettings()
        .catch(() => null);
      await api().saveMemoryFeaturesSettings({ ...(stored ?? features), ...updates });
      onFeaturesSaved(await api().getMemoryFeaturesSettings());
      setFeedback({ tone: "success", text: done });
      await loadStatus();
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(() => void loadStatus(), settleMs);
      return true;
    } catch (error) {
      setFeedback({
        tone: "error",
        text: memoryRepoErrorMessage(
          error,
          translate(getLanguage(), "settings.memory.repo.controller.saveFailed"),
        ),
      });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const syncNow = async () => {
    const run = api().syncMemoryRepoNow;
    if (!run) return;
    setSyncing(true);
    setSyncMessage(null);
    try {
      setSyncMessage(syncNowMessage(await run(), getLanguage()));
    } catch (error) {
      setSyncMessage({
        tone: "error",
        text: memoryRepoErrorMessage(
          error,
          translate(getLanguage(), "settings.memory.repo.controller.syncFailed"),
        ),
      });
    } finally {
      setSyncing(false);
      await loadStatus();
    }
  };

  const openFolder = async () => {
    const open = api().openMemoryRepoFolder;
    if (!open) return;
    setBusy("open");
    setMessage(null);
    try {
      await open();
    } catch (error) {
      setMessage({
        tone: "error",
        text: memoryRepoErrorMessage(
          error,
          translate(getLanguage(), "settings.memory.repo.controller.openFailed"),
        ),
      });
    } finally {
      setBusy(null);
    }
  };

  const importFolder = async () => {
    const run = api().importMemoryRepoFolder;
    if (!run) return;
    setBusy("import");
    setImportMessage(null);
    try {
      setImportMessage(importResultMessage(await run(), getLanguage()));
      await loadStatus();
    } catch (error) {
      setImportMessage({
        tone: "error",
        text: memoryRepoErrorMessage(
          error,
          translate(getLanguage(), "settings.memory.repo.controller.importFailed"),
        ),
      });
    } finally {
      setBusy(null);
    }
  };

  const compact = async () => {
    if (!confirm(compactHistoryConfirm(Boolean(status?.sync), getLanguage()))) return;
    setBusy("compact");
    setLocationMessage(null);
    try {
      const result = await api().compactMemoryRepoHistory();
      setLocationMessage(
        result.compacted
          ? {
              tone: "success",
              text: translate(getLanguage(), "settings.memory.repo.controller.compacted"),
            }
          : {
              tone: "error",
              text:
                result.error ||
                translate(getLanguage(), "settings.memory.repo.controller.compactFailed"),
            },
      );
      await loadStatus();
    } catch (error) {
      setLocationMessage({
        tone: "error",
        text: memoryRepoErrorMessage(
          error,
          translate(getLanguage(), "settings.memory.repo.controller.compactFailed"),
        ),
      });
    } finally {
      setBusy(null);
    }
  };

  const dreamNow = async () => {
    const run = api().dreamMemoryRepoNow;
    if (!run) return;
    setDreaming(true);
    setDreamMessage(null);
    try {
      setDreamMessage(dreamNowMessage(await run(), getLanguage()));
    } catch (error) {
      setDreamMessage({
        tone: "error",
        text: memoryRepoErrorMessage(
          error,
          translate(getLanguage(), "settings.memory.repo.controller.dreamFailed"),
        ),
      });
    } finally {
      setDreaming(false);
      await loadDreams();
    }
  };

  return {
    features,
    status,
    enabled,
    ready: enabled && status?.enabled === true && status.ready,
    busy,
    message,
    locationMessage,
    importMessage,
    syncMessage,
    teamMessage,
    dreamMessage,
    dreams,
    syncing,
    dreaming,
    canOpen,
    canImport,
    canSyncNow,
    canListDreams,
    canDreamNow,
    pathDraft,
    setPathDraft,
    setEnabled: (on) =>
      void save(
        { memoryRepoEnabled: on },
        translate(
          getLanguage(),
          on
            ? "settings.memory.repo.controller.memoryFolderOn"
            : "settings.memory.repo.controller.memoryFolderOff",
        ),
      ),
    setDreamingEnabled: (on) =>
      void save(
        { memoryRepoDreamingEnabled: on },
        translate(
          getLanguage(),
          on
            ? "settings.memory.repo.controller.dreamingOn"
            : "settings.memory.repo.controller.dreamingOff",
        ),
      ),
    savePath: () =>
      void save(
        { memoryRepoPath: pathDraft.trim() },
        translate(getLanguage(), "settings.memory.repo.controller.folderSaved"),
        "location",
      ),
    saveRemoteUrl: (url) =>
      void save(
        { memoryRepoRemoteUrl: url },
        translate(
          getLanguage(),
          url
            ? "settings.memory.repo.controller.repositorySaved"
            : "settings.memory.repo.controller.syncOff",
        ),
        "sync",
      ),
    setConfirmedPrivate: (confirmed) =>
      void save(
        { memoryRepoRemoteConfirmedPrivate: confirmed },
        translate(
          getLanguage(),
          confirmed
            ? "settings.memory.repo.controller.confirmed"
            : "settings.memory.repo.controller.syncOff",
        ),
        "sync",
      ),
    saveTeamRepos: (repos, done) => save({ memoryRepoTeamRepos: repos }, done, "team"),
    syncNow: () => void syncNow(),
    openFolder: () => void openFolder(),
    importFolder: () => void importFolder(),
    compact: () => void compact(),
    dreamNow: () => void dreamNow(),
  };
}

export interface MemoryRepoDreamingViewProps {
  dreamingEnabled: boolean;
  dailyBudget: number;
  report: MemoryRepoDreamsReport | null;
  /** The folder is on and ready. */
  ready: boolean;
  canDreamNow: boolean;
  /** Background upkeep (heartbeat maintenance) runs the scheduled dreams. */
  backgroundUpkeepOn: boolean;
  /** Another action of the folder runs. */
  disabled: boolean;
  dreaming: boolean;
  message: Feedback;
  onToggle: (enabled: boolean) => void;
  onDreamNow: () => void;
}

/** The "Dreaming" row (docs/memory-repo-phase2-design.md §6-§7). */
export function MemoryRepoDreamingView(props: MemoryRepoDreamingViewProps) {
  const { t, language } = useTranslation();
  return (
    <SettingsRow
      testId="memory-repo-dreaming"
      lang={language}
      label={
        <>
          {t("settings.memory.repo.dreaming")}{" "}
          {!props.backgroundUpkeepOn && props.dreamingEnabled && (
            <SettingsBadge tone="warning">{t("settings.memory.repo.paused")}</SettingsBadge>
          )}
        </>
      }
      hint={
        <>
          {dreamScheduleHint(props.dailyBudget, props.report, language)}{" "}
          {dreamUpkeepHint(props.backgroundUpkeepOn, language)}
        </>
      }
      below={
        <>
          {props.ready && props.report && props.report.dreams.length > 0 && (
            <p className="settings-form-hint" role="status">
              {dreamLastLine(props.report, language)} {t("settings.memory.repo.reviewInReviewTab")}
            </p>
          )}
          <SettingsFeedback message={props.message} />
        </>
      }
    >
      {props.ready && props.canDreamNow && (
        <button
          type="button"
          className="settings-button"
          disabled={props.disabled || props.dreaming || !props.dreamingEnabled}
          onClick={props.onDreamNow}
        >
          {props.dreaming
            ? t("settings.memory.repo.dreamingNow")
            : t("settings.memory.repo.dreamNow")}
        </button>
      )}
      <SettingsSwitch
        label={t("settings.memory.repo.dreaming")}
        checked={props.dreamingEnabled}
        onChange={props.onToggle}
        disabled={props.disabled || props.dreaming}
      />
    </SettingsRow>
  );
}

/**
 * The "Memory folder" section: the folder (path, state, Open, switch), Dreaming, Sync and
 * Team memory, each one row; Sync and Team memory open their settings under the row.
 */
export function MemoryRepoCard({
  repo,
  backgroundUpkeepOn,
  workspaceId = null,
}: {
  repo: MemoryRepoController;
  backgroundUpkeepOn: boolean;
  /** The workspace the Memory Hub shows (team repos can be limited to it). */
  workspaceId?: string | null;
}) {
  const { t, language } = useTranslation();
  const [syncOpen, setSyncOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const { features, status } = repo;
  const disabled = repo.busy !== null;
  const badge = memoryRepoBadge(status, language);
  const line = memoryRepoStatusLine(status, language);
  const folder = status?.root || features.memoryRepoPath || "~/CoWork Memory";
  const inbox = repo.ready ? (status?.inboxEntries ?? 0) : 0;
  const remoteUrl = features.memoryRepoRemoteUrl ?? "";
  const confirmed = features.memoryRepoRemoteConfirmedPrivate === true;
  const syncLine = memoryRepoSyncLine(
    {
      remoteUrl,
      confirmed,
      folderReady: repo.ready,
      sync: status?.sync,
    },
    language,
  );
  const syncActive = repo.ready && Boolean(status?.sync);
  const teamRepos = features.memoryRepoTeamRepos ?? [];
  const teamWarning = teamRepos.some(
    (teamRepo) =>
      teamRepoStatusLine(teamRepoStatusFor(teamRepo, status?.team), language).tone === "warning" &&
      Boolean(status?.team),
  );

  return (
    <div data-testid="memory-repo-card" lang={language}>
      <SettingsRow
        testId="memory-repo-folder"
        label={
          <>
            {t("settings.memory.repo.folderLabel")}{" "}
            <SettingsBadge tone={badge.tone}>{badge.label}</SettingsBadge>
          </>
        }
        hint={renderRichTemplate(t("settings.memory.repo.folderHint"), {
          path: <code>{folder}</code>,
        })}
        below={
          <>
            {(line.tone === "warning" || inbox > 0) && (
              <p className="settings-form-hint" role="status">
                {line.tone === "warning" ? `${line.text} ` : ""}
                {inbox > 0
                  ? inbox === 1
                    ? t("settings.memory.repo.inbox.one")
                    : t("settings.memory.repo.inbox.many", { count: inbox })
                  : ""}
              </p>
            )}
            <SettingsFeedback message={repo.message} />
          </>
        }
      >
        {repo.canOpen && (
          <button
            type="button"
            className="settings-button"
            disabled={disabled || !repo.ready}
            onClick={repo.openFolder}
          >
            {repo.busy === "open"
              ? t("settings.memory.repo.opening")
              : t("settings.memory.common.open")}
          </button>
        )}
        <SettingsSwitch
          label={t("settings.memory.repo.folderLabel")}
          checked={repo.enabled}
          onChange={repo.setEnabled}
          disabled={disabled}
        />
      </SettingsRow>

      {repo.enabled && repo.canListDreams && (
        <MemoryRepoDreamingView
          dreamingEnabled={features.memoryRepoDreamingEnabled !== false}
          dailyBudget={features.memoryRepoDreamDailyTokenBudget ?? MEMORY_REPO_DREAM_DEFAULT_BUDGET}
          report={repo.dreams}
          ready={repo.ready && status?.gitAvailable === true}
          canDreamNow={repo.canDreamNow}
          backgroundUpkeepOn={backgroundUpkeepOn}
          disabled={disabled}
          dreaming={repo.dreaming}
          message={repo.dreamMessage}
          onToggle={repo.setDreamingEnabled}
          onDreamNow={repo.dreamNow}
        />
      )}

      {repo.enabled && (
        <SettingsRow
          testId="memory-repo-sync"
          label={
            <>
              {t("settings.memory.repo.sync")}{" "}
              <SettingsBadge tone={syncLine.tone}>
                {syncActive
                  ? syncLine.tone === "warning"
                    ? t("settings.memory.common.check")
                    : t("settings.memory.common.on")
                  : t("settings.memory.common.off")}
              </SettingsBadge>
            </>
          }
          hint={syncLine.text}
          below={
            syncOpen ? (
              <div id="memory-repo-sync-panel" className="memory-settings-panel">
                <MemoryRepoSyncView
                  savedRemoteUrl={remoteUrl}
                  confirmed={confirmed}
                  folderReady={repo.ready}
                  sync={status?.sync}
                  canSyncNow={repo.canSyncNow}
                  disabled={disabled}
                  syncing={repo.syncing}
                  message={repo.syncMessage}
                  onSaveRemoteUrl={repo.saveRemoteUrl}
                  onConfirmChange={repo.setConfirmedPrivate}
                  onSyncNow={repo.syncNow}
                />
              </div>
            ) : (
              <SettingsFeedback message={repo.syncMessage} />
            )
          }
        >
          <DisclosureButton
            expanded={syncOpen}
            onToggle={() => setSyncOpen((open) => !open)}
            label={
              remoteUrl ? t("settings.memory.common.manage") : t("settings.memory.common.setUp")
            }
            controls="memory-repo-sync-panel"
            language={language}
          />
        </SettingsRow>
      )}

      <SettingsRow
        testId="memory-repo-team"
        label={
          <>
            {t("settings.memory.repo.teamMemory")}{" "}
            {teamWarning && (
              <SettingsBadge tone="warning">{t("settings.memory.common.check")}</SettingsBadge>
            )}
          </>
        }
        hint={teamMemorySummary(teamRepos, language)}
        below={
          teamOpen ? (
            <div id="memory-repo-team-panel" className="memory-settings-panel">
              <MemoryRepoTeamView
                repos={teamRepos}
                statuses={status?.team}
                workspaceId={workspaceId}
                disabled={disabled}
                message={repo.teamMessage}
                onSave={repo.saveTeamRepos}
              />
            </div>
          ) : (
            <SettingsFeedback message={repo.teamMessage} />
          )
        }
      >
        <DisclosureButton
          expanded={teamOpen}
          onToggle={() => setTeamOpen((open) => !open)}
          label={
            teamRepos.length === 0
              ? t("settings.memory.common.add")
              : t("settings.memory.common.manage")
          }
          controls="memory-repo-team-panel"
          language={language}
        />
      </SettingsRow>
    </div>
  );
}

/** Advanced → Memory folder: where the folder lives, and compacting its history. */
export function MemoryRepoLocation({ repo }: { repo: MemoryRepoController }) {
  const { t, language } = useTranslation();
  const disabled = repo.busy !== null;
  const savedPath = repo.features.memoryRepoPath ?? "";
  const pathChanged = repo.pathDraft.trim() !== savedPath.trim();
  return (
    <div data-testid="memory-repo-location" lang={language}>
      <SettingsRow
        label={t("settings.memory.repo.locationLabel")}
        htmlFor="memory-repo-path"
        hint={t("settings.memory.repo.locationHint")}
        below={
          <div className="memory-settings-inline-field">
            <input
              id="memory-repo-path"
              className="settings-input"
              value={repo.pathDraft}
              placeholder={repo.status?.root || "~/CoWork Memory"}
              onChange={(event) => repo.setPathDraft(event.target.value)}
              disabled={disabled}
            />
            <button
              type="button"
              className="settings-button"
              disabled={disabled || !pathChanged}
              onClick={repo.savePath}
            >
              {repo.busy === "save"
                ? t("settings.memory.repo.saving")
                : t("settings.memory.common.save")}
            </button>
          </div>
        }
      />
      <SettingsRow
        label={t("settings.memory.repo.compactHistory")}
        hint={t("settings.memory.repo.compactHistoryHint")}
        below={<SettingsFeedback message={repo.locationMessage} />}
      >
        <button
          type="button"
          className="settings-button settings-button-danger"
          disabled={disabled || !repo.ready || repo.status?.gitAvailable !== true}
          onClick={repo.compact}
        >
          {repo.busy === "compact"
            ? t("settings.memory.repo.compacting")
            : t("settings.memory.repo.compactHistory")}
        </button>
      </SettingsRow>
    </div>
  );
}
