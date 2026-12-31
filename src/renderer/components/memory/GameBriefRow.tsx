import type { GameBriefStatus, GameBriefSummary } from "../../../shared/game-brief";
import { SettingsBadge, SettingsRow } from "./SettingsRow";

/**
 * Advanced → Workspace kit → Game brief: the optional `.cowork/GAME.md`. Driven only by
 * `status.gameBrief`, which the main process computes; this row never reads the file.
 * Pure (no hooks), so tests can render it and call its handlers directly.
 */

export const GAME_BRIEF_ROW_HINT =
  "A one-page brief for a game in this folder: its core loop, how to launch it and the two-take check. CoWork OS reads it on game tasks only. Paid generation asks you first whenever you can answer, and a spending figure in the brief never approves a call.";

export const GAME_BRIEF_BROWSER_HINT = "Set it up from the desktop app.";

export const GAME_BRIEF_ROOT_NOTICE =
  "GAME.md at the workspace root is treated as reference reading, not this game's brief.";

/** Title of the spend badge: the rule CoWork applies to paid generation in a game workspace. */
export const GAME_BRIEF_SPEND_TITLE =
  "When someone can answer, every paid image, video, voice or costed connector call asks first, one call per approval. Unattended runs may only make paid calls that have a listed price and fit that service's per-task limit; everything else is refused. A figure in GAME.md is a note you wrote, never an approval.";

const UNREADABLE_TITLES: Record<NonNullable<GameBriefStatus["unreadable"]>, string> = {
  symlink: "GAME.md is a link to another file, so CoWork OS does not read it.",
  too_large: "GAME.md is over 64 KB, so CoWork OS does not read it.",
  error: "CoWork OS could not read GAME.md.",
};

export interface GameBriefRowProps {
  gameBrief?: GameBriefStatus;
  busy: boolean;
  browserHost: boolean;
  onSetUp: () => Promise<void>;
  onOpen: () => void;
}

function SummaryBadges({ summary }: { summary: GameBriefSummary }) {
  if (summary.kind === "guide") {
    return (
      <span title="CoWork OS does not load a long guide as the brief. Keep the guide elsewhere and fill in the template here.">
        <SettingsBadge tone="warning">Looks like a pasted guide</SettingsBadge>
      </span>
    );
  }
  if (summary.kind === "empty") {
    return <SettingsBadge tone="neutral">Not filled in</SettingsBadge>;
  }
  const missing = summary.missingFiveLines;
  return (
    <>
      <span
        title={
          missing.length > 0 ? `Still blank: ${missing.join(", ")}` : "All five core-loop lines set"
        }
      >
        <SettingsBadge tone={summary.fiveLinesFilled >= 5 ? "success" : "warning"}>
          Core loop {summary.fiveLinesFilled}/5
        </SettingsBadge>
      </span>
      <SettingsBadge tone={summary.hasLaunch ? "success" : "warning"}>
        {summary.hasLaunch ? "Launch set" : "No launch path"}
      </SettingsBadge>
    </>
  );
}

export function GameBriefRow({ gameBrief, busy, browserHost, onSetUp, onOpen }: GameBriefRowProps) {
  if (!gameBrief) return null;
  const rootNotice = gameBrief.rootGuidePresent ? (
    <p className="settings-form-hint" data-testid="game-brief-root-notice">
      {GAME_BRIEF_ROOT_NOTICE}
    </p>
  ) : null;

  if (!gameBrief.present) {
    return (
      <SettingsRow
        label="Game brief"
        testId="game-brief-row"
        hint={
          browserHost ? `${GAME_BRIEF_ROW_HINT} ${GAME_BRIEF_BROWSER_HINT}` : GAME_BRIEF_ROW_HINT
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
            Set up GAME.md
          </button>
        )}
      </SettingsRow>
    );
  }

  return (
    <SettingsRow
      label="Game brief"
      testId="game-brief-row"
      hint={
        <>
          <code>{gameBrief.relPath}</code> · read on game tasks only
        </>
      }
      below={
        <div className="workspace-kit-status">
          <div className="memory-hub-stack-wrap">
            {gameBrief.unreadable ? (
              <span title={UNREADABLE_TITLES[gameBrief.unreadable]}>
                <SettingsBadge tone="warning">Not read</SettingsBadge>
              </span>
            ) : gameBrief.summary ? (
              <SummaryBadges summary={gameBrief.summary} />
            ) : null}
            <span title={GAME_BRIEF_SPEND_TITLE}>
              <SettingsBadge tone="neutral">Paid jobs checked</SettingsBadge>
            </span>
          </div>
          {rootNotice}
        </div>
      }
    >
      <button type="button" className="settings-button" onClick={onOpen} disabled={busy}>
        Open GAME.md
      </button>
    </SettingsRow>
  );
}
