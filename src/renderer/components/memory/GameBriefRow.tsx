import type { GameBriefStatus, GameBriefSummary } from "../../../shared/game-brief";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../../i18n/index";
import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { SettingsBadge, SettingsRow } from "./SettingsRow";

/**
 * Advanced → Workspace kit → Game brief: the optional `.cowork/GAME.md`. Driven only by
 * `status.gameBrief`, which the main process computes; this row never reads the file.
 * Pure (no hooks), so tests can render it and call its handlers directly.
 */

export const GAME_BRIEF_ROW_HINT =
  "A one-page brief for a game in this folder: its core loop, how to launch it and the two-take check. CoWork reads it on game tasks only. Paid generation asks you first whenever you can answer, and a spending figure in the brief never approves a call.";

export const GAME_BRIEF_BROWSER_HINT = "Set it up from the desktop app.";

export const GAME_BRIEF_ROOT_NOTICE =
  "GAME.md at the workspace root is treated as reference reading, not this game's brief.";

/** Title of the spend badge: the rule CoWork applies to paid generation in a game workspace. */
export const GAME_BRIEF_SPEND_TITLE =
  "When someone can answer, every paid image, video, voice or costed connector call asks first, one call per approval. Unattended runs may only make paid calls that have a listed price and fit that service's per-task limit; everything else is refused. A figure in GAME.md is a note you wrote, never an approval.";

const UNREADABLE_TITLE_KEYS: Record<
  NonNullable<GameBriefStatus["unreadable"]>,
  CatalogStringKey
> = {
  symlink: "settings.memory.gameBrief.unreadable.symlink",
  too_large: "settings.memory.gameBrief.unreadable.tooLarge",
  error: "settings.memory.gameBrief.unreadable.error",
};

export interface GameBriefRowProps {
  gameBrief?: GameBriefStatus;
  busy: boolean;
  browserHost: boolean;
  onSetUp: () => Promise<void>;
  onOpen: () => void;
  language?: SupportedLanguage;
}

function SummaryBadges({
  summary,
  language,
}: {
  summary: GameBriefSummary;
  language: SupportedLanguage;
}) {
  if (summary.kind === "guide") {
    return (
      <span title={translate(language, "settings.memory.gameBrief.guideTitle")}>
        <SettingsBadge tone="warning">
          {translate(language, "settings.memory.gameBrief.guideBadge")}
        </SettingsBadge>
      </span>
    );
  }
  if (summary.kind === "empty") {
    return (
      <SettingsBadge tone="neutral">
        {translate(language, "settings.memory.gameBrief.emptyBadge")}
      </SettingsBadge>
    );
  }
  const missing = summary.missingFiveLines;
  return (
    <>
      <span
        title={
          missing.length > 0
            ? translate(language, "settings.memory.gameBrief.stillBlank", {
                list: missing.join(", "),
              })
            : translate(language, "settings.memory.gameBrief.allFiveSet")
        }
      >
        <SettingsBadge tone={summary.fiveLinesFilled >= 5 ? "success" : "warning"}>
          {translate(language, "settings.memory.gameBrief.coreLoopBadge", {
            filled: summary.fiveLinesFilled,
          })}
        </SettingsBadge>
      </span>
      <SettingsBadge tone={summary.hasLaunch ? "success" : "warning"}>
        {summary.hasLaunch
          ? translate(language, "settings.memory.gameBrief.launchSet")
          : translate(language, "settings.memory.gameBrief.noLaunchPath")}
      </SettingsBadge>
    </>
  );
}

export function GameBriefRow({
  gameBrief,
  busy,
  browserHost,
  onSetUp,
  onOpen,
  language = getLanguage(),
}: GameBriefRowProps) {
  if (!gameBrief) return null;
  const label = translate(language, "settings.memory.gameBrief.label");
  const rootNotice = gameBrief.rootGuidePresent ? (
    <p className="settings-form-hint" data-testid="game-brief-root-notice">
      {translate(language, "settings.memory.gameBrief.rootNotice")}
    </p>
  ) : null;

  if (!gameBrief.present) {
    return (
      <SettingsRow
        label={label}
        testId="game-brief-row"
        lang={language}
        hint={
          browserHost
            ? `${translate(language, "settings.memory.gameBrief.rowHint")} ${translate(
                language,
                "settings.memory.gameBrief.browserHint",
              )}`
            : translate(language, "settings.memory.gameBrief.rowHint")
        }
        below={rootNotice}
      >
        {!browserHost && (
          <button
            type="button"
            className="settings-button"
            onClick={() => void onSetUp()}
            disabled={busy}
          >
            {translate(language, "settings.memory.gameBrief.setUp")}
          </button>
        )}
      </SettingsRow>
    );
  }

  return (
    <SettingsRow
      label={label}
      testId="game-brief-row"
      lang={language}
      hint={renderRichTemplate(translate(language, "settings.memory.gameBrief.readHint"), {
        path: <code>{gameBrief.relPath}</code>,
      })}
      below={
        <div className="workspace-kit-status">
          <div className="memory-hub-stack-wrap">
            {gameBrief.unreadable ? (
              <span title={translate(language, UNREADABLE_TITLE_KEYS[gameBrief.unreadable])}>
                <SettingsBadge tone="warning">
                  {translate(language, "settings.memory.gameBrief.notRead")}
                </SettingsBadge>
              </span>
            ) : gameBrief.summary ? (
              <SummaryBadges summary={gameBrief.summary} language={language} />
            ) : null}
            <span title={translate(language, "settings.memory.gameBrief.spendTitle")}>
              <SettingsBadge tone="neutral">
                {translate(language, "settings.memory.gameBrief.paidJobsChecked")}
              </SettingsBadge>
            </span>
          </div>
          {rootNotice}
        </div>
      }
    >
      <button type="button" className="settings-button" onClick={onOpen} disabled={busy}>
        {translate(language, "settings.memory.gameBrief.open")}
      </button>
    </SettingsRow>
  );
}
