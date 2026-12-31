import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PackageOpen } from "lucide-react";
import type {
  DesktopHandoffReceipt,
  DesktopHandoffReview,
  HandoffInbox,
  ReceiveHandoffRequest,
} from "../../../shared/session-handoff-receive";
import type { ManagedAgent, ManagedEnvironment } from "../../../shared/types";
import { isBrowserHost } from "../../host/browser-capabilities";
import "./session-handoff-receive.css";

type Props = { onOpenTask: (taskId: string) => void };
type Summary = DesktopHandoffReview | DesktopHandoffReceipt;

export function SessionHandoffReceive({ onOpenTask }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (
    typeof window === "undefined" ||
    isBrowserHost() ||
    !window.electronAPI?.receiveSessionHandoff
  )
    return null;
  return (
    <>
      <button
        ref={trigger}
        className="handoff-receive-trigger"
        type="button"
        aria-haspopup="dialog"
        title="Review a package copied to this computer"
        onClick={() => setOpen(true)}
      >
        <PackageOpen size={15} aria-hidden="true" /> Receive handoff
      </button>
      {open &&
        createPortal(
          <ReceiveDialog
            onOpenTask={onOpenTask}
            close={() => {
              setOpen(false);
              trigger.current?.focus();
            }}
          />,
          document.body,
        )}
    </>
  );
}

function errorMessage(reason: unknown) {
  const text = reason instanceof Error ? reason.message : "The package could not be reviewed.";
  return text
    .replace(/^Error invoking remote method '[^']+': (?:\w+Error|Error): /, "")
    .replaceAll("Run a new dry run", "Review the package again")
    .replaceAll("run a new dry run", "review the package again");
}

function ReceiveDialog({ onOpenTask, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [agents, setAgents] = useState<ManagedAgent[]>([]);
  const [environments, setEnvironments] = useState<ManagedEnvironment[]>([]);
  const [environmentId, setEnvironment] = useState("");
  const [agentId, setAgent] = useState("");
  const [packageId, setPackage] = useState("");
  const [inbox, setInbox] = useState<HandoffInbox>();
  const [summary, setSummary] = useState<Summary>();
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [approved, setApproved] = useState(false);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    let live = true;
    void Promise.all([
      window.electronAPI.listManagedEnvironments({ status: "active", limit: 250 }),
      window.electronAPI.listManagedAgents({ limit: 250 }),
    ])
      .then(([choices, people]) => {
        if (!live) return;
        setEnvironments(
          choices.filter((choice) => choice.kind === "cowork_local" && choice.status === "active"),
        );
        setAgents(people.filter((agent) => ["active", "draft"].includes(agent.status)));
      })
      .catch((e) => {
        if (live) setNotice(errorMessage(e));
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
      node.close();
    };
  }, []);

  useEffect(() => {
    title.current?.focus();
    dialog.current?.scrollTo(0, 0);
    setApproved(false);
    setExpired(false);
    if (summary?.state === "review") {
      const timeout = window.setTimeout(
        () => setExpired(true),
        Math.max(0, summary.expiresAt - Date.now()),
      );
      return () => window.clearTimeout(timeout);
    }
  }, [summary]);

  function dismiss() {
    dialog.current?.close();
    close();
  }

  async function send(request: ReceiveHandoffRequest) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const result = await window.electronAPI.receiveSessionHandoff(request);
      if (result.state === "inbox") {
        setInbox(result);
        setPackage(result.packages.length === 1 ? result.packages[0] : "");
      } else if (result.state === "canceled") {
        setSummary(undefined);
        setNotice("Canceled. Nothing was imported.");
      } else setSummary(result);
    } catch (reason) {
      setNotice(errorMessage(reason));
      setSummary(undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      className="handoff-receive"
      ref={dialog}
      aria-labelledby="receive-handoff-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy || summary?.state !== "review") dismiss();
      }}
    >
      <header>
        <h2 tabIndex={-1} ref={title} id="receive-handoff-title">
          {summary?.state === "received"
            ? "Handoff receipt"
            : summary
              ? "Review handoff"
              : "Receive handoff"}
        </h2>
        <button type="button" onClick={dismiss} disabled={busy && summary?.state === "review"}>
          Close
        </button>
      </header>
      {!summary && (
        <>
          <p>
            Continue on this computer using a folder exported from Work. Nothing runs until you
            confirm.
          </p>
          {!busy && !notice && (!environments.length || !agents.length) && (
            <p role="status">
              Set up a local environment and a managed agent in Agents before receiving a handoff.
            </p>
          )}
          <label>
            Destination environment
            <select
              disabled={busy}
              value={environmentId}
              onChange={(event) => {
                const id = event.target.value;
                setEnvironment(id);
                setInbox(undefined);
                setPackage("");
                setNotice("");
                if (id) void send({ action: "inbox", environmentId: id });
              }}
            >
              <option value="">Choose an environment on this computer</option>
              {environments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} · revision {e.revision}
                </option>
              ))}
            </select>
          </label>
          {environmentId && (
            <section>
              {inbox && (
                <>
                  <p>
                    Copy the entire <code>handoff-…</code> folder here, then refresh. Create this
                    folder if needed.
                  </p>
                  <code dir="ltr" className="handoff-inbox-path">
                    {inbox.path}
                  </code>
                </>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void send({ action: "inbox", environmentId })}
              >
                Refresh packages
              </button>
              {inbox && (
                <span role="status">
                  {" "}
                  {inbox.packages.length} found
                  {inbox.truncated ? " · move older packages out of this folder to see more" : ""}
                </span>
              )}
              {!!inbox?.receipts.length && (
                <details className="handoff-recent">
                  <summary>Recent receipts in this workspace · {inbox.receipts.length}</summary>
                  {inbox.receipts.map((item) => (
                    <button
                      key={item.receipt.sessionId}
                      type="button"
                      disabled={busy}
                      onClick={() => setSummary(item)}
                    >
                      <strong>
                        {item.review.checkout?.targetBranch || "Session"} ·{" "}
                        {new Date(item.receipt.recordedAt).toLocaleString()}
                      </strong>
                      <code>{item.packageId}</code>
                    </button>
                  ))}
                </details>
              )}
            </section>
          )}
          {!!inbox?.packages.length && (
            <label>
              Package
              <select
                value={packageId}
                disabled={busy}
                onChange={(event) => setPackage(event.target.value)}
              >
                <option value="">Choose the folder from the source</option>
                {inbox.packages.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Agent on this computer
            <select
              disabled={busy}
              value={agentId}
              onChange={(event) => setAgent(event.target.value)}
            >
              <option value="">Choose a local agent</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · v{a.currentVersion}
                  {a.status === "draft" ? " · draft" : ""}
                </option>
              ))}
            </select>
          </label>
          <p>
            For code changes, choose a solo agent and a clean linked worktree at the source base
            commit.
          </p>
          {notice && <p role="alert">{notice}</p>}
          <footer>
            <button
              type="button"
              className="primary"
              disabled={busy || !agentId || !packageId || !environmentId}
              onClick={() => void send({ action: "review", environmentId, agentId, packageId })}
            >
              Review package
            </button>
          </footer>
        </>
      )}
      {summary && <HandoffScope summary={summary} />}
      {summary?.state === "review" && (
        <>
          <p>
            The configured model will receive the session context. Existing access on this computer
            applies. Prior approvals and test results do not carry over.
          </p>
          <label className="handoff-consent">
            <input
              type="checkbox"
              checked={approved}
              disabled={busy || expired}
              onChange={(event) => setApproved(event.target.checked)}
            />
            I trust this source and compared the checksum with the original package.
          </label>
          {expired && <p role="alert">This review expired. Go back to review the package again.</p>}
          <footer>
            <button type="button" disabled={busy} onClick={() => setSummary(undefined)}>
              Back
            </button>
            <button
              type="button"
              className="primary"
              disabled={!approved || expired || busy}
              onClick={() =>
                void send({
                  action: "accept",
                  approved: true,
                  reviewId: summary.reviewId,
                  reviewDigest: summary.review.reviewDigest,
                })
              }
            >
              Receive and start
            </button>
          </footer>
        </>
      )}
      {summary?.state === "received" && (
        <ReceiptActions
          summary={summary}
          onOpenTask={(taskId) => {
            dismiss();
            onOpenTask(taskId);
          }}
        />
      )}
      {busy && <p role="status">Checking destination…</p>}
    </dialog>
  );
}

export function HandoffScope({ summary }: { summary: Summary }) {
  const { review, packageId, skipped } = summary;
  const { checkout, destination } = review;
  return (
    <>
      {summary.state === "review" ? (
        <>
          <h3>
            <bdi>{summary.sourceTitle}</bdi>
          </h3>
          <p>Source unverified · Exported {new Date(summary.sourceTimestamp).toLocaleString()}</p>
          <section>
            <strong>
              {summary.environmentName} · revision {destination.environmentRevision}
            </strong>
            <code dir="ltr">{summary.workspacePath}</code>
            <span>
              {summary.agentName} v{destination.agentVersion} · {summary.accessLabel}
            </span>
          </section>
        </>
      ) : (
        <>
          <h3>{summary.previous ? "Already received here" : "Received on this computer"}</h3>
          <p>
            {new Date(summary.receipt.recordedAt).toLocaleString()} ·{" "}
            {summary.receipt.status === "partial"
              ? "Some files skipped"
              : "All selected files received"}
          </p>
          <p>
            This receipt confirms delivery. Keep the original until the checksum matches, then rerun
            tests and review approvals here.
          </p>
        </>
      )}
      {checkout && (
        <>
          <h3>
            <bdi>{checkout.branch}</bdi> → <bdi>{checkout.targetBranch}</bdi>
          </h3>
          <p>Selected changes arrive as local edits. Commit history stays on the source.</p>
          <code>Base · {checkout.base}</code>
          <code>Source head · {checkout.head}</code>
          <ul>
            {checkout.files.map((file) => (
              <li key={file.path}>
                {file.path} · {file.size} bytes
              </li>
            ))}
          </ul>
          {summary.state === "review" && (
            <pre tabIndex={0} aria-label="Changes on destination">
              {summary.checkoutDiff}
            </pre>
          )}
        </>
      )}
      {!checkout &&
        (review.files.length ? (
          <>
            <h3>Text documents</h3>
            <ul>
              {review.files.map((file) => (
                <li key={file.path}>
                  <bdi>{file.path}</bdi> · {file.alreadyPresent ? "Already present" : "New"} ·{" "}
                  {file.size} bytes
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>Session context only. No new files.</p>
        ))}
      {skipped.length > 0 && (
        <details open>
          <summary>Skipped files · {skipped.length}</summary>
          <ul>
            {skipped.map((reason, i) => (
              <li key={i}>
                <bdi>{reason}</bdi>
              </li>
            ))}
          </ul>
        </details>
      )}
      {summary.state === "review" && (
        <details>
          <summary>Session context for the agent</summary>
          <pre tabIndex={0}>{summary.context}</pre>
        </details>
      )}
      <section>
        <strong>Manifest SHA-256</strong>
        <code className="handoff-manifest-checksum">{review.manifestChecksum}</code>
        <details>
          <summary>Package and review details</summary>
          <code>{packageId}</code>
          <code>Review · {review.reviewDigest}</code>
          <code>Workspace · {destination.workspaceId}</code>
          <code>
            Environment · {destination.environmentId} · revision {destination.environmentRevision}
          </code>
          <code>
            Agent · {destination.agentId} · v{destination.agentVersion}
          </code>
          {summary.state === "received" && <code>Session · {summary.receipt.sessionId}</code>}
        </details>
      </section>
    </>
  );
}

function ReceiptActions({ summary, onOpenTask }: Props & { summary: DesktopHandoffReceipt }) {
  const [note, setNote] = useState("");
  return (
    <>
      <footer>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(
                JSON.stringify({ packageId: summary.packageId, ...summary.receipt }, null, 2),
              );
              setNote("Receipt copied.");
            } catch {
              setNote("Select the details above and copy them manually.");
            }
          }}
        >
          Copy receipt
        </button>
        <button
          type="button"
          className="primary"
          onClick={() => onOpenTask(summary.receipt.taskId)}
        >
          Open session
        </button>
      </footer>
      {note && <p role="status">{note}</p>}
    </>
  );
}
