import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PackageOpen } from "lucide-react";
import type { SessionHandoffExportResult } from "../../../shared/types";
import { hasHostMethod } from "../../host/browser-capabilities";
import { CheckoutSelection } from "./CheckoutSelection";
import "./session-handoff-export.css";

/** Preparing a local package never dispatches it to a host. */
export function SessionHandoffExport({
  taskId,
  title,
  className,
}: {
  taskId: string;
  title: string;
  className: string;
}) {
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<SessionHandoffExportResult | null>(null);
  const [error, setError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const preparing = useRef(false);
  const opened = Boolean(result || error);
  useEffect(() => {
    const element = dialog.current;
    if (!opened || !element) return;
    element.showModal();
    return () => element.close();
  }, [opened]);
  if (!hasHostMethod("exportSessionHandoff") || !window.electronAPI?.exportSessionHandoff)
    return null;
  async function prepare() {
    if (preparing.current) return;
    preparing.current = true;
    setExporting(true);
    setCopyStatus("");
    try {
      const prepared = await window.electronAPI.exportSessionHandoff({ taskId });
      if (prepared.sourceTaskId !== taskId)
        throw new Error("The session changed. Reopen it and try again.");
      setResult(prepared);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not prepare a local handoff package.",
      );
    } finally {
      preparing.current = false;
      setExporting(false);
    }
  }
  async function copyPath() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.packageDir);
      setCopyStatus("Folder path copied");
    } catch {
      setCopyStatus("Select the folder path above and copy it manually.");
    }
  }
  function close() {
    dialog.current?.close();
    trigger.current?.focus();
    setResult(null);
    setError("");
  }
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={className}
        onClick={() => void prepare()}
        disabled={exporting}
        title="Save a local package and inspect its contents before copying it to another computer"
      >
        <PackageOpen size={14} aria-hidden="true" />
        {exporting ? "Preparing…" : "Export handoff"}
      </button>
      {opened &&
        createPortal(
          <dialog
            ref={dialog}
            aria-labelledby="session-handoff-title"
            className="session-handoff-export"
            onCancel={(event) => {
              event.preventDefault();
              close();
            }}
          >
            <header>
              <h2 id="session-handoff-title">
                {error ? "Could not export handoff" : "Review handoff package"}
              </h2>
              <button type="button" onClick={close}>
                Close
              </button>
            </header>
            {error && <p role="alert">{error}</p>}
            {result && (
              <>
                <h3>{title}</h3>
                <p>
                  This computer keeps the original. The package is saved locally. Nothing has been
                  sent.
                </p>
                {result.checkout ? (
                  <section className="handoff-checkout" aria-label="Saved checkout changes">
                    <strong>Selected changes saved · {result.checkout.branch}</strong>
                    <p>Use a separate, clean linked worktree at this base on the other computer.</p>
                    <code>{result.checkout.base}</code>
                    <ul>
                      {result.checkout.files.map((file) => (
                        <li key={file.path}>{file.path}</li>
                      ))}
                    </ul>
                    <p>The destination receives local edits. Commit history stays here.</p>
                  </section>
                ) : (
                  result.canSelectCheckout && (
                    <CheckoutSelection
                      key={result.sourceTaskId}
                      taskId={result.sourceTaskId}
                      onSaved={(saved) => {
                        if (dialog.current?.open) {
                          setCopyStatus("");
                          setResult(saved);
                          dialog.current.scrollTop = 0;
                        }
                      }}
                    />
                  )
                )}
                <div className="session-handoff-current">
                  <div className="session-handoff-folder">
                    <code dir="ltr">{result.packageDir}</code>
                    <button type="button" onClick={() => void copyPath()}>
                      Copy folder path
                    </button>
                    <span role="status">{copyStatus}</span>
                  </div>
                  <h3>Included files · {result.files.length + 1}</h3>
                  <ul>
                    <li>
                      <details>
                        <summary>manifest.json · session record</summary>
                        <p>
                          Goal, decisions, pending requests and recent activity. Review the text
                          before sharing.
                        </p>
                      </details>
                      <code>Manifest SHA-256 · {result.manifestChecksum}</code>
                    </li>
                    {result.files.map((file) => (
                      <li key={file.path}>
                        <details>
                          <summary>
                            <bdi dir="ltr">artifacts/{file.path}</bdi> ·{" "}
                            {file.size.toLocaleString()} bytes
                          </summary>
                          <code>SHA-256 · {file.sha256}</code>
                        </details>
                      </li>
                    ))}
                  </ul>
                  {result.warnings.length > 0 && (
                    <details open>
                      <summary>Export notes · {result.warnings.length}</summary>
                      <ul>
                        {result.warnings.map((warning, index) => (
                          <li key={index}>{warning}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {!result.checkout && (
                    <p>
                      Only recorded files travel with the session. Your Git history and permissions
                      stay here.
                    </p>
                  )}
                  <h3>On the other computer</h3>
                  <ol>
                    <li>
                      Copy this folder into <code>.cowork/handoffs/</code> in the destination
                      workspace.
                    </li>
                    <li>
                      Open <strong>Work → Receive handoff</strong>. Choose the destination
                      environment and agent. Review the files and compare the checksum above.
                    </li>
                    <li>
                      Confirm once to start a new session. Keep the original until the receipt
                      matches, then rerun checks on the receiving computer.
                    </li>
                  </ol>
                  <details>
                    <summary>
                      Command line alternative · <code>--dry-run</code>
                    </summary>
                    <ol>
                      <li>
                        Preview the destination files and check the manifest checksum.
                        <code className="session-handoff-command">
                          cowork handoff import .cowork/handoffs/{result.packageId}{" "}
                          <span>--environment ENVIRONMENT_ID</span> <span>--agent AGENT_ID</span>{" "}
                          <span>--dry-run</span>
                        </code>
                      </li>
                      <li>
                        Replace <code>--dry-run</code> with <code>--expect-review DIGEST</code> from
                        the preview.{" "}
                        {result.checkout && (
                          <>
                            Confirm the destination branch with <code>--apply-checkout BRANCH</code>
                            .{" "}
                          </>
                        )}
                      </li>
                    </ol>
                  </details>
                </div>
              </>
            )}
          </dialog>,
          document.body,
        )}
    </>
  );
}
