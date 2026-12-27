export {
  isTurnThisIntoRoutinePrompt,
  taskCanBecomeRoutineFromFollowUp,
} from "./task-routine-intent";
import {
  Check as CheckIcon,
  ChevronDown,
  Clock,
  Folder,
  GitFork,
  MessageCircle,
  Pin,
  X,
} from "lucide-react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Task, Workspace } from "../../../shared/types";
import {
  TASK_AUTOMATION_TEMPLATES,
  buildTaskAutomationSchedule,
  buildTaskRoutineCreate,
  type TaskAutomationRunMode,
  type TaskAutomationTemplate,
  type TaskRoutineTriggerPreset,
} from "../task-automation-utils";
import { translate, type CatalogStringKey, type Translator } from "../../i18n/catalog";
import { getLanguage } from "../../i18n";
import { useTranslation } from "../../i18n/useTranslation";
import {
  currentSchedulePreview,
  RoutineSchedulePreview,
  useRoutineSchedulePreview,
} from "./RoutineSchedulePreview";

const TRIGGER_LABEL_KEY: Record<TaskRoutineTriggerPreset, CatalogStringKey> = {
  manual: "automation.modal.trigger.manual",
  every30m: "automation.modal.trigger.every30m",
  hourly: "automation.modal.trigger.hourly",
  daily: "automation.modal.trigger.daily",
  weekdays: "automation.modal.trigger.weekdays",
  weekly: "automation.modal.trigger.weekly",
  custom: "automation.modal.trigger.custom",
};

const RUN_MODE_LABEL_KEY: Record<TaskAutomationRunMode, CatalogStringKey> = {
  chat: "automation.modal.runMode.chat",
  local: "automation.modal.runMode.local",
  worktree: "automation.modal.runMode.worktree",
};

function triggerLabel(preset: TaskRoutineTriggerPreset, t: Translator): string {
  return t(TRIGGER_LABEL_KEY[preset]);
}

function runModeLabel(mode: TaskAutomationRunMode, t: Translator): string {
  return t(RUN_MODE_LABEL_KEY[mode]);
}

interface TaskAutomationModalProps {
  task: Task;
  workspace: Workspace | null;
  defaultName: string;
  defaultPrompt: string;
  deeplink: string;
  onClose: () => void;
  onCreated?: (routine: Any) => void | Promise<void>;
}

export function TaskAutomationModal({
  task,
  workspace,
  defaultName,
  defaultPrompt,
  deeplink,
  onClose,
  onCreated,
}: TaskAutomationModalProps) {
  const { t, language } = useTranslation();
  const [name, setName] = useState(defaultName);
  const [prompt, setPrompt] = useState(defaultPrompt);
  const [runMode, setRunMode] = useState<TaskAutomationRunMode>("chat");
  const [triggerPreset, setTriggerPreset] = useState<TaskRoutineTriggerPreset>("manual");
  const [customCron, setCustomCron] = useState("*/30 * * * *");
  const [openMenu, setOpenMenu] = useState<"run" | "schedule" | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasWorktree = Boolean(task.worktreePath);
  const selectedSchedule = useMemo(
    () =>
      triggerPreset === "manual" ? null : buildTaskAutomationSchedule(triggerPreset, customCron),
    [triggerPreset, customCron],
  );
  const { checked, retry } = useRoutineSchedulePreview(
    selectedSchedule,
    triggerPreset === "custom",
  );
  const preview = currentSchedulePreview(checked, selectedSchedule);
  const workspaceId = task.workspaceId || workspace?.id || "";
  const canSave =
    name.trim().length > 0 &&
    prompt.trim().length > 0 &&
    workspaceId.trim().length > 0 &&
    (triggerPreset === "manual" || preview?.status === "scheduled") &&
    !saving;

  useEffect(() => {
    setName(defaultName);
    setPrompt(defaultPrompt);
    setError(null);
    setTriggerPreset("manual");
    setCustomCron("*/30 * * * *");
    setRunMode("chat");
    setShowTemplates(false);
    setOpenMenu(null);
  }, [defaultName, defaultPrompt, task.id]);

  const handleBackdropClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (event.target === event.currentTarget && !saving) {
        onClose();
      }
    },
    [onClose, saving],
  );

  // Escape steps back one level: an open menu, then the template list, then the dialog. The
  // dialog is modal, so without this its backdrop kept the whole app blocked.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (openMenu) setOpenMenu(null);
      else if (showTemplates) setShowTemplates(false);
      else if (!saving) onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose, openMenu, saving, showTemplates]);

  const handleTemplateSelect = useCallback((template: TaskAutomationTemplate) => {
    setName(template.name);
    setPrompt(template.prompt);
    setTriggerPreset(template.schedulePreset);
    setShowTemplates(false);
    setError(null);
  }, []);

  const handleSave = useCallback(async () => {
    if (!canSave) return;
    // The occurrence can pass while the window is asleep or just before the click.
    const confirmed = currentSchedulePreview(checked, selectedSchedule);
    if (triggerPreset !== "manual" && confirmed?.status !== "scheduled") {
      retry();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const routine = await window.electronAPI.createRoutine(
        buildTaskRoutineCreate({
          task,
          workspace,
          name,
          prompt,
          runMode,
          triggerPreset,
          schedule: confirmed?.schedule ?? null,
          expectedNextRunAtMs: confirmed?.nextRunAtMs ?? undefined,
          deeplink,
        }),
      );
      if (!routine?.id) {
        setError(translate(getLanguage(), "automation.modal.createFailed"));
        return;
      }
      await onCreated?.(routine);
      onClose();
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : translate(getLanguage(), "automation.modal.createFailed"),
      );
      if (triggerPreset !== "manual") retry();
    } finally {
      setSaving(false);
    }
  }, [
    canSave,
    checked,
    deeplink,
    name,
    onClose,
    onCreated,
    prompt,
    runMode,
    retry,
    selectedSchedule,
    t,
    task,
    triggerPreset,
    workspace,
  ]);

  const scheduleOptions: TaskRoutineTriggerPreset[] = [
    "manual",
    "every30m",
    "hourly",
    "daily",
    "weekdays",
    "weekly",
    "custom",
  ];

  return (
    <div
      className="task-automation-modal-backdrop"
      role="presentation"
      onMouseDown={handleBackdropClick}
    >
      <section
        className="task-automation-modal"
        lang={language}
        role="dialog"
        aria-modal="true"
        aria-label={
          showTemplates
            ? t("automation.modal.routineTemplates")
            : t("automation.modal.createRoutine")
        }
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="task-automation-modal-header">
          <h2>
            {showTemplates
              ? t("automation.modal.routineTemplates")
              : t("automation.modal.createRoutine")}
          </h2>
          <div className="task-automation-modal-header-actions">
            {!showTemplates && (
              <button
                type="button"
                className="task-automation-header-btn muted"
                onClick={() => {
                  setName(defaultName);
                  setPrompt("");
                  setError(null);
                }}
                disabled={saving}
              >
                {t("automation.modal.clear")}
              </button>
            )}
            <button
              type="button"
              className="task-automation-header-btn"
              onClick={() => {
                setShowTemplates((value) => !value);
                setOpenMenu(null);
              }}
              disabled={saving}
            >
              {showTemplates ? t("automation.modal.createNew") : t("automation.modal.useTemplate")}
            </button>
            <button
              type="button"
              className="task-automation-close-btn"
              aria-label={t("automation.modal.closeAriaLabel")}
              onClick={onClose}
              disabled={saving}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>
        {showTemplates ? (
          <div className="task-automation-template-grid">
            {TASK_AUTOMATION_TEMPLATES.map((template) => {
              const Icon = template.icon;
              return (
                <button
                  key={template.id}
                  type="button"
                  className="task-automation-template-card"
                  onClick={() => handleTemplateSelect(template)}
                >
                  <Icon size={22} aria-hidden="true" />
                  <span>{template.summary ?? template.prompt}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <>
            <div className="task-automation-modal-body">
              {Boolean(task.agentConfig?.connectorsOff?.length) && (
                <p className="task-automation-bot-note">
                  Connectors turned off in this task will stay off for this routine.
                </p>
              )}
              {task.agentConfig?.botConversation && (
                <p className="task-automation-bot-note">{t("automation.modal.botNote")}</p>
              )}
              <textarea
                className="task-automation-prompt-input"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder={t("automation.modal.promptPlaceholder")}
                disabled={saving}
              />
              {triggerPreset === "custom" && (
                <label className="task-automation-custom-schedule">
                  <span>{t("automation.modal.cronExpression")}</span>
                  <input
                    value={customCron}
                    aria-invalid={preview?.status === "invalid" || !selectedSchedule}
                    onChange={(event) => setCustomCron(event.target.value)}
                    placeholder="*/30 * * * *"
                    disabled={saving}
                  />
                </label>
              )}
              <RoutineSchedulePreview
                manual={triggerPreset === "manual"}
                schedule={selectedSchedule}
                preview={preview}
                onRetry={retry}
              />
              {error && <div className="task-automation-error">{error}</div>}
            </div>

            <footer className="task-automation-modal-footer">
              <div className="task-automation-footer-controls">
                <div className="task-automation-select-wrap">
                  <button
                    type="button"
                    className="task-automation-pill-control"
                    aria-haspopup="menu"
                    aria-expanded={openMenu === "run"}
                    onClick={() => setOpenMenu((value) => (value === "run" ? null : "run"))}
                    disabled={saving}
                  >
                    {runMode === "chat" && <MessageCircle size={16} aria-hidden="true" />}
                    {runMode === "local" && <Folder size={16} aria-hidden="true" />}
                    {runMode === "worktree" && <GitFork size={16} aria-hidden="true" />}
                    <span>{runModeLabel(runMode, t)}</span>
                    <ChevronDown size={15} aria-hidden="true" />
                  </button>
                  {openMenu === "run" && (
                    <div className="task-automation-popover" role="menu">
                      <div className="task-automation-popover-title">
                        {t("automation.modal.runIn")}
                      </div>
                      <button
                        type="button"
                        className={`task-automation-popover-item ${runMode === "chat" ? "selected" : ""}`}
                        onClick={() => {
                          setRunMode("chat");
                          setOpenMenu(null);
                        }}
                      >
                        <MessageCircle size={16} aria-hidden="true" />
                        <span>{t("automation.modal.runMode.chat")}</span>
                        {runMode === "chat" && <CheckIcon size={16} aria-hidden="true" />}
                      </button>
                      <button
                        type="button"
                        className={`task-automation-popover-item ${runMode === "local" ? "selected" : ""}`}
                        onClick={() => {
                          setRunMode("local");
                          setOpenMenu(null);
                        }}
                      >
                        <Folder size={16} aria-hidden="true" />
                        <span>{t("automation.modal.runMode.local")}</span>
                        {runMode === "local" && <CheckIcon size={16} aria-hidden="true" />}
                      </button>
                      {hasWorktree && (
                        <button
                          type="button"
                          className="task-automation-popover-item disabled"
                          disabled
                          title={t("automation.modal.worktreeUnsupportedHint")}
                        >
                          <GitFork size={16} aria-hidden="true" />
                          <span>{t("automation.modal.runMode.worktree")}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <label className="task-automation-name-pill">
                  <Pin size={16} aria-hidden="true" />
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder={t("automation.modal.automationName")}
                    disabled={saving}
                    aria-label={t("automation.modal.automationName")}
                  />
                </label>

                <div className="task-automation-select-wrap">
                  <button
                    type="button"
                    className="task-automation-pill-control"
                    aria-haspopup="menu"
                    aria-expanded={openMenu === "schedule"}
                    onClick={() =>
                      setOpenMenu((value) => (value === "schedule" ? null : "schedule"))
                    }
                    disabled={saving}
                  >
                    <Clock size={16} aria-hidden="true" />
                    <span>{triggerLabel(triggerPreset, t)}</span>
                    <ChevronDown size={15} aria-hidden="true" />
                  </button>
                  {openMenu === "schedule" && (
                    <div className="task-automation-popover schedule" role="menu">
                      <div className="task-automation-popover-title">
                        {t("automation.modal.trigger")}
                      </div>
                      {scheduleOptions.map((option) => (
                        <button
                          key={option}
                          type="button"
                          className={`task-automation-popover-item ${triggerPreset === option ? "selected" : ""}`}
                          onClick={() => {
                            setTriggerPreset(option);
                            setOpenMenu(null);
                          }}
                        >
                          <span>{triggerLabel(option, t)}</span>
                          {triggerPreset === option && <CheckIcon size={16} aria-hidden="true" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="task-automation-footer-actions">
                <button
                  type="button"
                  className="task-automation-secondary-btn"
                  onClick={onClose}
                  disabled={saving}
                >
                  {t("automation.modal.cancel")}
                </button>
                <button
                  type="button"
                  className="task-automation-save-btn"
                  onClick={() => void handleSave()}
                  disabled={!canSave}
                >
                  {saving ? t("automation.modal.saving") : t("automation.modal.createRoutine")}
                </button>
              </div>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
