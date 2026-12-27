import { ResponsibilityOperationEditor } from "./ResponsibilityOperationEditor";
import { useEffect, useRef, useState } from "react";
import { getLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import type {
  BotResponsibility,
  BotResponsibilityFutureControl,
  BotResponsibilityDefinition,
  BotResponsibilityEngine,
  BotResponsibilityPreview,
  BotResponsibilityScope,
} from "../../shared/bot-responsibility";
import type { MailboxAccount } from "../../shared/mailbox";
import type { SupportedLanguage } from "../i18n";
import {
  buildPausedResponsibilityRoutine,
  RESPONSIBILITY_TIMING,
  type ResponsibilityTiming,
} from "../../shared/bot-responsibility-routine";
import "./bot-responsibility.css";

/** A run reserves its estimated input up front, and one prompt with the tool list is about
 * 10,000 tokens, so a small one-file run needs about 30,000. The cost budget only limits
 * spending on models with a known price. */
const DEFAULT_TOKEN_BUDGET = 200_000;

const blank = (): BotResponsibilityDefinition => ({
  objective: "",
  engine: { kind: "routine", id: "" },
  mode: "observe",
  sources: [],
  permittedActions: [],
  expectedOutput: "",
  reviewBoundary: "all_effects",
  destination: { channel: "internal", id: "results" },
  backend: "node",
  budget: { maxTokens: DEFAULT_TOKEN_BUDGET, maxCost: 2 },
});
const MODE_LABEL_KEYS: Record<BotResponsibilityDefinition["mode"], CatalogStringKey> = {
  observe: "bots.responsibility.mode.observe",
  propose: "bots.responsibility.mode.propose",
  act: "bots.responsibility.mode.act",
};

const TIMING_LABEL_KEYS: Record<ResponsibilityTiming, CatalogStringKey> = {
  manual: "bots.responsibility.timing.manual",
  hourly: "bots.responsibility.timing.hourly",
  daily: "bots.responsibility.timing.daily",
  weekdays: "bots.responsibility.timing.weekdays",
};

function message(error: unknown, language: SupportedLanguage = "en") {
  return error instanceof Error
    ? error.message
    : translate(language, "bots.responsibility.error.request");
}

export function BotResponsibilityPanel({
  workspaceId,
  botId,
  reloadToken,
}: {
  workspaceId: string;
  botId: string;
  /** Changes when the parent refreshes or the bot's future-run state changes. */
  reloadToken?: string;
}) {
  const { t, language } = useTranslation();
  const scope: BotResponsibilityScope = { workspaceId, agentRoleId: botId };
  const [saved, setSaved] = useState<BotResponsibility[]>([]);
  const [engines, setEngines] = useState<BotResponsibilityEngine[]>([]);
  const [mailboxAccounts, setMailboxAccounts] = useState<MailboxAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<BotResponsibility | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<BotResponsibilityDefinition>(blank);
  const [preview, setPreview] = useState<BotResponsibilityPreview | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [pending, setPending] = useState<"preview" | "save" | null>(null);
  const [creatingRoutine, setCreatingRoutine] = useState(false);
  const [routineName, setRoutineName] = useState("");
  const [timing, setTiming] = useState<ResponsibilityTiming>("manual");
  const [routineSetupAttempted, setRoutineSetupAttempted] = useState(false);
  const routineSetupInFlight = useRef(false);
  const [controlling, setControlling] = useState<string | null>(null);
  const runRequests = useRef(new Map<string, string>());
  const futureRequests = useRef(new Map<string, BotResponsibilityFutureControl>());
  const [notice, setNotice] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const objectiveRef = useRef<HTMLTextAreaElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const requestId = useRef(0);
  const scopeVersion = useRef(0);
  const returnFocus = useRef(false);
  const mounted = useRef(true);
  const available = typeof window.electronAPI.listBotResponsibilities === "function";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      requestId.current += 1;
    };
  }, []);
  useEffect(() => {
    requestId.current += 1;
    scopeVersion.current += 1;
    setNotice(null);
    setOpen(false);
    setEditing(null);
    setDraft(blank());
    setPreview(null);
    setPreviewKey(null);
    setPending(null);
    setControlling(null);
    setCreatingRoutine(false);
    setRoutineSetupAttempted(false);
    runRequests.current.clear();
    futureRequests.current.clear();
  }, [workspaceId, botId]);

  useEffect(() => {
    let disposed = false;
    setLoading(true);
    setError(null);
    setSaved([]);
    setEngines([]);
    if (!available) {
      setLoading(false);
      return;
    }
    void Promise.all([
      window.electronAPI.listBotResponsibilities(scope),
      window.electronAPI.listBotResponsibilityEngines(scope),
    ])
      .then(([records, choices]) => {
        if (disposed) return;
        setSaved(records);
        setEngines(choices);
        setLoading(false);
      })
      .catch((error) => {
        if (!disposed) {
          setError(message(error, getLanguage()));
          setLoading(false);
        }
      });
    return () => {
      disposed = true;
    };
  }, [workspaceId, botId, refresh, available, reloadToken]);
  useEffect(() => {
    let disposed = false;
    setMailboxAccounts([]);
    if (typeof window.electronAPI.getMailboxSyncStatus !== "function") return;
    void window.electronAPI
      .getMailboxSyncStatus()
      .then((status) => {
        if (!disposed) setMailboxAccounts(status.accounts);
      })
      .catch(() => {
        if (!disposed) setMailboxAccounts([]);
      });
    return () => {
      disposed = true;
    };
  }, [workspaceId, botId, refresh]);
  useEffect(() => {
    if (open) objectiveRef.current?.focus();
  }, [open, editing?.id]);

  useEffect(() => {
    if (returnFocus.current && !open && !loading && pending === null && controlling === null) {
      addRef.current?.focus();
      returnFocus.current = false;
    }
  }, [open, loading, pending, controlling]);

  const change = (next: BotResponsibilityDefinition) => {
    requestId.current += 1;
    setDraft(next);
    setPreview(null);
    setPreviewKey(null);
    setError(null);
    setNotice(null);
    if (pending === "preview") setPending(null);
  };
  const begin = (record?: BotResponsibility) => {
    requestId.current += 1;
    setCreatingRoutine(false);
    setRoutineName("");
    setTiming("manual");
    setRoutineSetupAttempted(false);
    setEditing(record ?? null);
    setDraft(record ? structuredClone(record.definition) : blank());
    setPreview(null);
    setPreviewKey(null);
    setError(null);
    setNotice(null);
    setOpen(true);
  };
  const close = () => {
    requestId.current += 1;
    setOpen(false);
    setEditing(null);
    setPreview(null);
    setPending(null);
    returnFocus.current = true;
  };
  const createRoutine = async () => {
    if (pending || controlling || routineSetupAttempted || routineSetupInFlight.current) return;
    const id = ++requestId.current;
    let payload;
    try {
      payload = buildPausedResponsibilityRoutine({
        scope,
        name: routineName,
        timing,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
    } catch (error) {
      setError(message(error, getLanguage()));
      return;
    }
    routineSetupInFlight.current = true;
    setRoutineSetupAttempted(true);
    setPending("save");
    setError(null);
    try {
      const routine = await window.electronAPI.createRoutine(payload);
      if (!mounted.current || id !== requestId.current) return;
      if (
        !routine ||
        typeof routine.id !== "string" ||
        !routine.id ||
        routine.enabled !== false ||
        routine.workspaceId !== workspaceId
      )
        throw new Error(translate(getLanguage(), "bots.responsibility.error.routineNotConfirmed"));
      setEngines((choices) => [
        ...choices,
        { kind: "routine", id: routine.id, name: routine.name, enabled: false },
      ]);
      setDraft((value) => ({ ...value, engine: { kind: "routine", id: routine.id } }));
      setPreview(null);
      setPreviewKey(null);
      setCreatingRoutine(false);
      setNotice(translate(getLanguage(), "bots.responsibility.notice.routineSavedPaused"));
    } catch (error) {
      if (mounted.current && id === requestId.current) {
        setNotice(
          translate(getLanguage(), "bots.responsibility.notice.routineCheckList", {
            message: message(error, getLanguage()),
          }),
        );
        setRefresh((value) => value + 1);
      }
    } finally {
      routineSetupInFlight.current = false;
      if (mounted.current && id === requestId.current) setPending(null);
    }
  };
  const loadPreview = async () => {
    if (!formRef.current?.reportValidity()) return;
    const id = ++requestId.current;
    const key = JSON.stringify(draft);
    setPending("preview");
    setError(null);
    try {
      const result = await window.electronAPI.previewBotResponsibility({
        scope,
        definition: draft,
      });
      if (mounted.current && id === requestId.current) {
        setPreview(result);
        setPreviewKey(key);
      }
    } catch (error) {
      if (mounted.current && id === requestId.current) setError(message(error, getLanguage()));
    } finally {
      if (mounted.current && id === requestId.current) setPending(null);
    }
  };
  const save = async () => {
    if (
      !preview ||
      previewKey !== JSON.stringify(draft) ||
      pending ||
      !formRef.current?.reportValidity()
    )
      return;
    const id = ++requestId.current;
    setPending("save");
    setError(null);
    try {
      const result = editing
        ? await window.electronAPI.reviseBotResponsibility({
            scope,
            id: editing.id,
            expectedRevision: editing.revision,
            definition: draft,
          })
        : await window.electronAPI.createBotResponsibility({ scope, definition: draft });
      if (!mounted.current || id !== requestId.current) return;
      setNotice(
        translate(getLanguage(), "bots.responsibility.notice.savedPaused", {
          revision: result.revision,
        }),
      );
      setOpen(false);
      setEditing(null);
      setPreview(null);
      setPreviewKey(null);
      setRefresh((value) => value + 1);
      returnFocus.current = true;
    } catch (error) {
      if (mounted.current && id === requestId.current) {
        setError(message(error, getLanguage()));
      }
    } finally {
      if (mounted.current && id === requestId.current) setPending(null);
    }
  };
  const control = async (
    record: BotResponsibility,
    action: "activate" | "pause" | "run" | "future",
  ) => {
    if (controlling || pending) return;
    const version = scopeVersion.current;
    const current = () => mounted.current && version === scopeVersion.current;
    setControlling(record.id);
    setError(null);
    setNotice(null);
    const request = {
      scope,
      id: record.id,
      expectedRevision: record.revision,
      expectedControlVersion: record.controlVersion,
    };
    try {
      if (action === "future") {
        let saved = futureRequests.current.get(record.id);
        if (!saved) {
          saved = {
            ...request,
            requestId: crypto.randomUUID(),
            expectedFutureControlVersion: record.futureControlVersion ?? 0,
            paused: !record.futurePaused,
          };
          futureRequests.current.set(record.id, saved);
        }
        const receipt = await window.electronAPI.setBotResponsibilityFutureRuns(saved);
        if (!current()) return;
        futureRequests.current.delete(record.id);
        const activeCount = receipt.stillActiveTaskIds.length;
        setNotice(
          receipt.futurePaused
            ? activeCount === 1
              ? translate(getLanguage(), "bots.responsibility.notice.futurePaused.one")
              : translate(getLanguage(), "bots.responsibility.notice.futurePaused.many", {
                  count: activeCount,
                })
            : activeCount === 1
              ? translate(getLanguage(), "bots.responsibility.notice.futureResumed.one")
              : translate(getLanguage(), "bots.responsibility.notice.futureResumed.many", {
                  count: activeCount,
                }),
        );
      } else if (action === "run") {
        let requestId = runRequests.current.get(record.id);
        if (!requestId) {
          requestId = crypto.randomUUID();
          runRequests.current.set(record.id, requestId);
        }
        const result = await window.electronAPI.runBotResponsibility({ ...request, requestId });
        if (!current()) return;
        if (!result || result.status === "failed")
          throw new Error(
            result?.errorSummary ??
              translate(getLanguage(), "bots.responsibility.error.runUnavailable"),
          );
        runRequests.current.delete(record.id);
        setNotice(
          translate(getLanguage(), "bots.responsibility.notice.run", { status: result.status }),
        );
      } else {
        const result =
          action === "activate"
            ? await window.electronAPI.activateBotResponsibility(request)
            : await window.electronAPI.pauseBotResponsibility(request);
        if (!current()) return;
        setNotice(
          translate(
            getLanguage(),
            result.state === "active"
              ? "bots.responsibility.notice.responsibilityActive"
              : "bots.responsibility.notice.responsibilityPaused",
            { revision: result.revision },
          ),
        );
      }
      setRefresh((value) => value + 1);
      returnFocus.current = true;
    } catch (error) {
      if (!current()) return;
      if (
        action === "future" &&
        error instanceof Error &&
        error.message === "Responsibility revision or control changed"
      )
        futureRequests.current.delete(record.id);
      if (current()) setError(message(error, getLanguage()));
    } finally {
      if (current()) setControlling(null);
    }
  };
  const operations = (key: "sources" | "permittedActions", titleKey: CatalogStringKey) => (
    <fieldset className="responsibility-operations">
      <legend>{t(titleKey)}</legend>
      {draft[key].map((item, index) => (
        <div className="responsibility-operation" key={index}>
          <ResponsibilityOperationEditor
            operation={item}
            effect={key === "sources" ? "read" : "write"}
            index={index}
            mailboxAccounts={mailboxAccounts}
            onChange={(next) =>
              change({ ...draft, [key]: draft[key].map((row, i) => (i === index ? next : row)) })
            }
          />
          <button
            type="button"
            aria-label={t("bots.responsibility.removeOperationAria", {
              title: t(titleKey),
              index: index + 1,
            })}
            onClick={() => change({ ...draft, [key]: draft[key].filter((_, i) => i !== index) })}
          >
            {t("bots.common.remove")}
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={draft[key].length >= 50}
        onClick={() =>
          change({
            ...draft,
            [key]: [
              ...draft[key],
              {
                connectorId: "workspace_files",
                method: key === "sources" ? "read_file" : "write_file",
                resourceId: "",
              },
            ],
          })
        }
      >
        {key === "sources"
          ? t("bots.responsibility.addSource")
          : t("bots.responsibility.addAction")}
      </button>
    </fieldset>
  );

  return (
    <div
      className="bot-responsibility-panel"
      aria-label={t("bots.responsibility.aria")}
      lang={language}
    >
      <div className="responsibility-heading">
        <div>
          <h3>{t("bots.responsibility.heading")}</h3>
          <p>{t("bots.responsibility.hint")}</p>
        </div>
        <button
          ref={addRef}
          type="button"
          disabled={!available || loading || pending === "save" || controlling !== null}
          onClick={() => begin()}
        >
          {t("bots.responsibility.add")}
        </button>
      </div>
      {!available && <p>{t("bots.responsibility.unavailable")}</p>}
      {loading && <p role="status">{t("bots.responsibility.loading")}</p>}
      {error && (
        <div className="responsibility-error" role="alert">
          {error}
          <button
            type="button"
            disabled={pending === "save"}
            onClick={() => {
              close();
              setRefresh((value) => value + 1);
            }}
          >
            {t("bots.responsibility.refreshSaved")}
          </button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {!loading && available && !open && saved.length === 0 && !error && (
        <p>{t("bots.responsibility.empty")}</p>
      )}
      {!open && (
        <ul className="responsibility-list">
          {saved.map((record) => (
            <li key={record.id}>
              <div>
                <strong>{record.definition.objective}</strong>
                <p>
                  <span
                    className={`responsibility-state ${
                      record.state === "active" && !record.botFuturePaused && !record.futurePaused
                        ? "active"
                        : "paused"
                    }`}
                  >
                    {record.state === "active"
                      ? record.botFuturePaused
                        ? t("bots.responsibility.state.pausedWithBot")
                        : record.futurePaused
                          ? t("bots.common.paused")
                          : t("bots.common.on")
                      : t("bots.common.off")}
                  </span>{" "}
                  · {t(MODE_LABEL_KEYS[record.definition.mode])} ·{" "}
                  {t("bots.responsibility.revision", { revision: record.revision })}
                </p>
                <p>{record.definition.expectedOutput}</p>
              </div>
              <button
                type="button"
                disabled={record.state === "active" || controlling !== null || pending !== null}
                title={record.state === "active" ? t("bots.responsibility.editTitle") : undefined}
                onClick={() => begin(record)}
                aria-label={t("bots.responsibility.editAria", {
                  objective: record.definition.objective,
                })}
              >
                {t("bots.common.edit")}
              </button>
              {typeof window.electronAPI.activateBotResponsibility === "function" && (
                <div className="responsibility-buttons">
                  {record.state === "active" ? (
                    <>
                      <button
                        type="button"
                        disabled={
                          controlling !== null ||
                          pending !== null ||
                          record.futurePaused === true ||
                          record.botFuturePaused === true
                        }
                        onClick={() => void control(record, "run")}
                      >
                        {t("bots.responsibility.runNow")}
                      </button>
                      {typeof window.electronAPI.setBotResponsibilityFutureRuns === "function" && (
                        <button
                          type="button"
                          disabled={
                            controlling !== null ||
                            pending !== null ||
                            (record.botFuturePaused === true && record.futurePaused === true)
                          }
                          onClick={() => void control(record, "future")}
                        >
                          {record.futurePaused
                            ? t("bots.responsibility.resume")
                            : t("bots.responsibility.pause")}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={controlling !== null || pending !== null}
                        title={t("bots.responsibility.turnOffTitle")}
                        onClick={() => void control(record, "pause")}
                      >
                        {t("bots.responsibility.turnOff")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={controlling !== null || pending !== null}
                      onClick={() => void control(record, "activate")}
                    >
                      {t("bots.responsibility.turnOn")}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {open && (
        <form
          ref={formRef}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
          aria-label={
            editing ? t("bots.responsibility.form.editAria") : t("bots.responsibility.form.newAria")
          }
        >
          <fieldset disabled={pending === "save"} className="responsibility-fields">
            <h4>
              {editing
                ? t("bots.responsibility.form.editRevision", { revision: editing.revision })
                : t("bots.responsibility.form.newTitle")}
            </h4>
            <label>
              {t("bots.responsibility.objective")}
              <textarea
                ref={objectiveRef}
                required
                maxLength={4000}
                rows={3}
                value={draft.objective}
                onChange={(event) => change({ ...draft, objective: event.target.value })}
              />
            </label>
            <label>
              {t("bots.responsibility.routineOrTrigger")}
              <select
                required
                disabled={!!editing}
                value={`${draft.engine.kind}:${draft.engine.id}`}
                onChange={(event) => {
                  const engine = engines.find(
                    (item) => `${item.kind}:${item.id}` === event.target.value,
                  );
                  if (engine) change({ ...draft, engine: { kind: engine.kind, id: engine.id } });
                }}
              >
                <option value="routine:">{t("bots.responsibility.chooseRoutine")}</option>
                {engines
                  .filter((item) => !item.bindingId || item.bindingId === editing?.id)
                  .map((item) => (
                    <option
                      key={`${item.kind}:${item.id}`}
                      value={`${item.kind}:${item.id}`}
                      disabled={item.enabled}
                    >
                      {item.name} · {item.kind}
                      {item.enabled ? ` · ${t("bots.responsibility.pauseFirst")}` : ""}
                    </option>
                  ))}
              </select>
            </label>
            {!editing && typeof window.electronAPI.createRoutine === "function" && (
              <div className="responsibility-fields">
                {!creatingRoutine ? (
                  <button
                    type="button"
                    disabled={pending !== null}
                    onClick={() => setCreatingRoutine(true)}
                  >
                    {t("bots.responsibility.createPausedRoutine")}
                  </button>
                ) : (
                  <>
                    <label>
                      {t("bots.responsibility.routineName")}
                      <input
                        maxLength={120}
                        value={routineName}
                        onChange={(event) => setRoutineName(event.target.value)}
                      />
                    </label>
                    <label>
                      {t("bots.responsibility.timing")}
                      <select
                        value={timing}
                        onChange={(event) => setTiming(event.target.value as ResponsibilityTiming)}
                      >
                        {(Object.keys(RESPONSIBILITY_TIMING) as ResponsibilityTiming[]).map(
                          (value) => (
                            <option key={value} value={value}>
                              {t(TIMING_LABEL_KEYS[value])}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <p className="responsibility-help">
                      {t("bots.responsibility.dailyTimingsHint", {
                        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
                      })}
                    </p>
                    <button
                      type="button"
                      disabled={pending !== null || !routineName.trim() || routineSetupAttempted}
                      onClick={() => void createRoutine()}
                    >
                      {pending === "save"
                        ? t("bots.responsibility.savingRoutine")
                        : t("bots.responsibility.savePausedRoutine")}
                    </button>
                  </>
                )}
              </div>
            )}
            {engines.length === 0 && typeof window.electronAPI.createRoutine !== "function" && (
              <p>{t("bots.responsibility.createRoutineHint")}</p>
            )}
            <div className="responsibility-grid">
              <label>
                {t("bots.responsibility.behavior")}
                <select
                  value={draft.mode}
                  onChange={(event) => {
                    const mode = event.target.value as BotResponsibilityDefinition["mode"];
                    change({
                      ...draft,
                      mode,
                      permittedActions: mode === "act" ? draft.permittedActions : [],
                    });
                  }}
                >
                  {(Object.keys(MODE_LABEL_KEYS) as Array<keyof typeof MODE_LABEL_KEYS>).map(
                    (value) => (
                      <option key={value} value={value}>
                        {t(MODE_LABEL_KEYS[value])}
                      </option>
                    ),
                  )}
                </select>
              </label>
              <label>
                {t("bots.responsibility.runOn")}
                <select
                  value={draft.backend}
                  onChange={(event) =>
                    change({ ...draft, backend: event.target.value as "node" | "desktop" })
                  }
                >
                  <option value="node">{t("bots.responsibility.backend.node")}</option>
                  <option value="desktop">{t("bots.responsibility.backend.desktop")}</option>
                </select>
              </label>
            </div>
            <p className="responsibility-help">
              {draft.mode === "observe"
                ? t("bots.responsibility.behaviorHint.observe")
                : draft.mode === "propose"
                  ? t("bots.responsibility.behaviorHint.propose")
                  : t("bots.responsibility.behaviorHint.act")}
            </p>
            <label>
              {t("bots.responsibility.expectedOutput")}
              <textarea
                required
                maxLength={2000}
                rows={2}
                value={draft.expectedOutput}
                onChange={(event) => change({ ...draft, expectedOutput: event.target.value })}
              />
            </label>
            <label>
              {t("bots.responsibility.workContextId")}
              <input
                maxLength={128}
                value={draft.contextId ?? ""}
                onChange={(event) => {
                  const { contextId: _, ...rest } = draft;
                  change(event.target.value ? { ...rest, contextId: event.target.value } : rest);
                }}
              />
            </label>
            {operations("sources", "bots.responsibility.sources")}
            {draft.mode === "act" &&
              operations("permittedActions", "bots.responsibility.permittedActions")}
            <label className="responsibility-checkbox">
              <input
                type="checkbox"
                checked={draft.reviewBoundary === "all_effects"}
                onChange={(event) =>
                  change({
                    ...draft,
                    reviewBoundary: event.target.checked ? "all_effects" : "outside_granted_scope",
                  })
                }
              />
              {t("bots.responsibility.askBeforeEvery")}
            </label>
            <div className="responsibility-grid">
              <label>
                {t("bots.responsibility.resultDestination")}
                <select
                  value={draft.destination.channel}
                  onChange={(event) => {
                    const channel = event.target
                      .value as BotResponsibilityDefinition["destination"]["channel"];
                    change({
                      ...draft,
                      destination: { channel, id: channel === "internal" ? "results" : "" },
                    });
                  }}
                >
                  <option value="internal">{t("bots.responsibility.internalResults")}</option>
                  <option value="slack">Slack</option>
                  <option value="teams">Teams</option>
                </select>
              </label>
              {draft.destination.channel !== "internal" && (
                <label>
                  {t("bots.responsibility.channelOrChatId")}
                  <input
                    required
                    maxLength={128}
                    value={draft.destination.id}
                    onChange={(event) =>
                      change({
                        ...draft,
                        destination: { ...draft.destination, id: event.target.value },
                      })
                    }
                  />
                </label>
              )}
              <label>
                {t("bots.responsibility.tokenBudget")}
                <input
                  required
                  type="number"
                  min={1}
                  max={1000000}
                  step={1}
                  value={draft.budget.maxTokens}
                  onChange={(event) =>
                    change({
                      ...draft,
                      budget: { ...draft.budget, maxTokens: Number(event.target.value) },
                    })
                  }
                />
              </label>
              <label>
                {t("bots.responsibility.costBudget")}
                <input
                  required
                  type="number"
                  min={0}
                  max={1000}
                  step="0.01"
                  value={draft.budget.maxCost}
                  onChange={(event) =>
                    change({
                      ...draft,
                      budget: { ...draft.budget, maxCost: Number(event.target.value) },
                    })
                  }
                />
              </label>
            </div>
            <p className="responsibility-help">
              The cost budget only works for models with a known price. On any other model, the
              token budget is the only limit.
            </p>
            {preview && (
              <div className="responsibility-preview" aria-live="polite">
                <h4>{t("bots.responsibility.preview.title")}</h4>
                <p>
                  {preview.engine.name} · {t(MODE_LABEL_KEYS[preview.definition.mode])}
                </p>
                <p>
                  {preview.triggerSummary.join(" · ") ||
                    t("bots.responsibility.preview.noTriggers")}
                </p>
                {preview.nextRunIfEnabledAt !== undefined && (
                  <p>
                    {t("bots.responsibility.preview.nextScheduled", {
                      date: new Date(preview.nextRunIfEnabledAt).toLocaleString(),
                    })}
                  </p>
                )}
                {preview.schedulePreviewState === "unavailable" && (
                  <p>{t("bots.responsibility.preview.nextUnavailable")}</p>
                )}
                <p>{preview.definition.expectedOutput}</p>
                <p>
                  {t("bots.responsibility.preview.objective", {
                    objective: preview.definition.objective,
                  })}
                </p>
                <p>
                  {t("bots.responsibility.preview.destination", {
                    channel: preview.definition.destination.channel,
                    id: preview.definition.destination.id,
                  })}
                </p>
                <p>
                  {t("bots.responsibility.preview.budget", {
                    tokens: preview.definition.budget.maxTokens.toLocaleString(),
                    cost: preview.definition.budget.maxCost.toFixed(2),
                  })}
                </p>
                <p>
                  {t("bots.responsibility.preview.review", {
                    review:
                      preview.definition.reviewBoundary === "all_effects"
                        ? t("bots.responsibility.preview.beforeEvery")
                        : t("bots.responsibility.preview.outsidePermitted"),
                  })}
                </p>
                {(["sources", "permittedActions"] as const).map((kind) => (
                  <div key={kind}>
                    <strong>
                      {kind === "sources"
                        ? t("bots.responsibility.sources")
                        : t("bots.responsibility.permittedActions")}
                    </strong>
                    {preview.definition[kind].length === 0 ? (
                      <p>{t("bots.common.none")}</p>
                    ) : (
                      <ul>
                        {preview.definition[kind].map((operation, index) => (
                          <li key={index}>
                            {operation.connectorId} · {operation.method} · {operation.resourceId}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
                <p>
                  {preview.backendPresence === "requires_desktop"
                    ? t("bots.responsibility.preview.requiresDesktop")
                    : preview.backendPresence === "unavailable"
                      ? t("bots.responsibility.preview.runtimeUnavailable")
                      : t("bots.responsibility.preview.runtimePresent")}
                </p>
                <p>
                  {t("bots.responsibility.preview.savingPaused")}{" "}
                  {preview.activationAvailable
                    ? t("bots.responsibility.preview.activationAvailable")
                    : preview.activationIssues.join(" ")}
                </p>
              </div>
            )}
            <div className="responsibility-buttons">
              <button
                type="button"
                disabled={pending !== null || !draft.engine.id}
                onClick={() => void loadPreview()}
              >
                {pending === "preview"
                  ? t("bots.responsibility.preview.preparing")
                  : t("bots.responsibility.preview.previewRun")}
              </button>
              <button
                type="submit"
                className="bot-work-primary"
                disabled={!preview || previewKey !== JSON.stringify(draft) || pending !== null}
              >
                {pending === "save" ? t("bots.common.saving") : t("bots.responsibility.savePaused")}
              </button>
              <button type="button" onClick={close}>
                {t("bots.common.cancel")}
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
