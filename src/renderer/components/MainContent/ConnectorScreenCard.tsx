import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { AppWindow, RotateCw } from "lucide-react";
import {
  CONNECTOR_SCREEN_LIMITS,
  type ConnectorScreenCallOutcome,
  type ConnectorScreenToolResult,
  type ConnectorScreenView,
} from "../../../shared/connector-screens";
import { toSurfaceActionRequest } from "../../../shared/answer-surfaces/actions";
import { hasHostMethods } from "../../host/browser-capabilities";
import { useLiveFrameSlot } from "../../hooks/useLiveFrameSlot";
import {
  CONNECTOR_SCREEN_HEIGHT,
  ConnectorScreenBridge,
} from "../../utils/connector-screen-bridge";
import { connectorScreenStyles, connectorScreenTheme } from "../../utils/connector-screen-theme";
import { userJustClickedInside } from "../../utils/frame-activation";
import {
  SURFACE_ACTION_CONFIRM_DELAY_MS,
  useSurfaceActions,
} from "../AnswerSurface/SurfaceActions";
import "./connector-screen.css";

/** Questions the person declined, after which this showing of the screen can't ask again. */
const MAX_DECLINED = 3;
/** Quiet time after a dialog the page asked for, so it cannot chain them under a click. */
const COOLDOWN_MS = 1500;
/** How long a page may take to save itself before it is put away. */
const TEARDOWN_MS = 500;
/** A page that never says it is ready is shown as it is after this. */
const READY_TIMEOUT_MS = 8000;

/** Heights the pages settled on, so one that comes back does not jump. */
const lastHeights = new Map<string, number>();

type Question = {
  requestId: string;
  title: string;
  preview?: { label: string; text: string };
  decide: (allowed: boolean) => void;
};

function reachLabel(view: ConnectorScreenView): string {
  if (view.hosts.length === 0) return "No internet access";
  const [first, ...rest] = view.hosts;
  return rest.length === 0 ? `Can reach ${first}` : `Can reach ${first} and ${rest.length} more`;
}

function reachDetail(view: ConnectorScreenView): string {
  return [
    view.hosts.length > 0
      ? `This screen can reach: ${view.hosts.join(", ")}`
      : "This screen runs in a sandbox without internet access",
    ...(view.blockedHosts.length > 0 ? [`Blocked: ${view.blockedHosts.join(", ")}`] : []),
  ].join("\n");
}

/** The question for a call the screen wants to make, drawn by the app under the frame. */
function ScreenQuestion({ question }: { question: Question }) {
  const [armed, setArmed] = useState(false);
  const titleId = useId();
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), SURFACE_ACTION_CONFIRM_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="connector-screen-question" role="group" aria-labelledby={titleId}>
      <p id={titleId} className="connector-screen-question-title">
        {question.title}
      </p>
      {question.preview && (
        <pre className="connector-screen-question-preview" aria-label={question.preview.label}>
          {question.preview.text}
        </pre>
      )}
      <div className="connector-screen-question-actions">
        <button type="button" onClick={() => question.decide(false)}>
          Don't allow
        </button>
        <button
          type="button"
          className="connector-screen-allow"
          disabled={!armed}
          onClick={() => question.decide(true)}
        >
          Allow once
        </button>
      </div>
    </div>
  );
}

/** The live page: a sandboxed frame, its bridge, and the questions its calls lead to. */
function ScreenFrame({
  taskId,
  view,
  leaving,
  onLeft,
  children,
}: {
  taskId: string;
  view: ConnectorScreenView;
  /** The card wants the frame gone; the page may save first. */
  leaving: boolean;
  onLeft: () => void;
  /** The app's line about the screen, between the frame and a question. */
  children: ReactNode;
}) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState<number>(
    lastHeights.get(view.id) ?? CONNECTOR_SCREEN_HEIGHT.initial,
  );
  const [ready, setReady] = useState(false);
  const [theme, setTheme] = useState(connectorScreenTheme);
  const [questions, setQuestions] = useState<Question[]>([]);
  const questionsRef = useRef<Question[]>([]);
  questionsRef.current = questions;
  const surfaceActions = useSurfaceActions();
  const surfaceActionsRef = useRef(surfaceActions);
  surfaceActionsRef.current = surfaceActions;
  const guardRef = useRef({ dialogOpen: false, declined: 0, quietUntil: 0 });

  const settle = useCallback(
    async (outcome: ConnectorScreenCallOutcome): Promise<ConnectorScreenToolResult> => {
      if (outcome.status === "done") return outcome.result;
      if (outcome.status === "refused") throw new Error(outcome.message);
      const { requestId, title, preview } = outcome;
      const allowed = await new Promise<boolean>((resolve) => {
        // Main gives up a little later, so the question never outlives its answer.
        const timer = setTimeout(
          () => decide(false),
          CONNECTOR_SCREEN_LIMITS.answerWithinMs - 5000,
        );
        const decide = (answer: boolean) => {
          clearTimeout(timer);
          setQuestions((open) => open.filter((entry) => entry.requestId !== requestId));
          resolve(answer);
        };
        setQuestions((open) => [
          ...open,
          { requestId, title, ...(preview ? { preview } : {}), decide },
        ]);
      });
      if (!allowed) guardRef.current.declined += 1;
      const next = await window.electronAPI.answerConnectorScreenCall?.({
        taskId,
        screenId: view.id,
        requestId,
        allowed,
      });
      return settle(next ?? { status: "refused", message: "This screen can't make calls here." });
    },
    [taskId, view.id],
  );

  const bridge = useMemo(() => {
    const clicked = () =>
      guardRef.current.declined < MAX_DECLINED && userJustClickedInside(frameRef.current);
    // One dialog at a time, only right after a real click in this frame.
    const confirm = async (action: { prompt: string } | { open: string }): Promise<boolean> => {
      const guard = guardRef.current;
      const request = toSurfaceActionRequest(action);
      const ask = surfaceActionsRef.current;
      if (!request) throw new Error("That is too long, or not a public https link.");
      if (!ask || guard.dialogOpen || Date.now() < guard.quietUntil || !clicked()) return false;
      guard.dialogOpen = true;
      const ok = await ask(request, "connector_screen");
      guard.dialogOpen = false;
      guard.quietUntil = Date.now() + COOLDOWN_MS;
      if (!ok) guard.declined += 1;
      return ok;
    };
    const screen = { taskId, screenId: view.id };
    const api = window.electronAPI;
    return new ConnectorScreenBridge(() => frameRef.current?.contentWindow, view, {
      onReady: () => setReady(true),
      onResize: (next) => {
        // A page can't move the question's buttons under the pointer.
        if (questionsRef.current.length > 0) return;
        lastHeights.set(view.id, next);
        setHeight(next);
      },
      hostContext: () => ({
        ...connectorScreenStyles(),
        locale: navigator.language,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        containerDimensions: {
          width: frameRef.current?.clientWidth ?? 0,
          maxHeight: CONNECTOR_SCREEN_HEIGHT.max,
        },
      }),
      callTool: async (name, args) => {
        const outcome = await api.callConnectorScreenTool?.({
          ...screen,
          name,
          arguments: args,
          clicked: clicked(),
        });
        return settle(outcome ?? { status: "refused", message: "Calls are not available here." });
      },
      listTools: async () => (await api.listConnectorScreenTools?.(screen)) ?? [],
      saveViewState: async (state) =>
        (await api.saveConnectorScreenViewState?.({ ...screen, state })) ?? false,
      saveModelContext: async (report) =>
        (await api.saveConnectorScreenModelContext?.({ ...screen, ...report })) ?? false,
      sendMessage: (text) => confirm({ prompt: text }),
      openLink: (url) => confirm({ open: url }),
    });
  }, [settle, taskId, view]);

  useEffect(() => {
    const listener = (event: MessageEvent) => bridge.handle(event);
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [bridge]);

  // A question nobody can answer any more is a no.
  useEffect(
    () => () => {
      for (const question of questionsRef.current) question.decide(false);
    },
    [bridge],
  );

  useEffect(() => {
    if (!leaving) return;
    let current = true;
    void bridge.teardown(TEARDOWN_MS).then(() => {
      if (current) onLeft();
    });
    return () => {
      current = false;
    };
  }, [bridge, leaving, onLeft]);

  useEffect(() => {
    const timer = setTimeout(() => setReady(true), READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setTheme(connectorScreenTheme());
      bridge.contextChanged(connectorScreenStyles());
    });
    observer.observe(document.documentElement, { attributeFilter: ["class", "style"] });
    return () => observer.disconnect();
  }, [bridge]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame || typeof ResizeObserver === "undefined") return;
    let width = frame.clientWidth;
    const observer = new ResizeObserver(() => {
      if (frame.clientWidth === width || frame.clientWidth === 0) return;
      width = frame.clientWidth;
      bridge.contextChanged({
        containerDimensions: { width, maxHeight: CONNECTOR_SCREEN_HEIGHT.max },
      });
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [bridge]);

  return (
    <>
      <iframe
        ref={frameRef}
        className={`connector-screen-frame${view.prefersBorder === false ? "" : " bordered"}${
          ready ? "" : " loading"
        }`}
        src={view.url}
        // No allow-same-origin: the page has no origin, no storage and no way into the app.
        sandbox="allow-scripts allow-forms"
        referrerPolicy="no-referrer"
        title={`${view.title}, from ${view.serverName}`}
        // Chromium paints an opaque backdrop behind a frame whose color scheme differs from
        // its element's, so a page made for light only stays readable in the dark theme.
        style={{ height, colorScheme: theme }}
      />
      {children}
      {questions[0] && <ScreenQuestion key={questions[0].requestId} question={questions[0]} />}
    </>
  );
}

/**
 * A connector's interactive screen in the conversation (the MCP Apps standard). The frame and
 * everything in it belong to the connector; the line and the question under it are the app's.
 */
export function ConnectorScreenCard({
  taskId,
  screenId,
  serverName,
  title,
  superseded = false,
}: {
  taskId: string;
  screenId: string;
  serverName: string;
  title: string;
  superseded?: boolean;
}) {
  const available = hasHostMethods("loadConnectorScreen");
  const [opened, setOpened] = useState(false);
  const [view, setView] = useState<ConnectorScreenView | null>(null);
  const [failed, setFailed] = useState(false);
  /** Whether the connector answers now; null until something changed since the page was loaded. */
  const [connectedNow, setConnectedNow] = useState<boolean | null>(null);
  const [showing, setShowing] = useState(0);
  const [reloading, setReloading] = useState(false);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const folded = superseded && !opened;
  const slot = useLiveFrameSlot(available && !folded ? element : null);
  const wanted = available && !folded && slot.live && !reloading;

  useEffect(() => {
    if (!wanted || view) return;
    let current = true;
    setFailed(false);
    const load = window.electronAPI?.loadConnectorScreen;
    void Promise.resolve(load?.({ taskId, screenId }) ?? null)
      .catch(() => null)
      .then((next) => {
        if (!current) return;
        if (next) setView(next);
        else setFailed(true);
      });
    return () => {
      current = false;
    };
    // `showing` starts the load again after a reload.
  }, [screenId, showing, taskId, view, wanted]);

  // Connectors start after the window does, and can be turned on and off while a page shows.
  // Only the line follows: a new view would start the page again.
  useEffect(() => {
    if (!view?.own) return;
    let current = true;
    const check = () =>
      void Promise.resolve(window.electronAPI?.listConnectorScreenTools?.({ taskId, screenId }))
        .then((tools) => {
          if (current && tools) setConnectedNow(tools.length > 0);
        })
        .catch(() => undefined);
    if (!view.connected) check();
    const unsubscribe = window.electronAPI?.onMCPStatusChange?.(check);
    return () => {
      current = false;
      unsubscribe?.();
      setConnectedNow(null);
    };
  }, [screenId, taskId, view]);

  const onLeft = useCallback(() => {
    setView(null);
    setReloading(false);
    setShowing((count) => count + 1);
  }, []);

  const note = !available
    ? `${serverName} shows an interactive screen here in the desktop app`
    : failed
      ? `The screen from ${serverName} is no longer available`
      : null;
  const height = lastHeights.get(screenId) ?? CONNECTOR_SCREEN_HEIGHT.initial;

  // Drawn by the app, outside the frame, so a page can't pass as part of it.
  const line = (
    <div className="connector-screen-line">
      <span className="connector-screen-source">{serverName}</span>
      {view && (
        <span title={reachDetail(view)}>
          {(connectedNow ?? view.connected)
            ? reachLabel(view)
            : view.own
              ? "The connector is off, so buttons may not work"
              : "View only in this copy"}
        </span>
      )}
      <button
        type="button"
        className="connector-screen-reload"
        aria-label={`Reload the screen from ${serverName}`}
        title="Reload"
        disabled={!view}
        onClick={() => setReloading(true)}
      >
        <RotateCw size={12} aria-hidden="true" />
      </button>
    </div>
  );

  // One element for every state: its place on screen decides whether the page may run.
  return (
    <div
      className="connector-screen"
      ref={setElement}
      onPointerEnter={slot.live ? slot.activate : undefined}
    >
      {note ? (
        <div className="connector-screen-line">
          <AppWindow size={14} aria-hidden="true" />
          <span>{note}</span>
        </div>
      ) : folded ? (
        <button
          type="button"
          className="connector-screen-line connector-screen-open"
          onClick={() => setOpened(true)}
        >
          <AppWindow size={14} aria-hidden="true" />
          <span>
            {title} · {serverName}
          </span>
          <span className="connector-screen-open-label">Show</span>
        </button>
      ) : (
        <>
          {view ? (
            <ScreenFrame
              key={view.url}
              taskId={taskId}
              view={view}
              leaving={!wanted}
              onLeft={onLeft}
            >
              {line}
            </ScreenFrame>
          ) : slot.live ? (
            <div className="connector-screen-frame bordered loading" style={{ height }} />
          ) : (
            <button
              type="button"
              className="connector-screen-frame connector-screen-parked bordered"
              style={{ height }}
              onClick={slot.activate}
            >
              {title}
              <span>Paused to save memory. Click to load.</span>
            </button>
          )}
          {!view && line}
        </>
      )}
    </div>
  );
}
