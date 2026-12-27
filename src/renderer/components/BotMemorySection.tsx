import { useEffect, useState } from "react";
import { BookOpen, Undo2, X } from "lucide-react";
import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { useBotMemory } from "../hooks/useBotMemory";
import type { MemoryRepoBotChange } from "../../shared/memory-repo-types";

const ENTRIES_SHOWN = 6;

function changeLabel(change: MemoryRepoBotChange, language: SupportedLanguage = "en"): string {
  const added = change.added.length;
  const removed = change.removed.length;
  if (change.message.startsWith("Undo:")) {
    if (added) return translate(language, "bots.memory.change.restored", { text: change.added[0] });
    if (removed) {
      return translate(language, "bots.memory.change.undid", { text: change.removed[0] });
    }
  }
  if (added && !removed) {
    return translate(language, "bots.memory.change.saved", { text: change.added[0] });
  }
  if (removed && !added) {
    return translate(language, "bots.memory.change.removed", { text: change.removed[0] });
  }
  if (added && removed) {
    return translate(language, "bots.memory.change.changed", { text: change.added[0] });
  }
  return change.message;
}

function shortDate(at: number): string {
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * The bot's own memory in its details panel: what it saved about its job and the user's
 * wishes for it, with Forget per entry and a history of changes with Undo.
 */
export function BotMemorySection({
  botId,
  refreshKey,
  onCountChange,
}: {
  botId: string;
  refreshKey?: unknown;
  /** The number of saved entries whenever it is read, for the panel's summary. */
  onCountChange?: (count: number) => void;
}) {
  const { t, language } = useTranslation();
  const { report, loading, error, busy, forget, undo } = useBotMemory(botId, refreshKey);
  const [showAll, setShowAll] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const savedCount = report?.available ? report.entries.length : undefined;
  useEffect(() => {
    if (savedCount !== undefined) onCountChange?.(savedCount);
  }, [savedCount, onCountChange]);

  if (!report?.available && !loading) return null;
  const entries = report?.entries ?? [];
  const visible = showAll ? entries : entries.slice(0, ENTRIES_SHOWN);
  const history = report?.history ?? [];

  return (
    <section className="bot-details-section" aria-label={t("bots.memory.aria")} lang={language}>
      <h3 className="bot-details-section-heading">
        <BookOpen size={13} />
        <span>{t("bots.memory.heading")}</span>
      </h3>
      {entries.length === 0 ? (
        <p className="bot-details-hint">
          {loading ? t("bots.memory.loading") : t("bots.memory.empty")}
        </p>
      ) : (
        <ul className="bot-memory-list">
          {visible.map((entry) => (
            <li key={entry.ref} className="bot-memory-entry">
              <span className="bot-memory-text">
                {entry.text}
                {entry.until ? (
                  <small> · {t("bots.memory.until", { date: String(entry.until) })}</small>
                ) : null}
              </span>
              {report?.writable ? (
                <button
                  type="button"
                  className="bot-details-icon-button"
                  aria-label={t("bots.memory.forgetAria", { text: entry.text })}
                  title={t("bots.memory.forget")}
                  disabled={busy}
                  onClick={() => void forget(entry.ref, entry.hash)}
                >
                  <X size={12} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {entries.length > ENTRIES_SHOWN ? (
        <button type="button" className="bot-details-link" onClick={() => setShowAll((v) => !v)}>
          {showAll
            ? t("bots.common.showLess")
            : t("bots.memory.showAll", { count: entries.length })}
        </button>
      ) : null}
      {history.length > 0 ? (
        <button
          type="button"
          className="bot-details-link"
          aria-expanded={showHistory}
          onClick={() => setShowHistory((open) => !open)}
        >
          {showHistory ? t("bots.memory.hideChanges") : t("bots.memory.recentChanges")}
        </button>
      ) : null}
      {showHistory ? (
        <ul className="bot-memory-list bot-memory-history">
          {history.map((change) => (
            <li key={change.commit} className="bot-memory-entry">
              <span className="bot-memory-text">
                {changeLabel(change, language)}
                <small> · {shortDate(change.at)}</small>
              </span>
              {report?.writable ? (
                <button
                  type="button"
                  className="bot-details-icon-button"
                  aria-label={t("bots.memory.undoAria", {
                    label: changeLabel(change, language),
                  })}
                  title={t("bots.memory.undoTitle")}
                  disabled={busy}
                  onClick={() => void undo(change.commit)}
                >
                  <Undo2 size={12} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p className="bot-details-hint" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
