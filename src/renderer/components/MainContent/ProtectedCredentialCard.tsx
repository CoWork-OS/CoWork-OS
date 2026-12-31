import { KeyRound } from "lucide-react";
import { useState } from "react";
import { readProtectedCredentialTarget } from "../../../shared/protected-credential-card";
import type { InputRequest } from "../../../shared/types";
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
      setError(mcpErrorMessage(saveError, "The secret couldn't be saved."));
    }
  };

  return (
    <div className="input-request-composer-shell" role="region" aria-label="Secret needed">
      <div className="input-request-card input-request-card-inline protected-credential-card">
        <div className="input-request-progress">
          <span className="input-request-header">
            <KeyRound size={13} aria-hidden="true" /> Secret
          </span>
        </div>
        <div className="input-request-title">
          Add a secret for{" "}
          {target.destinations.map((host, index) => (
            <span key={host}>
              {index > 0 ? ", " : ""}
              <code>{host}</code>
            </span>
          ))}
          ?
        </div>
        <div className="input-request-hint">
          The task calls it “{target.name}”. Only paste a key that is meant for{" "}
          {target.destinations.length === 1 ? "this site" : "these sites"}: it can't be sent
          anywhere else. CoWork OS keeps it in its protected vault and asks you before each use; the
          agent never sees it. Never paste a secret into the chat.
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
              aria-label={`${target.name} value`}
              placeholder="Paste the key or token"
              autoComplete="off"
              spellCheck={false}
              value={value}
              disabled={state !== "idle"}
              onChange={(event) => setValue(event.target.value)}
            />
          </form>
        ) : (
          <div className="input-request-hint">Add it from the CoWork OS desktop app.</div>
        )}
        {error && (
          <div className="input-request-hint protected-credential-error" role="alert">
            {error}
          </div>
        )}
        <div className="input-request-actions">
          <button type="button" className="input-request-dismiss" onClick={onDecline}>
            Not now
          </button>
          {canSave && (
            <button
              type="button"
              className="input-request-submit"
              disabled={!value || state !== "idle"}
              onClick={() => void save()}
            >
              {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : "Save"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
