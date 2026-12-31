import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DesktopHandoffReceipt } from "../../../shared/session-handoff-receive";
import { isBrowserHost } from "../../host/browser-capabilities";
import { HandoffScope } from "./SessionHandoffReceive";

/** A marker is a hint to look up a local receipt. Pasted or forked text alone is never proof. */
export function HandoffOpening({
  taskId,
  message,
  children,
}: {
  taskId?: string;
  message: string;
  children: ReactNode;
}) {
  const [delivery, setDelivery] = useState<DesktopHandoffReceipt>();
  const dialog = useRef<HTMLDialogElement>(null);
  const marker = /^BEGIN HANDOFF PACKAGE [a-f0-9]{12} \(/m.test(message);
  useEffect(() => {
    if (!marker || !taskId || isBrowserHost() || !window.electronAPI?.receiveSessionHandoff) return;
    let active = true;
    void window.electronAPI
      .receiveSessionHandoff({ action: "receipt", taskId })
      .then((response) => {
        if (active && response.state === "received" && response.receipt.taskId === taskId)
          setDelivery(response);
      })
      .catch(() => {
        /* Keep the original bubble when receipt lookup is unavailable. */
      });
    return () => {
      active = false;
    };
  }, [marker, taskId]);

  if (
    !delivery ||
    !marker ||
    delivery.receipt.taskId !== taskId ||
    !message.includes("\nPackage " + delivery.packageId + ",")
  )
    return children;
  const { checkout, destination, files } = delivery.review;
  const count = checkout?.files.length ?? files.length;
  return (
    <div className="handoff-opening">
      <strong>
        {checkout ? (
          <>
            <bdi>{checkout.branch}</bdi> → <bdi>{checkout.targetBranch}</bdi>
          </>
        ) : (
          "Session handoff"
        )}{" "}
        · {count} {count === 1 ? "file" : "files"}
      </strong>
      <p>
        Source unverified. Local agent v{destination.agentVersion} uses environment revision{" "}
        {destination.environmentRevision}. Rerun checks and review approvals here.
      </p>
      {delivery.skipped.length > 0 && (
        <p>{delivery.skipped.length} skipped. See the receipt for details.</p>
      )}
      <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        View receipt and original message
      </button>
      {createPortal(
        <dialog className="handoff-receive" ref={dialog} aria-label="Handoff details">
          <header>
            <h2>Handoff details</h2>
            <button type="button" onClick={() => dialog.current?.close()}>
              Close
            </button>
          </header>
          <HandoffScope summary={delivery} />
          <details>
            <summary>Original message</summary>
            <pre tabIndex={0}>{message}</pre>
          </details>
        </dialog>,
        document.body,
      )}
    </div>
  );
}
