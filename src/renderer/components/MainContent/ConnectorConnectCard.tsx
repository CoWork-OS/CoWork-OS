import { useTranslation } from "../../i18n/useTranslation";
import { Plug } from "lucide-react";
import { useCallback, useState } from "react";
import {
  isNativeConnectIntegrationId,
  readConnectorConnectTarget,
} from "../../../shared/connector-connect";
import type { InputRequest } from "../../../shared/types";

import { hasHostMethod } from "../../host/browser-capabilities";
import { mcpErrorMessage } from "../mcp-remote-oauth-form";

interface ConnectorConnectCardProps {
  request: InputRequest;
  onDecline: () => void;
  onOpenSettings?: () => void;
}

/**
 * The task card asking the person to sign in to an integration the task needs. Signing in
 * happens on the integration's own page; the card closes by itself once the integration is
 * connected, and the task carries on. There is no "continue" button: only the connection
 * itself answers the card. "Not now" lets the task go on without it.
 */
export function ConnectorConnectCard({
  request,
  onDecline,
  onOpenSettings,
}: ConnectorConnectCardProps) {
  const target = readConnectorConnectTarget(request);
  const [state, setState] = useState<"idle" | "signing_in" | "cancelled" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const { language, t } = useTranslation();

  const native = target?.kind === "native" && isNativeConnectIntegrationId(target.serverId);
  const canSignInHere =
    !native && target?.signIn === "oauth" && hasHostMethod("authorizeMCPServer");
  // A built-in integration signs in on its own page in Settings > Integrations.
  const openIntegrationSettings = useCallback(() => {
    if (!native || !target) return;
    window.dispatchEvent(
      new CustomEvent("open-settings", {
        detail: { tab: "connectors", connector: target.serverId },
      }),
    );
  }, [native, target]);
  const openSettings = native ? openIntegrationSettings : onOpenSettings;

  const signIn = useCallback(async () => {
    if (!target) return;
    setState("signing_in");
    setError(null);
    try {
      const result = await window.electronAPI.authorizeMCPServer(target.serverId);
      // When it worked, the server reconnects and the card closes; nothing to do here.
      if (result?.status === "cancelled") setState("cancelled");
    } catch (signInError) {
      setState("error");
      setError(mcpErrorMessage(signInError, t("conversationCard.connectorCard.signInFailed")));
    }
  }, [target, t("conversationCard.connectorCard.signInFailed")]);

  if (!target) return null;
  const question =
    request.questions.find((entry) => entry.id === "connector_connect")?.question ??
    t("conversationCard.connectorCard.questionFallback", { serverName: target.serverName });

  return (
    <div
      className="input-request-composer-shell"
      role="region"
      aria-label={t("conversationCard.connectorCard.regionAria")}
    >
      <div className="input-request-card input-request-card-inline connector-connect-card">
        <div className="input-request-progress">
          <span className="input-request-header">
            <Plug size={13} aria-hidden="true" /> {t("conversationCard.connectorCard.header")}
          </span>
        </div>
        <div className="input-request-title">{question}</div>
        <div className="input-request-hint">
          {state === "signing_in"
            ? t("conversationCard.connectorCard.hintSigningIn")
            : state === "cancelled"
              ? t("conversationCard.connectorCard.hintCancelled")
              : canSignInHere
                ? t("conversationCard.connectorCard.hintSignInHere", {
                    serverName: target.serverName,
                  })
                : native
                  ? t("conversationCard.connectorCard.hintNative", {
                      serverName: target.serverName,
                    })
                  : t("conversationCard.connectorCard.hintMcp", { serverName: target.serverName })}
        </div>
        {error && (
          <div className="input-request-hint connector-connect-error" role="alert">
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
            {t("conversationCard.connectorCard.notNow")}
          </button>
          {openSettings && (
            <button
              type="button"
              className={canSignInHere ? "input-request-dismiss" : "input-request-submit"}
              lang={language}
              onClick={openSettings}
            >
              {t("conversationCard.connectorCard.openSettings")}
            </button>
          )}
          {canSignInHere && (
            <button
              type="button"
              className="input-request-submit"
              lang={language}
              disabled={state === "signing_in"}
              onClick={() => void signIn()}
            >
              {state === "signing_in"
                ? t("conversationCard.connectorCard.signingIn")
                : t("conversationCard.connectorCard.signIn")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
