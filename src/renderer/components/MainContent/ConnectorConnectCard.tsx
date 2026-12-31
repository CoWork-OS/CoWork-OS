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
  const native = target?.kind === "native" && isNativeConnectIntegrationId(target.serverId);
  const canSignInHere =
    !native && target?.signIn === "oauth" && hasHostMethod("authorizeMCPServer");
  // A built-in integration signs in on its own page in Settings > Tools & Integrations > Connectors.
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
      setError(mcpErrorMessage(signInError, "The sign-in did not finish."));
    }
  }, [target]);

  if (!target) return null;
  const question =
    request.questions.find((entry) => entry.id === "connector_connect")?.question ??
    `Sign in to ${target.serverName} to continue.`;

  return (
    <div className="input-request-composer-shell" role="region" aria-label="Sign-in needed">
      <div className="input-request-card input-request-card-inline connector-connect-card">
        <div className="input-request-progress">
          <span className="input-request-header">
            <Plug size={13} aria-hidden="true" /> Connect
          </span>
        </div>
        <div className="input-request-title">{question}</div>
        <div className="input-request-hint">
          {state === "signing_in"
            ? "Finish signing in in your browser. The task continues as soon as it is connected."
            : state === "cancelled"
              ? "The sign-in was cancelled. You can try again."
              : canSignInHere
                ? `Sign in on ${target.serverName}'s own page. CoWork OS never sees your password.`
                : native
                  ? `Reconnect ${target.serverName} in Settings > Tools & Integrations > Connectors. The task continues as soon as it is connected.`
                  : `Reconnect ${target.serverName} in Settings > Tools & Integrations > MCP Servers. The task continues as soon as it is connected.`}
        </div>
        {error && (
          <div className="input-request-hint connector-connect-error" role="alert">
            {error}
          </div>
        )}
        <div className="input-request-actions">
          <button type="button" className="input-request-dismiss" onClick={onDecline}>
            Not now
          </button>
          {openSettings && (
            <button
              type="button"
              className={canSignInHere ? "input-request-dismiss" : "input-request-submit"}
              onClick={openSettings}
            >
              Open settings
            </button>
          )}
          {canSignInHere && (
            <button
              type="button"
              className="input-request-submit"
              disabled={state === "signing_in"}
              onClick={() => void signIn()}
            >
              {state === "signing_in" ? "Signing in…" : "Sign in"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
