import { ExternalLink, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { PactAuthorizationView } from "../../../shared/pact";
import type { InputRequest } from "../../../shared/types";
import { mcpErrorMessage } from "../mcp-remote-oauth-form";
import type { Translator } from "../../i18n/catalog";
import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { useTranslation } from "../../i18n/useTranslation";

interface PactAuthorizationCardProps {
  request: InputRequest;
  onCancel: () => void;
}

const REFRESH_MS = 5_000;

function minutesLeft(expiresAt: number, now: number, t: Translator): string {
  const minutes = Math.max(0, Math.round((expiresAt - now) / 60_000));
  if (minutes <= 0) return t("conversationCard.pactAuth.expiresLessMinute");
  return minutes === 1
    ? t("conversationCard.pactAuth.expiresOneMinute")
    : t("conversationCard.pactAuth.expiresMinutes", { count: minutes });
}

/**
 * The task card for a PACT sign-in wait. The business's own login decides the outcome: there is
 * no "continue" button, only Open sign-in (the user's own browser) and Cancel. On the desktop the
 * link never reaches the renderer; main opens it. In the browser build the owner's session gets
 * the verified link and opens it in a new tab.
 */
export function PactAuthorizationCard({ request, onCancel }: PactAuthorizationCardProps) {
  const { language, t } = useTranslation();
  const [view, setView] = useState<PactAuthorizationView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [userCode, setUserCode] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const next = await window.electronAPI.getPactAuthorizationForInput({
          inputRequestId: request.id,
        });
        if (!cancelled) {
          setView(next);
          setError(null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(mcpErrorMessage(loadError, t("conversationCard.pactAuth.unavailable")));
        }
      }
      if (!cancelled) setNow(Date.now());
    };
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [request.id, t]);

  const openSignIn = useCallback(async () => {
    if (!view) return;
    setOpening(true);
    setError(null);
    try {
      if (typeof window.electronAPI.getPactSignIn === "function") {
        // Browser build: the host cannot open a window on this device, so open a tab here.
        const signIn = await window.electronAPI.getPactSignIn({ id: view.id });
        setUserCode(signIn.userCode);
        window.open(signIn.verificationUriComplete, "_blank", "noopener,noreferrer");
      } else {
        const opened = await window.electronAPI.openPactSignIn({ id: view.id });
        setUserCode(opened.userCode);
      }
    } catch (openError) {
      setError(mcpErrorMessage(openError, t("conversationCard.pactAuth.signInOpenFailed")));
    } finally {
      setOpening(false);
    }
  }, [view, t]);

  const businessName = view?.businessName ?? t("conversationCard.pactAuth.businessFallback");
  return (
    <div
      className="input-request-composer-shell"
      role="region"
      aria-label={t("conversationCard.pactAuth.regionAria")}
      lang={language}
    >
      <div className="input-request-card input-request-card-inline pact-authorization-card">
        <div className="input-request-progress">
          <span className="input-request-header">{t("conversationCard.pactAuth.signIn")}</span>
          {view && view.state === "pending" && (
            <span className="input-request-progress-index">
              {minutesLeft(view.expiresAt, now, t)}
            </span>
          )}
        </div>
        <div className="input-request-title">
          {t("conversationCard.pactAuth.asksAccess", { business: businessName })}
        </div>
        {view?.purpose && <div className="pact-authorization-purpose">{view.purpose}</div>}
        {view && view.requestedScopes.length > 0 && (
          <div className="pact-authorization-section">
            <div className="pact-authorization-section-label">
              {t("conversationCard.pactAuth.requestedPermissions")}
            </div>
            <ul
              className="pact-authorization-scopes"
              aria-label={t("conversationCard.pactAuth.requestedPermissions")}
            >
              {view.requestedScopes.map((scope) => (
                // Descriptions are shown verbatim, as the business wrote them.
                <li key={scope.id}>
                  <span className="pact-authorization-scope-description">{scope.description}</span>
                  <span className="pact-authorization-scope-id">{scope.id}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {view?.verificationOrigin && view.verificationOriginMatchesBusiness === false && (
          <div className="pact-authorization-caution" role="note">
            <TriangleAlert size={14} aria-hidden="true" />
            <span>
              {t("conversationCard.pactAuth.caution", {
                origin: view.verificationOrigin,
                business: businessName,
              })}
            </span>
          </div>
        )}
        <div className="input-request-hint">
          {view?.verificationOrigin
            ? t("conversationCard.pactAuth.hintWithOrigin", {
                origin: view.verificationOrigin,
              })
            : t("conversationCard.pactAuth.hint")}
        </div>
        {userCode && (
          <div className="input-request-hint pact-authorization-code">
            {renderRichTemplate(t("conversationCard.pactAuth.checkCode"), {
              code: <code className="pact-authorization-code-value">{userCode}</code>,
            })}
          </div>
        )}
        {view && view.state !== "pending" && (
          <div className="input-request-hint">
            {t("conversationCard.pactAuth.state", { state: view.state })}
          </div>
        )}
        {error && <div className="input-request-hint pact-authorization-error">{error}</div>}
        <div className="input-request-actions">
          <button type="button" className="input-request-dismiss" onClick={onCancel}>
            {t("conversationCard.pactAuth.cancel")}
          </button>
          <button
            type="button"
            className="input-request-submit pact-authorization-open"
            onClick={() => void openSignIn()}
            disabled={!view || view.state !== "pending" || opening}
          >
            {opening ? t("conversationCard.pactAuth.opening") : t("conversationCard.pactAuth.open")}
            {!opening && <ExternalLink size={13} aria-hidden="true" />}
          </button>
        </div>
      </div>
    </div>
  );
}
