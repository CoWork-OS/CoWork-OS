import { useState } from "react";
import { Bookmark, X } from "lucide-react";
import type { ComposerDraft } from "../../../shared/composer-drafts";
import { ConfirmDialog } from "../ConfirmDialog";
import { describeKeptDraft } from "./kept-draft";
import "./kept-draft.css";

/** The line above the message box while a message is set aside. */
export function KeptDraftLine({
  draft,
  swaps,
  keys,
  onBringBack,
  onDiscard,
}: {
  draft: Pick<ComposerDraft, "text" | "attachments" | "quotedAssistantMessage">;
  /** The box holds a message too, which takes the kept one's place. */
  swaps: boolean;
  keys: string;
  onBringBack(): void;
  onDiscard(): void;
}) {
  const { text, files } = describeKeptDraft(draft);
  const [asking, setAsking] = useState(false);
  const action = swaps ? "Swap" : "Bring back";
  return (
    <div className="kept-draft" role="group" aria-label="Draft kept for later">
      <Bookmark size={14} aria-hidden="true" />
      <span className="kept-draft-text" title={draft.text || undefined}>
        {text}
      </span>
      {files && <span className="kept-draft-files">{files}</span>}
      <button
        type="button"
        className="kept-draft-action"
        onClick={onBringBack}
        title={
          swaps
            ? `Swap with the message you are writing (${keys})`
            : `Bring it back to the message box (${keys})`
        }
      >
        {action}
      </button>
      <button
        type="button"
        className="kept-draft-discard"
        onClick={() => setAsking(true)}
        title="Discard this draft"
        aria-label="Discard the kept draft"
      >
        <X size={14} aria-hidden="true" />
      </button>
      {asking && (
        <ConfirmDialog
          title="Discard the kept draft?"
          message={`“${text}” will be deleted${files ? `, with ${files}` : ""}.`}
          confirmLabel="Discard"
          danger
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            onDiscard();
          }}
        />
      )}
    </div>
  );
}

export function KeepDraftButton({ keys, onKeep }: { keys: string; onKeep(): void }) {
  return (
    <button
      type="button"
      className="voice-input-btn keep-draft-btn"
      onClick={onKeep}
      title={`Keep this draft for later (${keys})`}
      aria-label="Keep this draft for later"
    >
      <Bookmark size={16} aria-hidden="true" />
    </button>
  );
}
