import { useEffect, useRef, useState } from "react";
import type { AdjustChanges, AdjustKey } from "./adjust-changes";
import type { CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";

/** Style fields "Adjust" edits, with the annotation style patch key each one maps to. */
const FIELDS: Array<{
  key: AdjustKey;
  labelKey: CatalogStringKey;
  placeholder: string;
}> = [
  { key: "fontFamily", labelKey: "browserWorkbench.adjust.font", placeholder: "Inter, sans-serif" },
  { key: "fontSize", labelKey: "browserWorkbench.adjust.size", placeholder: "16px" },
  { key: "fontWeight", labelKey: "browserWorkbench.adjust.weight", placeholder: "600" },
  { key: "lineHeight", labelKey: "browserWorkbench.adjust.lineHeight", placeholder: "1.5" },
  { key: "color", labelKey: "browserWorkbench.adjust.color", placeholder: "#111827" },
  {
    key: "backgroundColor",
    labelKey: "browserWorkbench.adjust.background",
    placeholder: "transparent",
  },
  { key: "margin", labelKey: "browserWorkbench.adjust.margin", placeholder: "0 0 12px" },
  { key: "padding", labelKey: "browserWorkbench.adjust.padding", placeholder: "8px 12px" },
  { key: "borderRadius", labelKey: "browserWorkbench.adjust.radius", placeholder: "8px" },
  { key: "textAlign", labelKey: "browserWorkbench.adjust.align", placeholder: "left" },
];

/**
 * Live edits for an annotated element: font, text, spacing and colors are
 * previewed in the page as you type, and sent with the annotation as the
 * change CoWork should make. Closing the panel puts the element back.
 */
export function AdjustPanel({
  taskId,
  sessionId,
  selector,
  computedStyle,
  textQuote,
  canEditText,
  onChange,
  onPreviewed,
}: {
  taskId: string;
  sessionId: string;
  selector: string;
  computedStyle: Record<string, string>;
  textQuote: string;
  canEditText: boolean;
  onChange: (changes: AdjustChanges) => void;
  /** The page now shows the edit (or its revert): a still image of the page is out of date. */
  onPreviewed?: () => void;
}) {
  const { language, t } = useTranslation();
  const initial = useRef<Record<string, string>>({ ...computedStyle, text: textQuote });
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...initial.current }));
  const timerRef = useRef<number | null>(null);

  // Put the element back when the panel closes.
  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      void window.electronAPI
        .previewBrowserWorkbenchStyle?.({ taskId, sessionId, selector, action: "revert" })
        .catch(() => undefined);
    },
    [selector, sessionId, taskId],
  );

  const update = (key: string, value: string) => {
    const next = { ...values, [key]: value };
    setValues(next);
    const changes: AdjustChanges = { styles: {} };
    const styles: Record<string, string> = {};
    for (const field of FIELDS) {
      const from = initial.current[field.key] || "";
      const to = next[field.key] || "";
      if (to.trim() && to !== from) {
        changes.styles[field.key] = { from, to };
        styles[field.key] = to;
      }
    }
    const textChanged = canEditText && next.text !== initial.current.text;
    if (textChanged) changes.text = { from: initial.current.text || "", to: next.text || "" };
    onChange(changes);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void window.electronAPI
        .previewBrowserWorkbenchStyle?.({
          taskId,
          sessionId,
          selector,
          action: "apply",
          styles,
          text: textChanged ? next.text : undefined,
        })
        .catch(() => undefined)
        .finally(() => onPreviewed?.());
    }, 120);
  };

  return (
    <div className="browser-annotation-adjust" lang={language}>
      {canEditText && (
        <label className="browser-annotation-adjust-text">
          {t("browserWorkbench.adjust.text")}
          <textarea
            rows={2}
            value={values.text || ""}
            onChange={(event) => update("text", event.target.value)}
          />
        </label>
      )}
      <div className="browser-annotation-adjust-grid">
        {FIELDS.map((field) => (
          <label key={field.key}>
            {t(field.labelKey)}
            <input
              value={values[field.key] || ""}
              placeholder={field.placeholder}
              onChange={(event) => update(field.key, event.target.value)}
            />
          </label>
        ))}
      </div>
    </div>
  );
}
