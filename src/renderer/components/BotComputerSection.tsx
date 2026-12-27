import { useState } from "react";
import { Circle, Hand, Monitor } from "lucide-react";
import type { BotWorksOn } from "../../shared/bot-computer";
import { type CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { useComputerView } from "../hooks/useComputerView";
import { formatFileSize, useBotDesktopFiles } from "../hooks/useBotDesktopFiles";
import { formatTaughtTaskLength, useTaughtTasks } from "../hooks/useTaughtTasks";
import { hasHostMethod, isBrowserHost } from "../host/browser-capabilities";
import { TAUGHT_TASK_NAME_MAX_LENGTH } from "../../shared/bot-computer";

const WORKS_ON_LABEL_KEYS: Record<BotWorksOn, CatalogStringKey> = {
  auto: "bots.options.worksOn.auto.label",
  this_computer: "bots.options.worksOn.this_computer.label",
  own_desktop: "bots.options.worksOn.own_desktop.label",
  browser: "bots.options.worksOn.browser.label",
  off: "bots.options.worksOn.off.label",
};

export interface BotComputerSectionProps {
  taskId: string;
  botName: string;
  worksOn: BotWorksOn;
  /** The SSH host its own desktop runs on, if not this computer. */
  desktopHost?: string;
  /** The shared desktop it uses with other bots, if any. */
  desktopGroup?: string;
}

/** Where the bot works, a live view of what it is doing there, and take-over. */
export function BotComputerSection({
  taskId,
  botName,
  worksOn,
  desktopHost,
  desktopGroup,
}: BotComputerSectionProps) {
  const { t, language } = useTranslation();
  const off = worksOn === "off";
  const ownDesktop = worksOn === "own_desktop";
  const { state, busy, error, takeOver, handBack, openDesktop, stopDesktop } = useComputerView(
    taskId,
    !off,
  );
  const worksOnLabel = t(WORKS_ON_LABEL_KEYS[worksOn]);
  const statusLabel = !state
    ? t("bots.computer.status.notUsing")
    : state.status === "held"
      ? t("bots.computer.status.youHaveControl")
      : state.status === "waiting"
        ? t("bots.computer.status.waitingForComputer")
        : state.status === "working"
          ? state.surface === "browser"
            ? t("bots.computer.status.usingBrowser")
            : state.surface === "own_desktop"
              ? t("bots.computer.status.usingOwnDesktop")
              : t("bots.computer.status.usingThisComputer")
          : t("bots.computer.status.notUsing");
  const environment = state?.environment;
  const held = state?.status === "held";
  const request = !held ? state?.takeoverRequest : undefined;
  const frame = state?.frame;
  // Its work folder: refreshed with each new still, since that is when it may have changed.
  const { files, reveal } = useBotDesktopFiles(
    taskId,
    ownDesktop && !environment,
    frame?.capturedAt,
  );
  // Teach a task: you record doing it once on its desktop; the bot can replay it later.
  const teaching = useTaughtTasks(taskId, ownDesktop && !environment);
  const [taskName, setTaskName] = useState("");
  // It may still be running after the bot's turn ends (it stops after an hour without use).
  const desktopRunning = state?.surface === "own_desktop";

  // On its own desktop, taking over opens the desktop for you to use; handing back makes the
  // open view read-only again.
  const takeOverNow = async () => {
    await takeOver();
    if (ownDesktop) await openDesktop();
  };
  const handBackNow = async () => {
    await handBack();
    // In a browser the open view is a dialog that follows control by itself.
    if (ownDesktop && !isBrowserHost()) await openDesktop();
  };

  return (
    <section
      className="bot-details-section bot-computer"
      aria-label={t("bots.computer.aria")}
      lang={language}
    >
      <h3 className="bot-details-section-heading">
        <Monitor size={13} />
        <span>{t("bots.computer.heading")}</span>
      </h3>
      <div className="bot-computer-summary">
        <span>
          {t("bots.computer.worksOn", { label: worksOnLabel })}
          {worksOn === "own_desktop" && desktopGroup
            ? t("bots.computer.sharedSuffix", { group: desktopGroup })
            : ""}
          {worksOn === "own_desktop" && desktopHost
            ? t("bots.computer.hostSuffix", { host: desktopHost })
            : ""}
        </span>
        {!off ? (
          <span className={`bot-details-status${held || request ? " busy" : ""}`}>
            {statusLabel}
          </span>
        ) : null}
      </div>

      {environment ? (
        <p className="bot-computer-note" role="status">
          {environment.backend === "cua"
            ? t("bots.computer.environment.cua")
            : t("bots.computer.environment.dedicated")}{" "}
          ·{" "}
          {environment.lifetime === "task"
            ? t("bots.computer.lifetime.fresh")
            : t("bots.computer.lifetime.kept")}{" "}
          · {environment.state}
          {environment.error ? ` — ${environment.error}` : ""}
        </p>
      ) : null}
      {request ? (
        <div className="bot-computer-request" role="status">
          <strong>{t("bots.computer.needsYou", { name: botName })}</strong>
          <span>{request.reason}</span>
        </div>
      ) : null}

      {held ? (
        <p className="bot-computer-note">{t("bots.computer.heldNote", { name: botName })}</p>
      ) : null}

      {frame && !held ? (
        <figure className="bot-computer-frame">
          <img src={frame.dataUrl} alt={frame.label || t("bots.computer.frameAlt")} />
          {frame.label ? <figcaption title={frame.label}>{frame.label}</figcaption> : null}
        </figure>
      ) : null}

      {!off ? (
        <div className="bot-computer-actions">
          {held ? (
            <button
              type="button"
              className="bot-computer-button"
              onClick={() => void handBackNow()}
              disabled={busy || teaching.recording}
              title={teaching.recording ? t("bots.computer.saveRecordingFirst") : undefined}
            >
              {t("bots.computer.handBack")}
            </button>
          ) : (
            <button
              type="button"
              className={`bot-computer-button${request ? " primary" : ""}`}
              onClick={() => void takeOverNow()}
              disabled={busy}
            >
              <Hand size={13} />
              {t("bots.computer.takeOver")}
            </button>
          )}
          {ownDesktop ? (
            <button
              type="button"
              className="bot-computer-button"
              onClick={() => void openDesktop()}
              disabled={busy}
            >
              {t("bots.computer.openDesktop")}
            </button>
          ) : null}
          {ownDesktop && !environment && held && !teaching.recording ? (
            <button
              type="button"
              className="bot-computer-button"
              onClick={() => void teaching.startRecording()}
              disabled={busy || teaching.busy}
            >
              <Circle size={11} />
              {t("bots.computer.recordTask")}
            </button>
          ) : null}
          {ownDesktop && !environment && desktopRunning && !held ? (
            <button
              type="button"
              className="bot-computer-button"
              onClick={() => void stopDesktop()}
              disabled={busy}
            >
              {t("bots.computer.stopDesktop")}
            </button>
          ) : null}
        </div>
      ) : null}
      {teaching.recording ? (
        <form
          className="bot-computer-recording"
          onSubmit={(event) => {
            event.preventDefault();
            if (taskName.trim()) {
              void teaching.finishRecording(taskName.trim()).then(() => setTaskName(""));
            }
          }}
        >
          <strong>{t("bots.computer.recording")}</strong>
          <span>{t("bots.computer.recordingHint", { name: botName })}</span>
          <input
            type="text"
            value={taskName}
            maxLength={TAUGHT_TASK_NAME_MAX_LENGTH}
            placeholder={t("bots.computer.taskNamePlaceholder")}
            aria-label={t("bots.computer.taskNameAria")}
            onChange={(event) => setTaskName(event.target.value)}
          />
          <div className="bot-computer-actions">
            <button
              type="submit"
              className="bot-computer-button primary"
              disabled={teaching.busy || !taskName.trim()}
            >
              {t("bots.computer.stopAndSave")}
            </button>
            <button
              type="button"
              className="bot-computer-button"
              disabled={teaching.busy}
              onClick={() => void teaching.finishRecording(null).then(() => setTaskName(""))}
            >
              {t("bots.computer.discard")}
            </button>
          </div>
        </form>
      ) : null}
      {ownDesktop && teaching.tasks.length > 0 ? (
        <div className="bot-computer-files">
          <span className="bot-computer-files-heading">{t("bots.computer.taughtTasks")}</span>
          <ul>
            {teaching.tasks.map((task) => (
              <li key={task.id}>
                <span className="bot-computer-file-name" title={task.name}>
                  {task.name}
                </span>
                <span className="bot-computer-file-size">
                  {formatTaughtTaskLength(task.durationMs)}
                </span>
                <button
                  type="button"
                  className="bot-details-link"
                  disabled={teaching.busy}
                  onClick={() => void teaching.deleteTask(task.id)}
                >
                  {t("bots.common.delete")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {ownDesktop && files.length > 0 ? (
        <div className="bot-computer-files">
          <span className="bot-computer-files-heading">{t("bots.computer.filesOnDesktop")}</span>
          <ul>
            {files.slice(0, 6).map((file) => (
              <li key={file.path}>
                <span className="bot-computer-file-name" title={`~/work/${file.path}`}>
                  {file.path}
                </span>
                <span className="bot-computer-file-size">
                  {formatFileSize(file.size, language)}
                </span>
                {!desktopHost && hasHostMethod("revealBotDesktopFile") ? (
                  <button
                    type="button"
                    className="bot-details-link"
                    onClick={() => reveal(file.path)}
                  >
                    {t("bots.computer.show")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {error || teaching.error ? (
        <p className="bot-computer-error">{error ?? teaching.error}</p>
      ) : null}
    </section>
  );
}
