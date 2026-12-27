import { useTranslation } from "../../i18n/useTranslation";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { readProtectedCredentialTarget } from "../../../shared/protected-credential-card";
import type { InputRequest } from "../../../shared/types";
import { conversationCardCopy } from "../../i18n/conversation-cards";

import { hasHostMethod } from "../../host/browser-capabilities";
import { mcpErrorMessage } from "../mcp-remote-oauth-form";

interface ProtectedCredentialCardProps {
  request: InputRequest;
  onDecline: () => void;
}

/**
 * The task card asking the person for a secret (an API key or token) the task needs. The
 * secret goes straight into CoWork's protected vault, limited to the hosts shown; it never
 * travels with the card's answer, so the agent never sees it. The card closes by itself once
 * it is saved, and the task carries on. "Not now" lets the task go on without it.
 */
export function ProtectedCredentialCard({ request, onDecline }: ProtectedCredentialCardProps) {
  const target = readProtectedCredentialTarget(request);
  const [value, setValue] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const { language, t } = useTranslation();
  const copy = conversationCardCopy[language].credentialCard;
  const canSave = hasHostMethod("fulfillProtectedCredentialRequest");

  if (!target) return null;

  const save = async () => {
    if (!value) return;
    setState("saving");
    setError(null);
    try {
      await window.electronAPI.fulfillProtectedCredentialRequest(target.requestId, value);
      // Drop it from this window as soon as the vault has it.
      setValue("");
      setState("saved");
    } catch (saveError) {
      setState("idle");
      setError(mcpErrorMessage(saveError, t("conversationCard.credentialCard.saveFailed")));
    }
  };

  return (
    <div
      className="input-request-composer-shell"
      role="region"
      aria-label={t("conversationCard.credentialCard.regionAria")}
    >
      <div className="input-request-card input-request-card-inline protected-credential-card">
        <div className="input-request-progress">
          <span className="input-request-header">
            <KeyRound size={13} aria-hidden="true" /> {t("conversationCard.credentialCard.header")}
          </span>
        </div>
        <div className="input-request-title">
          {t("conversationCard.credentialCard.titlePrefix")}{" "}
          {target.destinations.map((host, index) => (
            <span key={host}>
              {index > 0 ? ", " : ""}
              <code>{host}</code>
            </span>
          ))}
          ?
        </div>
        <div className="input-request-hint">
          {copy.hint(target.name, target.destinations.length === 1)}
        </div>
        {canSave ? (
          <form
            className="protected-credential-form"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <input
              type="password"
              className="protected-credential-input"
              aria-label={t("conversationCard.credentialCard.inputAria", { name: target.name })}
              placeholder={t("conversationCard.credentialCard.placeholder")}
              autoComplete="off"
              spellCheck={false}
              value={value}
              disabled={state !== "idle"}
              onChange={(event) => setValue(event.target.value)}
            />
          </form>
        ) : (
          <div className="input-request-hint" lang={language}>
            {t("conversationCard.credentialCard.desktopHint")}
          </div>
        )}
        {error && (
          <div className="input-request-hint protected-credential-error" role="alert">
            {error}
          </div>
        )}
        <div className="input-request-actions">
          <button
            type="button"
            className="input-request-dismiss"
            lang={language}
            onClick={onDecline}
          >
            {t("conversationCard.credentialCard.notNow")}
          </button>
          {canSave && (
            <button
              type="button"
              className="input-request-submit"
              lang={language}
              disabled={!value || state !== "idle"}
              onClick={() => void save()}
            >
              {state === "saving"
                ? t("conversationCard.credentialCard.saving")
                : state === "saved"
                  ? t("conversationCard.credentialCard.saved")
                  : t("conversationCard.credentialCard.save")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
