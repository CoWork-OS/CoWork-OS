import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { CaseSensitive, ChevronDown, ChevronUp, X } from "lucide-react";
import type { BrowserFindResult } from "./BrowserTabView";
import { useTranslation } from "../../i18n/useTranslation";

export type FindBarHandle = { focus: () => void; findNext: (forward: boolean) => void };
export type BrowserFindOptions = { forward: boolean; findNext: boolean; matchCase: boolean };

type FindBarProps = {
  result: BrowserFindResult | null;
  onFind: (text: string, options: BrowserFindOptions) => void;
  onClear: () => void;
  onClose: () => void;
};

/** Find in page: match count, next/previous, match case. Esc closes and clears highlights. */
export const FindBar = forwardRef<FindBarHandle, FindBarProps>(function FindBar(
  { result, onFind, onClear, onClose },
  ref,
) {
  const { language, t } = useTranslation();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState("");
  const [matchCase, setMatchCase] = useState(false);

  /** `followUp` moves to the next/previous match; otherwise a new search starts. */
  const find = (forward: boolean, followUp: boolean, nextText = text, nextCase = matchCase) => {
    // Electron's findNext means "start a new find session": true for the first request.
    if (nextText) onFind(nextText, { forward, findNext: !followUp, matchCase: nextCase });
  };

  useImperativeHandle(ref, () => ({
    focus: () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    },
    findNext: (forward) => find(forward, true),
  }));

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const count =
    text && result
      ? t("browserWorkbench.find.count", {
          position: result.matches ? result.activeMatchOrdinal : 0,
          count: result.matches,
        })
      : "";

  return (
    <div className="browser-workbench-findbar" role="search" lang={language}>
      <input
        ref={inputRef}
        value={text}
        placeholder={t("browserWorkbench.find.placeholder")}
        aria-label={t("browserWorkbench.find.placeholder")}
        onChange={(event) => {
          const nextText = event.target.value;
          setText(nextText);
          if (nextText) find(true, false, nextText);
          else onClear();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            find(!event.shiftKey, true);
          } else if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
      />
      <span className="browser-workbench-findbar-count" aria-live="polite">
        {count}
      </span>
      <button
        type="button"
        className={matchCase ? "is-active" : ""}
        title={t("browserWorkbench.find.matchCase")}
        aria-pressed={matchCase}
        onClick={() => {
          setMatchCase((current) => !current);
          find(true, false, text, !matchCase);
        }}
      >
        <CaseSensitive size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        title={t("browserWorkbench.find.previousMatch")}
        onClick={() => find(false, true)}
      >
        <ChevronUp size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        title={t("browserWorkbench.find.nextMatch")}
        onClick={() => find(true, true)}
      >
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <button type="button" title={t("browserWorkbench.find.close")} onClick={onClose}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
});
