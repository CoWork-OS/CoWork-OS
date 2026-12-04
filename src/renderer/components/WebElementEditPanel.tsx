import { useEffect, useRef, useState } from "react";
import { buildElementContextLines, type PickedWebElement } from "../../shared/web-element-picker";

interface WebElementEditPanelProps {
  /** The file's path in the workspace, as named in the message. */
  fileName: string;
  element: PickedWebElement;
  /** Set when the preview is a built page: where to make the change instead. */
  builtPageNote?: string;
  sending: boolean;
  error: string;
  onSend: (request: string) => void;
  onPickAgain: () => void;
  onCancel: () => void;
}

/** After picking an element in a web page preview: say what should change, then send it. */
export function WebElementEditPanel({
  fileName,
  element,
  builtPageNote,
  sending,
  error,
  onSend,
  onPickAgain,
  onCancel,
}: WebElementEditPanelProps) {
  const [request, setRequest] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    // A new element starts a new request.
    setRequest("");
    inputRef.current?.focus();
  }, [element]);
  const canSend = request.trim().length > 0 && !sending;
  const label = element.text ? `“${element.text.slice(0, 80)}”` : element.selector;

  return (
    <div className="web-element-edit-panel" role="dialog" aria-label="Change this element">
      <div className="web-element-edit-target">
        <code className="web-element-edit-tag">{`<${element.tag}>`}</code>
        <span className="web-element-edit-label" title={element.selector}>
          {label}
        </span>
        <button type="button" className="web-element-edit-link" onClick={onPickAgain}>
          Pick another
        </button>
      </div>
      <textarea
        ref={inputRef}
        className="web-element-edit-input"
        value={request}
        placeholder="What should change here?"
        aria-label="What should change here?"
        rows={2}
        onChange={(event) => setRequest(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (canSend) onSend(request);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
      />
      <details className="web-element-edit-context">
        <summary>Sent with your request</summary>
        <pre>{buildElementContextLines(fileName, element, builtPageNote).join("\n")}</pre>
      </details>
      {error && (
        <div className="web-element-edit-error" role="alert">
          {error}
        </div>
      )}
      <div className="web-element-edit-actions">
        <button type="button" className="web-element-edit-cancel" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="web-element-edit-send"
          disabled={!canSend}
          onClick={() => onSend(request)}
        >
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}
