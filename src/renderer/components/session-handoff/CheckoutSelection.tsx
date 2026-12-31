import { useState } from "react";
import type { HandoffCheckoutPreview, SessionHandoffExportResult } from "../../../shared/types";
import { hasHostMethod } from "../../host/browser-capabilities";

export function CheckoutSelection({
  taskId,
  onSaved,
}: {
  taskId: string;
  onSaved: (result: SessionHandoffExportResult) => void;
}) {
  const [names, setNames] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<HandoffCheckoutPreview>();
  if (!hasHostMethod("previewHandoffCheckout") || !window.electronAPI?.previewHandoffCheckout)
    return null;
  const paths = names
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  async function review() {
    setBusy(true);
    setError("");
    try {
      if (!preview) {
        setPreview(await window.electronAPI.previewHandoffCheckout({ taskId, paths }));
      } else {
        const result = await window.electronAPI.exportSessionHandoff({
          taskId,
          checkoutSelection: { paths, revision: preview.revision },
        });
        if (!result.checkout || result.sourceTaskId !== taskId)
          throw new Error("The session changed. Review the files again.");
        onSaved(result);
      }
    } catch (reason) {
      setPreview(undefined);
      const message = reason instanceof Error ? reason.message : "Could not review the changes.";
      setError(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ""));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="handoff-checkout">
      <summary>Include selected code changes</summary>
      <p>
        Save a separate package with the session and selected edits. Collapse this section to return
        to the original package and its artifact copies.
      </p>
      <label>
        Tracked files, one path per line
        <textarea
          rows={2}
          placeholder={"src/app.tsx\nsrc/app.css"}
          disabled={busy}
          value={names}
          spellCheck={false}
          onChange={(event) => {
            setNames(event.target.value);
            setPreview(undefined);
            setError("");
          }}
        />
      </label>
      <p>
        Review up to eight tracked text files, 64 KiB each. Changes include commits and uncommitted
        edits on disk.
      </p>
      {paths.length > 8 && <p role="alert">Choose eight files or fewer.</p>}
      {preview && (
        <>
          <p>
            <strong>{preview.branch}</strong> · base <code>{preview.base.slice(0, 10)}</code> → HEAD{" "}
            <code>{preview.head.slice(0, 10)}</code> and local edits
          </p>
          <pre aria-label="Selected changes" tabIndex={0}>
            {preview.diff}
          </pre>
          <p>
            Check for sensitive data before saving. Only the displayed replacements will travel.
          </p>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        type="button"
        disabled={busy || !paths.length || paths.length > 8}
        onClick={() => void review()}
      >
        {busy ? "Checking…" : preview ? "Save with selected changes" : "Review changes"}
      </button>
    </details>
  );
}
