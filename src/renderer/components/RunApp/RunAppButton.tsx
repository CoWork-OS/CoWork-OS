import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, LoaderCircle, Play, RotateCw, Square, Wrench } from "lucide-react";
import type { LocalPreviewProcessInfo } from "../../../shared/local-preview";
import {
  failedStartMessage,
  folderOfPreview,
  type ProjectApp,
  type ProjectAppRunRequest,
} from "../../../shared/project-app";
import { hasHostCapability, isBrowserHost } from "../../host/browser-capabilities";
import { usePositionUpdates } from "../../hooks/usePositionUpdates";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import "./run-app.css";

const STARTING_POLL_MS = 700;
const RUNNING_POLL_MS = 3_000;
const FIND_AGAIN_MS = 2_000;
const FIND_TRIES = 5;
const SHOWN_LINES = 80;

type State = "idle" | "installing" | "starting" | "running" | "failed";

const LABELS: Record<State, string> = {
  idle: "Run",
  installing: "Installing…",
  starting: "Starting…",
  running: "Running",
  failed: "Run failed",
};

function stateOf(info: LocalPreviewProcessInfo | undefined, pressed: boolean): State {
  if (info?.status === "starting") return info.installing ? "installing" : "starting";
  if (pressed) return "starting";
  if (info?.status === "ready") return "running";
  return info?.status === "failed" ? "failed" : "idle";
}

/** Starts the app of this session's project and shows it. Absent when there is none to start. */
export function RunAppButton({
  taskId,
  workspaceId,
  refreshKey,
  askable,
}: {
  taskId: string;
  workspaceId: string;
  /** The project may have got its app, or its packages, since the last look. */
  refreshKey?: string;
  /** False when the session's agent only takes messages the person sends. */
  askable: boolean;
}) {
  const [apps, setApps] = useState<ProjectApp[]>([]);
  const [info, setInfo] = useState<LocalPreviewProcessInfo>();
  const [pressed, setPressed] = useState(false);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pressedFolder, setPressedFolder] = useState("");
  const mounted = useRef(true);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLPreElement>(null);
  const supported = !isBrowserHost() && typeof window.electronAPI?.projectApp?.find === "function";

  /** False when the checkout can't be read now, for example while a run's work is committed. */
  const find = useCallback(async () => {
    const found = await window.electronAPI.projectApp.find(taskId).catch(() => null);
    if (mounted.current && found) setApps(found);
    return found !== null;
  }, [taskId]);
  const look = useCallback(async () => {
    const all = await window.electronAPI.listLocalPreviews(workspaceId).catch(() => []);
    const latest = all
      .filter((preview) => preview.taskId === taskId)
      .sort((a, b) => a.startedAt - b.startedAt)
      .at(-1);
    if (mounted.current) setInfo(latest);
    return latest;
  }, [taskId, workspaceId]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!supported) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let left = FIND_TRIES;
    let current = true;
    const attempt = async () => {
      left -= 1;
      if (!(await find()) && current && left > 0)
        timer = setTimeout(() => void attempt(), FIND_AGAIN_MS);
    };
    void attempt();
    void look();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [supported, find, look, refreshKey]);

  // From the preview itself, so it is known too when the session was opened again.
  const folder = pressed || !info ? pressedFolder : folderOfPreview(info);
  const state = stateOf(info, pressed);
  const busy = state === "starting" || state === "installing";
  useEffect(() => {
    if (!busy && state !== "running") return;
    const timer = setInterval(() => void look(), busy ? STARTING_POLL_MS : RUNNING_POLL_MS);
    return () => clearInterval(timer);
  }, [busy, state, look]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  usePositionUpdates(
    open,
    () => {
      const box = panel.current;
      if (!box || !wrap.current) return;
      const left = wrap.current.getBoundingClientRect().left;
      box.style.left = `${Math.min(0, window.innerWidth - 12 - box.offsetWidth - left)}px`;
    },
    panel,
  );
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [info?.logs, open]);

  const show = async (target: LocalPreviewProcessInfo) => {
    setProblem(null);
    try {
      // A session's own window has no browser beside it.
      if (hasHostCapability("browser.interactive"))
        await window.electronAPI.openLocalPreview(target.id);
      else await window.electronAPI.openExternal(target.url);
      if (mounted.current) setOpen(false);
    } catch (error) {
      if (!mounted.current) return;
      setProblem(ipcErrorMessage(error) || "The page couldn't be opened.");
      setOpen(true);
    }
  };

  const run = async (app: ProjectApp, options: Partial<ProjectAppRunRequest> = {}) => {
    setPressedFolder(app.folder);
    setProblem(null);
    setPressed(true);
    try {
      const started = await window.electronAPI.projectApp.run({
        taskId,
        folder: app.folder,
        ...options,
      });
      if (!mounted.current) return;
      setInfo(started);
      void show(started);
    } catch (error) {
      const latest = await look();
      // Someone who pressed Stop knows that it stopped.
      if (mounted.current && latest?.status !== "stopped") {
        if (latest?.status !== "failed") setProblem(ipcErrorMessage(error) || "It didn't start.");
        setOpen(true);
      }
    } finally {
      if (mounted.current) setPressed(false);
      void find();
    }
  };

  const stop = async () => {
    if (!info) return;
    try {
      setInfo(await window.electronAPI.stopLocalPreview(info.id));
      setOpen(false);
    } catch (error) {
      setProblem(ipcErrorMessage(error) || "It couldn't be stopped.");
    }
  };

  const ask = async () => {
    if (!info) return;
    try {
      await window.electronAPI.sendMessage(taskId, failedStartMessage(info, folder));
      setOpen(false);
    } catch (error) {
      setProblem(ipcErrorMessage(error) || "The message couldn't be sent.");
    }
  };

  const live = busy || state === "running";
  if (!supported || (!apps.length && !live)) return null;
  const only = apps.length === 1 ? apps[0] : undefined;
  const again = apps.find((app) => app.folder === folder) ?? only;
  const press = () => {
    if (state === "idle" && only && !only.install && !only.runningIn) void run(only);
    else setOpen((value) => !value);
  };
  const place = (app: ProjectApp) => app.folder || app.name;

  const choice = (app: ProjectApp) => (
    <div className="run-app-choice" key={app.folder}>
      {apps.length > 1 && <strong>{place(app)}</strong>}
      {app.runningIn ? (
        <>
          <p>It already runs in the session “{app.runningIn}”.</p>
          <div className="run-app-actions">
            <button
              type="button"
              className="run-app-primary"
              onClick={() => void run(app, { replace: true })}
            >
              Stop it and run here
            </button>
          </div>
        </>
      ) : app.install ? (
        <>
          <p>
            Its packages aren’t installed in this folder yet. <code>{app.install}</code> downloads
            them.
          </p>
          <div className="run-app-actions">
            <button
              type="button"
              className="run-app-primary"
              onClick={() => void run(app, { install: true })}
            >
              Install and run
            </button>
            <button type="button" onClick={() => void run(app)}>
              Run without installing
            </button>
          </div>
        </>
      ) : (
        <div className="run-app-actions">
          <code>{app.command}</code>
          <button type="button" className="run-app-primary" onClick={() => void run(app)}>
            <Play size={12} aria-hidden="true" /> Run
          </button>
        </div>
      )}
    </div>
  );

  const lines = info?.logs.slice(-SHOWN_LINES) ?? [];
  return (
    <div className="run-app" ref={wrap}>
      <button
        ref={button}
        type="button"
        className={`br-entry run-app-button run-app-${state}`}
        aria-label={state === "idle" ? "Run this project’s app" : `App: ${LABELS[state]}`}
        aria-haspopup={state === "idle" && only && !only.install ? undefined : "dialog"}
        aria-expanded={open}
        title={state === "idle" && only ? `Run this project’s app (${only.command})` : undefined}
        onClick={press}
      >
        {busy ? (
          <LoaderCircle size={14} className="run-app-spin" aria-hidden="true" />
        ) : state === "running" ? (
          <i className="run-app-dot" aria-hidden="true" />
        ) : (
          <Play size={14} aria-hidden="true" />
        )}
        <span aria-live="polite">{LABELS[state]}</span>
      </button>
      {open && (
        <div ref={panel} className="run-app-panel" role="dialog" aria-label="This project’s app">
          {problem && (
            <p className="run-app-problem" role="alert">
              {problem}
            </p>
          )}
          {state === "idle" ? (
            apps.map(choice)
          ) : (
            <>
              <div className="run-app-head">
                {again && apps.length > 1 && <strong>{place(again)}</strong>}
                <code>{info?.command ?? again?.command}</code>
                {state === "running" && info && (
                  <button type="button" className="run-app-link" onClick={() => void show(info)}>
                    {info.url.replace(/^http:\/\/|\/$/g, "")}
                  </button>
                )}
              </div>
              {state === "failed" && info?.lastError && (
                <p className="run-app-problem">{info.lastError}</p>
              )}
              <pre ref={log} className="run-app-log" tabIndex={0} aria-label="Output">
                {lines.length
                  ? lines.join("\n")
                  : busy
                    ? "Waiting for its first output…"
                    : "No output."}
              </pre>
              <div className="run-app-actions">
                {state === "running" && info && (
                  <>
                    <button
                      type="button"
                      className="run-app-primary"
                      onClick={() => void show(info)}
                    >
                      <ExternalLink size={12} aria-hidden="true" /> Open
                    </button>
                    {again && (
                      <button
                        type="button"
                        onClick={() =>
                          void stop().then(() => run({ ...again, install: undefined }))
                        }
                      >
                        <RotateCw size={12} aria-hidden="true" /> Restart
                      </button>
                    )}
                  </>
                )}
                {live && info && (
                  <button type="button" onClick={() => void stop()}>
                    <Square size={12} aria-hidden="true" /> Stop
                  </button>
                )}
                {state === "failed" && again && (
                  <>
                    {again.install && (
                      <button
                        type="button"
                        className="run-app-primary"
                        onClick={() => void run(again, { install: true })}
                      >
                        Install and run
                      </button>
                    )}
                    <button
                      type="button"
                      className={again.install ? undefined : "run-app-primary"}
                      onClick={() => void run(again)}
                    >
                      <RotateCw size={12} aria-hidden="true" /> Run again
                    </button>
                  </>
                )}
                {state === "failed" && askable && (
                  <button type="button" onClick={() => void ask()}>
                    <Wrench size={12} aria-hidden="true" /> Ask the agent to fix it
                  </button>
                )}
              </div>
              {state === "failed" && apps.filter((app) => app !== again).map(choice)}
            </>
          )}
        </div>
      )}
    </div>
  );
}
