import { useEffect, useRef, useState } from "react";
import { hasHostMethods } from "../host/browser-capabilities";

/** Connect Trace: shows the code Trace Engine shows too, and waits until it is approved there. */
export function TraceEngineConnect({ onConnected }: { onConnected: () => Promise<void> | void }) {
  const [connecting, setConnecting] = useState(false);
  const [userCode, setUserCode] = useState<string | null>(null);
  const [status, setStatus] = useState<{ error: boolean; text: string } | null>(null);
  const active = useRef(false);
  const available = hasHostMethods("traceEngineConnectStart", "traceEngineConnectFinish");

  useEffect(
    () => () => {
      if (active.current) void window.electronAPI.traceEngineConnectCancel();
    },
    [],
  );

  const cancel = () => {
    active.current = false;
    void window.electronAPI.traceEngineConnectCancel();
  };

  const connect = async () => {
    active.current = true;
    setConnecting(true);
    setStatus(null);
    try {
      const started = await window.electronAPI.traceEngineConnectStart();
      if (!started.success) throw new Error(started.error);
      if (!active.current || !started.userCode) return;
      setUserCode(started.userCode);
      const finished = await window.electronAPI.traceEngineConnectFinish();
      if (!finished.success) throw new Error(finished.error);
      if (!active.current || !finished.connected) return;
      await onConnected();
      setStatus({ error: false, text: "Connected. The address and key are filled in below." });
    } catch (error) {
      if (!active.current) return;
      const text = error instanceof Error && error.message;
      setStatus({ error: true, text: text || "Could not connect to Trace Engine." });
    } finally {
      active.current = false;
      setConnecting(false);
      setUserCode(null);
    }
  };

  return (
    <div className="settings-section">
      <h3>Connect Trace</h3>
      <p className="settings-description">
        {userCode ? (
          <>
            Check that Trace Engine shows the code <strong>{userCode}</strong>, then approve it
            there.
          </>
        ) : (
          "Ask Trace Engine on this computer for a key. No key to copy."
        )}
      </p>
      <div className="settings-input-group">
        <button
          type="button"
          className="button-primary oauth-login-btn"
          onClick={connect}
          disabled={connecting || !available}
        >
          {connecting ? "Waiting for Trace Engine..." : "Connect Trace"}
        </button>
        {connecting && (
          <button type="button" className="button-small button-secondary" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
      {!available ? (
        <p className="settings-hint" role="status">
          Connect Trace is available in the desktop app. You can enter an API key below instead.
        </p>
      ) : status ? (
        <p
          className="settings-hint"
          role={status.error ? "alert" : "status"}
          style={status.error ? { color: "var(--color-error)" } : undefined}
        >
          {status.text}
        </p>
      ) : null}
    </div>
  );
}
