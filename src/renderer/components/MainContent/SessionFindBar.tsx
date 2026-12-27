import { useTranslation } from "../../i18n/useTranslation";
import { useEffect, useRef } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";

import { formatSessionFindCount } from "../../utils/session-find";

interface SessionFindBarProps {
  query: string;
  index: number;
  matchCount: number;
  capped: boolean;
  /** Changes each time Cmd+F is pressed, to refocus the field. */
  focusToken: number;
  /** Earlier messages not loaded yet are not searched; offers to load them. */
  hasEarlierHistory: boolean;
  isLoadingEarlierHistory: boolean;
  onLoadEarlierHistory: () => void;
  onQueryChange: (query: string) => void;
  onStep: (forward: boolean) => void;
  onClose: () => void;
}

/** Find in session: Enter / Shift+Enter move between matches, Escape closes. */
export function SessionFindBar({
  query,
  index,
  matchCount,
  capped,
  focusToken,
  hasEarlierHistory,
  isLoadingEarlierHistory,
  onLoadEarlierHistory,
  onQueryChange,
  onStep,
  onClose,
}: SessionFindBarProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { language, t } = useTranslation();

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusToken]);

  const count = formatSessionFindCount(query, matchCount, index, capped, language);
  const canStep = matchCount > 0;

  return (
    <div className="session-find-bar" role="search" lang={language}>
      <input
        ref={inputRef}
        value={query}
        placeholder={t("conversation.commands.findInSession")}
        aria-label={t("conversation.commands.findInSession")}
        spellCheck={false}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (canStep) onStep(!event.shiftKey);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <span className="session-find-count" aria-live="polite">
        {count}
      </span>
      <button
        type="button"
        title={t("conversation.find.previousMatch")}
        aria-label={t("conversation.find.previousMatch")}
        disabled={!canStep}
        onClick={() => onStep(false)}
      >
        <ChevronUp size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        title={t("conversation.find.nextMatch")}
        aria-label={t("conversation.find.nextMatch")}
        disabled={!canStep}
        onClick={() => onStep(true)}
      >
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        title={t("conversation.find.close")}
        aria-label={t("conversation.find.closeFind")}
        onClick={onClose}
      >
        <X size={14} aria-hidden="true" />
      </button>
      {hasEarlierHistory && query.trim() && (
        <button
          type="button"
          className="session-find-earlier"
          disabled={isLoadingEarlierHistory}
          onClick={onLoadEarlierHistory}
        >
          {isLoadingEarlierHistory
            ? t("conversation.find.loadingEarlier")
            : t("conversation.find.searchEarlier")}
        </button>
      )}
    </div>
  );
}
