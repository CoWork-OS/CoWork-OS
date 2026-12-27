import { ChevronDown, ChevronUp, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { CommandRisk } from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";
import { CopyTextButton } from "../CommandOutput";
import type { StructuredQuestion } from "./structured-input-flow";

/** What a folded preview shows. The characters bound a text that is one very long line. */
const FOLDED_LINES = 6;
const FOLDED_CHARS = 600;

/** The start of a long text, or null when it is short enough to show whole. */
export function foldPreviewText(text: string): string | null {
  const lines = text.split("\n");
  // Hiding a line or two would save less room than the button takes.
  if (lines.length <= FOLDED_LINES + 2 && text.length <= FOLDED_CHARS) return null;
  return lines.slice(0, FOLDED_LINES).join("\n").slice(0, FOLDED_CHARS);
}

function groupByReason(risks: readonly CommandRisk[]): Array<{ reason: string; texts: string[] }> {
  const groups = new Map<string, string[]>();
  for (const { reason, text } of risks) {
    groups.set(reason, [...(groups.get(reason) ?? []), text]);
  }
  return [...groups].map(([reason, texts]) => ({ reason, texts }));
}

/**
 * Why a command needs a yes. A long one is folded, so the parts that are the reason are quoted;
 * in a short one they are in plain view right below.
 */
export function CommandRisks({ preview }: { preview: StructuredQuestion["preview"] }) {
  const risks = preview?.risks ?? [];
  if (risks.length === 0) return null;
  const quoted = foldPreviewText(preview?.text ?? "") !== null;
  const more = quoted ? (preview?.moreRisks ?? 0) : 0;
  return (
    <ul className="input-request-approval-risks" aria-label="Why this command needs your approval">
      {groupByReason(risks).map(({ reason, texts }) => (
        <li key={reason}>
          <TriangleAlert size={13} strokeWidth={2} aria-hidden="true" />
          <div>
            <span className="input-request-approval-risk-reason">{reason}</span>
            {quoted &&
              texts.map((text) => (
                <code key={text} title={text}>
                  {text}
                </code>
              ))}
          </div>
        </li>
      ))}
      {more > 0 && (
        <li className="input-request-approval-risks-more">
          {`And ${more} more ${more === 1 ? "place" : "places"} in this command`}
        </li>
      )}
    </ul>
  );
}

/** The exact content a question is about, shown verbatim. A long one is folded to its start. */
export function QuestionPreview({ preview }: { preview: StructuredQuestion["preview"] }) {
  const { language, t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!preview) return null;
  const { label, text, omittedChars } = preview;
  const start = foldPreviewText(text);
  const folded = start !== null && !open;
  const lineCount = text.replace(/\n+$/, "").split("\n").length;
  const isCommand = label === "Command";
  return (
    <figure className={`input-request-preview${start !== null && open ? " open" : ""}`}>
      {/* A command is recognized by its prompt; anything else says what it is. */}
      {!isCommand && <figcaption className="input-request-preview-label">{label}</figcaption>}
      <div className="input-request-preview-body">
        <pre
          className={`input-request-preview-text${folded ? " folded" : ""}`}
          aria-label={label}
          tabIndex={0}
        >
          {isCommand && (
            <span className="input-request-preview-prompt" aria-hidden="true">
              ${" "}
            </span>
          )}
          <code>{folded ? start : text}</code>
        </pre>
        <CopyTextButton text={text} label={`Copy ${label.toLowerCase()}`} />
      </div>
      {start !== null && (
        <button
          type="button"
          className="input-request-preview-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open
            ? "Show less"
            : lineCount > 1
              ? `Show all ${lineCount.toLocaleString()} lines`
              : "Show all"}
          {open ? (
            <ChevronUp size={13} strokeWidth={2} aria-hidden="true" />
          ) : (
            <ChevronDown size={13} strokeWidth={2} aria-hidden="true" />
          )}
        </button>
      )}
      {omittedChars ? (
        <p className="input-request-preview-note">
          {t("conversationCard.inputPrompt.previewNote", {
            formattedCount: omittedChars.toLocaleString(language),
          })}
        </p>
      ) : null}
    </figure>
  );
}
