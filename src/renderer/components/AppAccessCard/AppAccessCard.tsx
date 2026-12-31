import { useEffect, useState, type ReactNode } from "react";
import { AppWindow, CornerDownLeft, TriangleAlert } from "lucide-react";
import {
  appCardBadge,
  appCardExplanation,
  appCardTitle,
  appCardWarning,
  type ApprovalAppCard,
} from "../../../shared/approval-app-card";
import type { RequestUserInputOption } from "../../../shared/types";
import "./app-access-card.css";

/** The app's own icon, or a plain window where the app can't be found (or in a browser). */
function AppIcon({ bundleId, name }: { bundleId?: string; name: string }) {
  const [icon, setIcon] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setIcon(null);
    if (typeof window.electronAPI?.getAppIcon !== "function") return;
    window.electronAPI
      .getAppIcon({ ...(bundleId ? { bundleId } : {}), name })
      .then((url) => {
        if (current && typeof url === "string" && url.startsWith("data:image/")) setIcon(url);
      })
      .catch(() => {
        // The plain window stays.
      });
    return () => {
      current = false;
    };
  }, [bundleId, name]);
  return icon ? (
    <img className="app-access-card-icon" src={icon} alt="" />
  ) : (
    <span className="app-access-card-icon app-access-card-icon-plain" aria-hidden="true">
      <AppWindow size={14} strokeWidth={1.8} />
    </span>
  );
}

interface AppAccessCardProps {
  card: ApprovalAppCard;
  options: { option: RequestUserInputOption; optionIndex: number }[];
  /** Highlighted option; the first one (Deny) is not drawn as chosen until the arrows move. */
  selected: number;
  onChoose: (optionIndex: number) => void;
  /** Back and Send, in place of the options while the person types a reply. */
  replyActions?: ReactNode;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  children?: ReactNode;
}

/** An approval to open or control an app: which app, why, how far it goes and for how long. */
export function AppAccessCard({
  card,
  options,
  selected,
  onChoose,
  replyActions,
  detailsOpen,
  onToggleDetails,
  children,
}: AppAccessCardProps) {
  const mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const warning = appCardWarning(card);
  return (
    <>
      <header className="app-access-card-header">
        <div className="app-access-card-title">{appCardTitle(card)}</div>
        {card.purpose && <p className="app-access-card-purpose">“{card.purpose}”</p>}
      </header>
      <div className="app-access-card-body">
        <div className="app-access-card-box">
          <div className="app-access-card-app">
            <AppIcon bundleId={card.bundleId} name={card.name} />
            <span className="app-access-card-name">{card.name}</span>
            <span className="app-access-card-badge">{appCardBadge(card)}</span>
          </div>
          <div className="app-access-card-terms">
            {warning && (
              <p className="app-access-card-warning">
                <TriangleAlert size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{warning}</span>
              </p>
            )}
            <p>{appCardExplanation(card)}</p>
            {card.alwaysCovers && <p>{card.alwaysCovers}</p>}
          </div>
        </div>
        <div className="app-access-card-footer">
          <button
            type="button"
            className="input-request-link"
            aria-expanded={detailsOpen}
            onClick={onToggleDetails}
          >
            {detailsOpen ? "Hide details" : "Details"}
          </button>
          <div className="app-access-card-actions" role="group" aria-label={appCardTitle(card)}>
            {replyActions ??
              options.map(({ option, optionIndex }, index) => {
                const allows = option.label.trim().toLowerCase().startsWith("allow");
                return (
                  <button
                    key={optionIndex}
                    type="button"
                    data-option-index={optionIndex}
                    data-selected={selected > 0 && selected === optionIndex ? "true" : undefined}
                    title={option.description || undefined}
                    className={allows ? "input-request-submit" : "input-request-dismiss"}
                    onClick={() => onChoose(optionIndex)}
                  >
                    {option.label}
                    {index === 0 && <kbd aria-hidden="true">Esc</kbd>}
                    {allows && (
                      <>
                        <kbd aria-hidden="true">{mac ? "⌘" : "Ctrl"}</kbd>
                        <kbd aria-hidden="true">
                          <CornerDownLeft size={11} strokeWidth={2} />
                        </kbd>
                      </>
                    )}
                  </button>
                );
              })}
          </div>
        </div>
        {children}
      </div>
    </>
  );
}
