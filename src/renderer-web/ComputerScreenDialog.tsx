import RFB from "@novnc/novnc";
import { X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ModalDialog } from "../renderer/components/ModalDialog";
import { useComputerView } from "../renderer/hooks/useComputerView";
import type { ComputerScreenRequest } from "../renderer/host/browser-computer-bridge";
import "./computer-screen-dialog.css";

/** A connection that lasted this long and then dropped is opened again by itself, once. */
const STABLE_MS = 3_000;

type Connection =
  | { state: "connecting" }
  | { state: "connected"; viewOnly: boolean }
  | { state: "failed"; message: string };

/** A computer's live screen: look only, until the person takes over. */
export function ComputerScreenDialog({
  request,
  onClose,
}: {
  request: ComputerScreenRequest;
  onClose: () => void;
}) {
  const titleId = useId();
  const screenRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("Computer");
  const [connection, setConnection] = useState<Connection>({ state: "connecting" });
  const [attempt, setAttempt] = useState(0);
  const { state: view, busy, error, takeOver, handBack } = useComputerView(request.taskId);
  const held = view?.status === "held";
  // Who has control decides what the screen's connection may do, so a change opens a new one.
  const known = view !== null;

  useEffect(() => {
    const target = screenRef.current;
    if (!target || !known) return;
    let current = true;
    let rfb: RFB | null = null;
    let connectedAt = 0;
    setConnection({ state: "connecting" });
    const fail = (message: string) => {
      if (current) setConnection({ state: "failed", message });
    };
    void request
      .connect()
      .then((screen) => {
        if (!current) {
          screen.socket.close();
          return;
        }
        setName(screen.name);
        rfb = new RFB(target, screen.socket, {
          credentials: { password: screen.password },
        } as never);
        rfb.viewOnly = screen.viewOnly;
        rfb.scaleViewport = true;
        rfb.background = "transparent";
        rfb.addEventListener("connect", () => {
          if (!current) return;
          connectedAt = Date.now();
          setConnection({ state: "connected", viewOnly: screen.viewOnly });
          if (!screen.viewOnly) rfb?.focus();
        });
        rfb.addEventListener("securityfailure", () => fail("This screen refused the connection."));
        rfb.addEventListener("disconnect", () => {
          rfb = null;
          if (!current) return;
          if (connectedAt && Date.now() - connectedAt > STABLE_MS) setAttempt((count) => count + 1);
          else fail("The screen disconnected.");
        });
      })
      .catch((cause: unknown) =>
        fail(cause instanceof Error ? cause.message : "Could not open this screen."),
      );
    return () => {
      current = false;
      rfb?.disconnect();
      target.replaceChildren();
    };
  }, [request, attempt, held, known]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const controlling = connection.state === "connected" && !connection.viewOnly;

  return createPortal(
    <div className="computer-screen-overlay" role="presentation" onMouseDown={onClose}>
      <ModalDialog
        className="computer-screen-dialog"
        aria-labelledby={titleId}
        onClose={onClose}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <h2 id={titleId}>{name}</h2>
          <span role="status">
            {held ? "You have control. The agent is paused." : "Watching. Take over to use it."}
          </span>
          <button
            type="button"
            className="computer-screen-button"
            disabled={busy || !known}
            onClick={() => void (held ? handBack() : takeOver())}
          >
            {held ? "Hand back" : "Take over"}
          </button>
          <button
            type="button"
            className="computer-screen-close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </header>
        <div className={`computer-screen-view${controlling ? " is-controlling" : ""}`}>
          <div ref={screenRef} className="computer-screen-canvas" />
          {connection.state !== "connected" ? (
            <div className="computer-screen-message" role="status">
              <p>{connection.state === "failed" ? connection.message : "Opening the screen…"}</p>
              {connection.state === "failed" ? (
                <button type="button" className="computer-screen-button" onClick={retry}>
                  Try again
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
        {error ? <p className="computer-screen-error">{error}</p> : null}
      </ModalDialog>
    </div>,
    document.body,
  );
}
