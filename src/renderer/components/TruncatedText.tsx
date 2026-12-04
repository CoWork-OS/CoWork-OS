import "./truncated-text.css";

/**
 * Where a long single-line text gives way. Cut what repeats, keep what differs:
 * - "end": titles and prose, where the opening words identify it.
 * - "middle": file names, where the suffix and extension tell siblings apart
 *   ("Northwind-se…-signed.pdf").
 * - "start": paths, where folders repeat and the last segments differ
 *   ("…/billing/invoice-table.tsx").
 */
export type TruncateMode = "end" | "middle" | "start";

const MAX_EXTENSION_LENGTH = 8;
/**
 * Names this short fit their chips, so they stay one piece: split into a head and a tail,
 * "package.json" read and copied as "p" and "ackage.json" on two lines.
 */
const MIN_SPLIT_LENGTH = 24;
const MAX_TAIL_WORD_LENGTH = 12;
const FALLBACK_TAIL_LENGTH = 6;

/**
 * Splits a file name into the part that may shrink and the part that stays: the
 * extension plus the stem's last word (after the last "-", "_", "." or space)
 * when that word is short, otherwise the stem's last few characters.
 */
export function splitForMiddleTruncation(text: string): { head: string; tail: string } {
  if (text.length < MIN_SPLIT_LENGTH) return { head: text, tail: "" };
  const dot = text.lastIndexOf(".");
  const hasExtension = dot > 0 && text.length - dot - 1 <= MAX_EXTENSION_LENGTH;
  const stem = hasExtension ? text.slice(0, dot) : text;
  const extension = hasExtension ? text.slice(dot) : "";
  const boundary = Math.max(
    stem.lastIndexOf("-"),
    stem.lastIndexOf("_"),
    stem.lastIndexOf("."),
    stem.lastIndexOf(" "),
  );
  let tailStart = stem.length - FALLBACK_TAIL_LENGTH;
  if (boundary > 0 && stem.length - boundary <= MAX_TAIL_WORD_LENGTH) tailStart = boundary;
  tailStart = Math.max(0, tailStart);
  // A tail that would be the whole text leaves nothing to shrink.
  if (tailStart === 0) return { head: text, tail: "" };
  return { head: stem.slice(0, tailStart), tail: stem.slice(tailStart) + extension };
}

interface TruncatedTextProps {
  text: string;
  mode: TruncateMode;
  /** Classes for the element's own layout (flex, width, colour). */
  className?: string;
  /** Tooltip; defaults to the full text. Pass null to omit it. */
  title?: string | null;
}

/** A single line of text that is cut at its end, middle or start when it does not fit. */
export function TruncatedText({ text, mode, className, title }: TruncatedTextProps) {
  const classes = ["truncated-text", `truncated-text-${mode}`, className].filter(Boolean).join(" ");
  const tooltip = title === null ? undefined : (title ?? text);
  if (mode === "middle") {
    const { head, tail } = splitForMiddleTruncation(text);
    return (
      <span className={classes} title={tooltip}>
        <span className="truncated-text-head">{head}</span>
        {tail && <span className="truncated-text-tail">{tail}</span>}
      </span>
    );
  }
  if (mode === "start") {
    // The box runs right to left so the ellipsis lands at the start; the text
    // itself stays left to right, or a leading "/" would move to the end.
    return (
      <span className={classes} title={tooltip}>
        <bdi dir="ltr">{text}</bdi>
      </span>
    );
  }
  return (
    <span className={classes} title={tooltip}>
      {text}
    </span>
  );
}
