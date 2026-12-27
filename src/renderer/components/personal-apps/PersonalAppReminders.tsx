import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import {
  PERSONAL_APP_REMINDER_MESSAGE_LIMIT,
  personalAppLocalDate,
  renderPersonalAppReminder,
  type InstalledPersonalApp,
  type PersonalAppReminder,
  type PersonalAppReminderAction,
  type PersonalAppRow,
  type PersonalAppsAPI,
} from "../../../shared/personal-apps";
import { AppError, useAppOperation } from "./PersonalAppForms";
import { getLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

export type ReminderAPI = Pick<
  PersonalAppsAPI,
  "getRow" | "listReminders" | "saveReminder" | "cancelReminder"
>;
type Editor = {
  id: string;
  date: string;
  time: string;
  message: string;
  actionId?: string;
  revision?: number;
};

function localTime(date: Date) {
  return [date.getHours(), date.getMinutes()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function reminderDueAt(day: string, time: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d\d:\d\d$/.test(time)) return null;
  const date = new Date(`${day}T${time}:00`);
  if (
    !Number.isFinite(date.getTime()) ||
    personalAppLocalDate(date) !== day ||
    localTime(date) !== time
  )
    return null;
  return date.getTime();
}

export function PersonalAppReminders({
  app,
  row,
  api,
}: {
  app: InstalledPersonalApp;
  row: PersonalAppRow;
  api?: ReminderAPI;
}) {
  const [items, setItems] = useState<PersonalAppReminder[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const firstInput = useRef<HTMLInputElement>(null);
  const { busy, error, run, clearError } = useAppOperation();
  const { t, language } = useTranslation();
  const { id: appId, workspaceId, revision: appRevision } = app;
  const rowId = row.id;
  const actions = app.definition.actions.filter((action) => action.type === "reminder");
  useEffect(() => {
    if (!api) return;
    let active = true;
    const load = () => {
      void api.listReminders({ workspaceId, appId, rowId }).then(
        (result) => {
          if (active) {
            setItems(result);
            setLoadError("");
          }
        },
        (failure: unknown) => {
          if (active) setLoadError(failure instanceof Error ? failure.message : String(failure));
        },
      );
    };
    load();
    const timer = window.setInterval(load, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [api, workspaceId, appId, rowId, reload]);
  const editorId = editor?.id;
  useEffect(() => {
    if (editorId) firstInput.current?.focus();
  }, [editorId]);

  function start(action?: PersonalAppReminderAction) {
    clearError();
    setNotice("");
    const seed = action ? renderPersonalAppReminder(action, row.values) : { date: "", message: "" };
    setEditor({
      ...seed,
      message: seed.message.slice(0, PERSONAL_APP_REMINDER_MESSAGE_LIMIT),
      time: "",
      id: crypto.randomUUID(),
      actionId: action?.id,
    });
  }

  if (!api && !actions.length) return null;
  const scope = { workspaceId, appId, rowId };
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const timeLabel = (time: number) =>
    new Date(time).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  const dueAt = editor ? reminderDueAt(editor.date, editor.time) : null;
  return (
    <section
      className="pa-box pa-stack"
      aria-label={t("personalApps.reminders.aria")}
      lang={language}
    >
      <div className="pa-heading">
        <h3>{t("personalApps.reminders.title")}</h3>
        <div className="pa-actions">
          {api && (
            <button disabled={busy} onClick={() => start()}>
              <Bell size={14} /> {t("personalApps.reminders.add")}
            </button>
          )}
          {actions.map((action) => (
            <button key={action.id} disabled={busy} onClick={() => start(action)}>
              <Bell size={14} />
              {action.label}
            </button>
          ))}
        </div>
      </div>
      <AppError>{loadError || error}</AppError>
      {loadError && (
        <div>
          <button onClick={() => setReload((count) => count + 1)}>
            {t("personalApps.reminders.retry")}
          </button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {editor && (
        <form
          className="pa-stack"
          aria-label={
            editor.revision
              ? t("personalApps.reminders.formAriaEdit")
              : t("personalApps.reminders.formAriaSchedule")
          }
          onSubmit={(event) => {
            event.preventDefault();
            if (!api) return;
            const intent = editor;
            void run(async () => {
              if (dueAt === null)
                throw new Error(translate(getLanguage(), "personalApps.reminders.invalidTime"));
              if (dueAt <= Date.now())
                throw new Error(translate(getLanguage(), "personalApps.reminders.futureTime"));
              await api.saveReminder({
                ...scope,
                id: intent.id,
                rowRevision: row.revision,
                expectedAppRevision: appRevision,
                expectedRevision: intent.revision,
                actionId: intent.actionId,
                dueAt,
                message: intent.message,
              });
              setEditor(null);
              setReload((count) => count + 1);
              setNotice(
                translate(
                  getLanguage(),
                  intent.revision
                    ? "personalApps.reminders.updatedNotice"
                    : "personalApps.reminders.scheduledNotice",
                ),
              );
            });
          }}
        >
          <p>
            {api
              ? t("personalApps.reminders.notifyOnce", { timeZone })
              : t("personalApps.reminders.installToSchedule")}
          </p>
          <fieldset className="pa-form-fields" disabled={busy}>
            <label className="pa-label">
              {t("personalApps.reminders.dateLabel")}
              <input
                ref={firstInput}
                type="date"
                required
                value={editor.date}
                onChange={(event) => setEditor({ ...editor, date: event.target.value })}
              />
            </label>
            <label className="pa-label">
              {t("personalApps.reminders.timeLabel")}
              <input
                type="time"
                required
                value={editor.time}
                onChange={(event) => setEditor({ ...editor, time: event.target.value })}
              />
            </label>
          </fieldset>
          <label className="pa-label">
            {t("personalApps.reminders.messageLabel")}
            <textarea
              required
              disabled={busy}
              rows={2}
              maxLength={PERSONAL_APP_REMINDER_MESSAGE_LIMIT}
              value={editor.message}
              onChange={(event) => setEditor({ ...editor, message: event.target.value })}
            />
          </label>
          {dueAt !== null && (
            <p>{t("personalApps.reminders.notificationTime", { time: timeLabel(dueAt) })}</p>
          )}
          <div className="pa-actions">
            {api && (
              <button
                type="submit"
                className="pa-primary"
                disabled={busy || !editor.message.trim()}
              >
                {editor.revision
                  ? t("personalApps.reminders.saveChanges")
                  : t("personalApps.reminders.formAriaSchedule")}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEditor(null);
                clearError();
              }}
            >
              {api
                ? t("personalApps.reminders.discardChanges")
                : t("personalApps.reminders.closePreview")}
            </button>
          </div>
        </form>
      )}
      {items.length > 0 && (
        <ul className="pa-reminder-list">
          {items.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{item.message}</strong>
                <div className="pa-status">
                  {item.status === "scheduled"
                    ? t("personalApps.reminders.statusScheduled")
                    : item.status === "delivered"
                      ? t("personalApps.reminders.statusDelivered")
                      : t("personalApps.reminders.statusCancelled")}{" "}
                  · {timeLabel(item.dueAt)}
                </div>
              </div>
              {api && item.status === "scheduled" && (
                <div className="pa-actions">
                  <button
                    disabled={busy}
                    aria-label={t("personalApps.reminders.editAria", { message: item.message })}
                    onClick={() => {
                      clearError();
                      setNotice("");
                      const date = new Date(item.dueAt);
                      setEditor({
                        id: item.id,
                        revision: item.revision,
                        actionId: item.actionId ?? undefined,
                        message: item.message,
                        date: personalAppLocalDate(date),
                        time: localTime(date),
                      });
                    }}
                  >
                    {t("personalApps.records.edit")}
                  </button>
                  <button
                    disabled={busy}
                    aria-label={t("personalApps.reminders.cancelAria", { message: item.message })}
                    onClick={() =>
                      void run(async () => {
                        await api.cancelReminder({
                          ...scope,
                          id: item.id,
                          expectedRevision: item.revision,
                        });
                        if (editor?.id === item.id) setEditor(null);
                        setReload((count) => count + 1);
                        setNotice(
                          translate(getLanguage(), "personalApps.reminders.cancelledNotice"),
                        );
                      })
                    }
                  >
                    {t("personalApps.reminders.cancel")}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
