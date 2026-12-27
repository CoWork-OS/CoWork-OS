import { useState } from "react";
import type { CatalogListPrefix, CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";

interface DisclaimerModalProps {
  onAccept: (dontShowAgain: boolean) => void;
}

const SECTIONS: ReadonlyArray<{ titleKey: CatalogStringKey; itemsKey: CatalogListPrefix }> = [
  { titleKey: "disclaimer.safetyTitle", itemsKey: "disclaimer.safetyItems" },
  { titleKey: "disclaimer.capabilitiesTitle", itemsKey: "disclaimer.capabilitiesItems" },
  { titleKey: "disclaimer.recommendedTitle", itemsKey: "disclaimer.recommendedItems" },
];

export function DisclaimerModal({ onAccept }: DisclaimerModalProps) {
  const { t, language } = useTranslation();
  const [dontShowAgain, setDontShowAgain] = useState(true);
  const [declined, setDeclined] = useState(false);

  return (
    <div
      className="disclaimer-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="disclaimer-title"
      aria-describedby="disclaimer-intro"
      lang={language}
    >
      <div className="disclaimer-card">
        <div className="disclaimer-header">
          <span className="disclaimer-glyph" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 20 20" fill="none">
              <path
                d="M10 2.5L18 17H2L10 2.5Z"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />

              <path d="M10 8V11.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="10" cy="14" r="0.9" fill="currentColor" />
            </svg>
          </span>
          <span className="disclaimer-name">{t("disclaimer.name")}</span>
        </div>

        <h2 id="disclaimer-title" className="disclaimer-title">
          {t("disclaimer.title")}
        </h2>
        <p id="disclaimer-intro" className="disclaimer-intro">
          {t("disclaimer.intro")}
        </p>

        <div className="disclaimer-body">
          {SECTIONS.map((section) => (
            <section key={section.titleKey} className="disclaimer-section">
              <h3>{t(section.titleKey)}</h3>
              <ul>
                {t(section.itemsKey).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        {declined && (
          <div className="disclaimer-exit-message" role="status">
            {t("disclaimer.declinedMessage")}
          </div>
        )}

        <div className="disclaimer-footer">
          <label className="disclaimer-checkbox">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(event) => setDontShowAgain(event.target.checked)}
            />

            <span>{t("disclaimer.dontShowAgain")}</span>
          </label>
          <div className="disclaimer-actions">
            <button type="button" className="disclaimer-decline" onClick={() => setDeclined(true)}>
              {t("disclaimer.decline")}
            </button>
            <button
              type="button"
              className="disclaimer-accept"
              onClick={() => onAccept(dontShowAgain)}
            >
              {t("disclaimer.accept")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
