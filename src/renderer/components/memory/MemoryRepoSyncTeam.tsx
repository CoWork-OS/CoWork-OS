import { useState } from "react";
import {
  MEMORY_REPO_TEAM_REPOS_MAX,
  type MemoryRepoSyncNowResult,
  type MemoryRepoSyncStatus,
  type TeamMemoryRepoStatus,
} from "../../../shared/memory-repo-types";
import type { MemoryRepoTeamRepoSetting } from "../../../shared/types";
import { translate } from "../../i18n/catalog";
import type { SupportedLanguage } from "../../i18n/index";
import { useTranslation } from "../../i18n/useTranslation";
import { formatMemoryRelative } from "./memory-settings-model";
import { SettingsBadge, SettingsFeedback } from "./SettingsRow";

/**
 * The memory folder card's "Sync" and "Team memory" sections
 * (docs/memory-repo-phase4-design.md §1-§3). Settings are only ever sent as
 * `memoryRepoRemoteUrl`, `memoryRepoRemoteConfirmedPrivate` and `memoryRepoTeamRepos`;
 * main validates them on save.
 */

export type SectionMessage = { tone: "success" | "error"; text: string } | null;

/** One line describing sync with the private remote. */
export function memoryRepoSyncLine(
  input: {
    remoteUrl: string;
    confirmed: boolean;
    folderReady: boolean;
    sync: MemoryRepoSyncStatus | null | undefined;
  },
  language: SupportedLanguage = "en",
): { tone: "success" | "warning" | "neutral"; text: string } {
  if (!input.remoteUrl.trim()) {
    return { tone: "neutral", text: translate(language, "settings.memory.sync.offNoUrl") };
  }
  if (!input.confirmed) {
    return { tone: "neutral", text: translate(language, "settings.memory.sync.offUnconfirmed") };
  }
  const sync = input.sync;
  if (!input.folderReady || !sync) {
    return { tone: "neutral", text: translate(language, "settings.memory.sync.waitingFolder") };
  }
  if (sync.conflict) {
    return {
      tone: "warning",
      text: translate(language, "settings.memory.sync.pausedConflict", {
        conflict: sync.conflict,
      }),
    };
  }
  const parts = [
    translate(language, "settings.memory.sync.withRemote", {
      remote: sync.remoteUrl ?? "your repository",
    }),
    translate(language, "settings.memory.sync.lastPull", {
      when: formatMemoryRelative(sync.lastPullAt, language),
    }),
    translate(language, "settings.memory.sync.lastPush", {
      when: formatMemoryRelative(sync.lastPushAt, language),
    }),
  ];
  if (sync.ahead > 0)
    parts.push(translate(language, "settings.memory.sync.toPush", { count: sync.ahead }));
  if (sync.behind > 0)
    parts.push(translate(language, "settings.memory.sync.toPull", { count: sync.behind }));
  if (sync.lastError)
    parts.push(translate(language, "settings.memory.sync.lastError", { error: sync.lastError }));
  return { tone: sync.lastError ? "warning" : "success", text: `${parts.join("; ")}.` };
}

/** The feedback after "Sync now". */
export function syncNowMessage(
  result: MemoryRepoSyncNowResult,
  language: SupportedLanguage = "en",
): NonNullable<SectionMessage> {
  if ("error" in result) return { tone: "error", text: result.error };
  if (result.conflict)
    return {
      tone: "error",
      text: translate(language, "settings.memory.sync.paused", { conflict: result.conflict }),
    };
  if (result.lastError)
    return {
      tone: "error",
      text: translate(language, "settings.memory.sync.failedWithError", {
        error: result.lastError,
      }),
    };
  return { tone: "success", text: translate(language, "settings.memory.sync.synced") };
}

export interface MemoryRepoSyncViewProps {
  savedRemoteUrl: string;
  confirmed: boolean;
  /** The memory folder is on and ready. */
  folderReady: boolean;
  sync: MemoryRepoSyncStatus | null | undefined;
  canSyncNow: boolean;
  disabled: boolean;
  syncing: boolean;
  message: SectionMessage;
  onSaveRemoteUrl: (url: string) => void;
  onConfirmChange: (confirmed: boolean) => void;
  onSyncNow: () => void;
}

/** "Sync": the memory folder on several machines through a private remote the user owns. */
export function MemoryRepoSyncView(props: MemoryRepoSyncViewProps) {
  const { t, language } = useTranslation();
  const [draft, setDraft] = useState(props.savedRemoteUrl);
  const [lastSaved, setLastSaved] = useState(props.savedRemoteUrl);
  if (lastSaved !== props.savedRemoteUrl) {
    // The stored setting changed (saved here or elsewhere): show it.
    setLastSaved(props.savedRemoteUrl);
    setDraft(props.savedRemoteUrl);
  }
  const active = props.folderReady && Boolean(props.sync);
  return (
    <div className="memory-repo-sync-view" lang={language}>
      <p className="settings-form-hint">{t("settings.memory.sync.intro")}</p>
      <div className="settings-field">
        <label htmlFor="memory-repo-remote-url">{t("settings.memory.sync.repositoryUrl")}</label>
        <div className="memory-hub-stack-gap">
          <input
            id="memory-repo-remote-url"
            className="settings-input"
            value={draft}
            placeholder="git@github.com:you/memory.git"
            onChange={(e) => setDraft(e.target.value)}
            disabled={props.disabled}
          />
          <button
            type="button"
            className="settings-button"
            disabled={props.disabled || draft.trim() === props.savedRemoteUrl.trim()}
            onClick={() => props.onSaveRemoteUrl(draft.trim())}
          >
            {t("settings.memory.common.save")}
          </button>
        </div>
        <p className="settings-form-hint">{t("settings.memory.sync.urlHint")}</p>
      </div>
      <label className="memory-knowledge-checkbox">
        <input
          type="checkbox"
          checked={props.confirmed}
          onChange={(e) => props.onConfirmChange(e.target.checked)}
          disabled={props.disabled}
        />
        {t("settings.memory.sync.privateCheckbox")}
      </label>
      {!props.confirmed && (
        <p className="settings-form-hint">{t("settings.memory.sync.offUntilChecked")}</p>
      )}
      {props.canSyncNow && (
        <div className="memory-hub-row-wrap-center">
          <button
            type="button"
            className="settings-button"
            disabled={props.disabled || props.syncing || !active}
            onClick={props.onSyncNow}
          >
            {props.syncing ? t("settings.memory.sync.syncing") : t("settings.memory.sync.syncNow")}
          </button>
        </div>
      )}
      <SettingsFeedback message={props.message} />
    </div>
  );
}

/** "All" or the number of workspaces a team repo applies to. */
export function teamRepoWorkspacesLabel(
  workspaceIds: readonly string[] | undefined,
  language: SupportedLanguage = "en",
): string {
  const count = workspaceIds?.length ?? 0;
  if (count === 0) return translate(language, "settings.memory.team.allWorkspaces");
  if (count === 1) return translate(language, "settings.memory.team.oneWorkspace");
  return translate(language, "settings.memory.team.manyWorkspaces", { count });
}

/** The status of one configured team repo, by its setting. */
export function teamRepoStatusLine(
  status: TeamMemoryRepoStatus | undefined,
  language: SupportedLanguage = "en",
): {
  tone: "success" | "warning" | "neutral";
  text: string;
} {
  if (!status)
    return { tone: "neutral", text: translate(language, "settings.memory.team.notLoaded") };
  if (!status.ready) {
    return {
      tone: "warning",
      text: translate(language, "settings.memory.team.notRead", {
        problem: status.problem ?? translate(language, "settings.memory.team.notMemoryRepo"),
      }),
    };
  }
  if (status.lastPullError) {
    return {
      tone: "warning",
      text: translate(language, "settings.memory.team.updateFailed", {
        error: status.lastPullError,
      }),
    };
  }
  return {
    tone: "success",
    text: status.lastPullAt
      ? translate(language, "settings.memory.team.updated", {
          when: formatMemoryRelative(status.lastPullAt, language),
        })
      : translate(language, "settings.memory.team.ready"),
  };
}

const TEAM_REPO_NAME = /^[\p{L}\p{N} ._-]+$/u;

/** Why a new team repo cannot be added (checked again in main), or null. */
export function teamRepoDraftProblem(
  draft: { name: string; path: string },
  existing: readonly MemoryRepoTeamRepoSetting[],
  language: SupportedLanguage = "en",
): string | null {
  const name = draft.name.trim();
  if (existing.length >= MEMORY_REPO_TEAM_REPOS_MAX) {
    return translate(language, "settings.memory.team.draft.maxRepos", {
      max: MEMORY_REPO_TEAM_REPOS_MAX,
    });
  }
  if (!name) return translate(language, "settings.memory.team.draft.nameRequired");
  if (name.length > 60) return translate(language, "settings.memory.team.draft.nameTooLong");
  if (!TEAM_REPO_NAME.test(name)) {
    return translate(language, "settings.memory.team.draft.nameChars");
  }
  if (existing.some((repo) => repo.name.toLowerCase() === name.toLowerCase())) {
    return translate(language, "settings.memory.team.draft.duplicate");
  }
  if (!draft.path.trim()) return translate(language, "settings.memory.team.draft.pathRequired");
  return null;
}

/** The status reported for a configured team repo (matched by name). */
export function teamRepoStatusFor(
  repo: MemoryRepoTeamRepoSetting,
  statuses: readonly TeamMemoryRepoStatus[] | undefined,
): TeamMemoryRepoStatus | undefined {
  return statuses?.find((status) => status.name.toLowerCase() === repo.name.toLowerCase());
}

export interface MemoryRepoTeamViewProps {
  repos: readonly MemoryRepoTeamRepoSetting[];
  statuses: readonly TeamMemoryRepoStatus[] | undefined;
  /** The workspace the Memory Hub shows, for "only for this workspace". */
  workspaceId?: string | null;
  disabled: boolean;
  message: SectionMessage;
  onSave: (repos: MemoryRepoTeamRepoSetting[], done: string) => Promise<boolean>;
}

/** "Team memory": read-only memory repos shared by a team, read next to the personal folder. */
export function MemoryRepoTeamView(props: MemoryRepoTeamViewProps) {
  const { t, language } = useTranslation();
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [onlyHere, setOnlyHere] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const full = props.repos.length >= MEMORY_REPO_TEAM_REPOS_MAX;

  const add = async () => {
    const draftProblem = teamRepoDraftProblem({ name, path: folder }, props.repos, language);
    setProblem(draftProblem);
    if (draftProblem) return;
    const repo: MemoryRepoTeamRepoSetting = {
      name: name.trim(),
      path: folder.trim(),
      ...(onlyHere && props.workspaceId ? { workspaceIds: [props.workspaceId] } : {}),
    };
    const saved = await props.onSave(
      [...props.repos, repo],
      t("settings.memory.team.added", { name: repo.name }),
    );
    if (saved) {
      setName("");
      setFolder("");
      setOnlyHere(false);
    }
  };

  return (
    <div className="memory-repo-team-view" lang={language}>
      <p className="settings-form-hint">{t("settings.memory.team.intro")}</p>
      {props.repos.length === 0 ? (
        <p className="settings-form-hint">{t("settings.memory.team.empty")}</p>
      ) : (
        <div className="memory-hub-column">
          {props.repos.map((repo) => {
            const status = teamRepoStatusLine(teamRepoStatusFor(repo, props.statuses), language);
            return (
              <div key={repo.name} className="memory-hub-row-center memory-hub-top-gap-sm">
                <div className="memory-hub-grow">
                  <div className="memory-hub-text-primary">{repo.name}</div>
                  <div className="memory-hub-text-secondary">
                    {repo.path} · {teamRepoWorkspacesLabel(repo.workspaceIds, language)}
                  </div>
                  <div className="settings-form-hint" role="status">
                    <SettingsBadge tone={status.tone}>
                      {status.tone === "success"
                        ? t("settings.memory.common.ready")
                        : status.tone === "warning"
                          ? t("settings.memory.common.check")
                          : "..."}
                    </SettingsBadge>{" "}
                    {status.text}
                  </div>
                </div>
                <button
                  type="button"
                  className="settings-button"
                  aria-label={t("settings.memory.team.removeAria", { name: repo.name })}
                  disabled={props.disabled}
                  onClick={() =>
                    void props.onSave(
                      props.repos.filter((other) => other.name !== repo.name),
                      t("settings.memory.team.removed", { name: repo.name }),
                    )
                  }
                >
                  {t("settings.memory.common.remove")}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {full ? (
        <p className="settings-form-hint">
          {t("settings.memory.team.fullHint", { max: MEMORY_REPO_TEAM_REPOS_MAX })}
        </p>
      ) : (
        <div className="settings-field memory-hub-top-gap">
          <label htmlFor="memory-repo-team-name">{t("settings.memory.team.addLabel")}</label>
          <div className="memory-hub-stack-gap">
            <input
              id="memory-repo-team-name"
              className="settings-input"
              value={name}
              placeholder={t("settings.memory.team.namePlaceholder")}
              aria-label={t("settings.memory.team.nameAria")}
              onChange={(e) => setName(e.target.value)}
              disabled={props.disabled}
            />
            <input
              className="settings-input"
              value={folder}
              placeholder="/Users/you/Team Memory"
              aria-label={t("settings.memory.team.folderAria")}
              onChange={(e) => setFolder(e.target.value)}
              disabled={props.disabled}
            />
            <button
              type="button"
              className="settings-button"
              disabled={props.disabled || !name.trim() || !folder.trim()}
              onClick={() => void add()}
            >
              {t("settings.memory.common.add")}
            </button>
          </div>
          {props.workspaceId && (
            <label className="memory-knowledge-checkbox">
              <input
                type="checkbox"
                checked={onlyHere}
                onChange={(e) => setOnlyHere(e.target.checked)}
                disabled={props.disabled}
              />
              {t("settings.memory.team.onlyHere")}
            </label>
          )}
          <p className="settings-form-hint">{t("settings.memory.team.folderHint")}</p>
          {problem && (
            <div role="alert" className="settings-feedback error">
              {problem}
            </div>
          )}
        </div>
      )}
      <SettingsFeedback message={props.message} />
    </div>
  );
}
