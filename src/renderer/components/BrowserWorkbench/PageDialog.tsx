import { useEffect, useRef } from "react";
import { useTranslation } from "../../i18n/useTranslation";

export type BrowserPageDialogRequest = {
  dialogId: string;
  tabId: string;
  type?: "alert" | "confirm";
  message?: string;
  origin?: string;
};

function originLabel(origin: string | undefined, fallback: string): string {
  if (!origin) return fallback;
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin;
  }
}

/**
 * A page's alert or confirm shown over its tab. Once CoWork's debugger
 * is attached to a page Chromium shows no dialog of its own and the page waits
 * for an answer, so the workbench asks instead. CoWork can still answer it with
 * `browser_handle_dialog`; whichever answers first wins.
 */
export function PageDialog({
  dialog,
  onRespond,
}: {
  dialog: BrowserPageDialogRequest;
  onRespond: (dialog: BrowserPageDialogRequest, accept: boolean) => void;
}) {
  const { language, t } = useTranslation();
  const okRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    okRef.current?.focus();
  }, [dialog.dialogId]);

  const accept = () => onRespond(dialog, true);
  const cancel = () => onRespond(dialog, dialog.type === "alert");

  return (
    <div className="browser-workbench-page-dialog-layer">
      <div
        className="browser-workbench-page-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={t("browserWorkbench.pageDialog.says", {
          origin: originLabel(dialog.origin, t("browserWorkbench.pageDialog.thisPage")),
        })}
        lang={language}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          } else if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            accept();
          }
        }}
      >
        <strong>
          {t("browserWorkbench.pageDialog.says", {
            origin: originLabel(dialog.origin, t("browserWorkbench.pageDialog.thisPage")),
          })}
        </strong>
        {dialog.message && (
          <p className="browser-workbench-page-dialog-message">{dialog.message}</p>
        )}
        <div className="browser-workbench-page-dialog-actions">
          {dialog.type !== "alert" && (
            <button type="button" onClick={cancel}>
              {t("browserWorkbench.common.cancel")}
            </button>
          )}
          <button ref={okRef} type="button" className="is-primary" onClick={accept}>
            {t("browserWorkbench.pageDialog.ok")}
          </button>
        </div>
      </div>
    </div>
  );
}
