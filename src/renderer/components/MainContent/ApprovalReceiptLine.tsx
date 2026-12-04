import { useId, useState } from "react";
import { Check, ChevronRight, X } from "lucide-react";
import type { ApprovalReceipt } from "../../utils/approval-receipts";
import "./approval-receipt.css";

/**
 * An answered approval, folded to one line: the decision and what it was about. Opening it
 * shows the request as it was asked, so nothing the person agreed to is lost from the record.
 */
export function ApprovalReceiptLine({ receipt }: { receipt: ApprovalReceipt }) {
  const [open, setOpen] = useState(false);
  const detailId = `approval-receipt-${useId().replace(/:/g, "")}`;
  const hasDetail = Boolean(receipt.detail || receipt.preview || receipt.reply);
  const Glyph = receipt.outcome === "approved" ? Check : X;

  const line = (
    <>
      <span className="approval-receipt-glyph" aria-hidden="true">
        <Glyph size={11} strokeWidth={2.5} />
      </span>
      <span className="approval-receipt-label">{receipt.label}</span>
      <span className="approval-receipt-separator" aria-hidden="true">
        ·
      </span>
      {receipt.subjectKind === "command" ? (
        <code className="approval-receipt-subject approval-receipt-command">{receipt.subject}</code>
      ) : (
        <span className="approval-receipt-subject">{receipt.subject}</span>
      )}
      {hasDetail ? (
        <ChevronRight className="approval-receipt-chevron" size={12} aria-hidden="true" />
      ) : null}
    </>
  );

  return (
    <div className="approval-receipt" data-outcome={receipt.outcome} data-open={open}>
      {hasDetail ? (
        <button
          type="button"
          className="approval-receipt-line"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((value) => !value)}
        >
          {line}
        </button>
      ) : (
        <div className="approval-receipt-line">{line}</div>
      )}
      {hasDetail && open ? (
        <div id={detailId} className="approval-receipt-detail">
          {receipt.detail ? <p className="approval-receipt-request">{receipt.detail}</p> : null}
          {receipt.preview ? (
            <div
              className="approval-receipt-preview"
              role="region"
              aria-label={receipt.preview.label}
            >
              <code>{receipt.preview.text}</code>
            </div>
          ) : null}
          {receipt.reply ? (
            <p className="approval-receipt-reply">
              <span className="approval-receipt-reply-label">You replied</span> {receipt.reply}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
