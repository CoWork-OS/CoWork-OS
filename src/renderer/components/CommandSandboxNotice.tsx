import { useCallback, useEffect, useState } from "react";
import type { CommandSandboxStatus } from "../../shared/types";
import { hasHostMethod } from "../host/browser-capabilities";

/** What a computer without the macOS sandbox does with shell commands. macOS needs no notice. */
export function CommandSandboxText({ status }: { status: CommandSandboxStatus }) {
  if (status.type === "docker") {
    return (
      <p className="settings-hint">Shell commands run in a Docker container on this computer.</p>
    );
  }
  return (
    <p className="settings-hint warning">
      <strong>No sandbox for shell commands on this computer.</strong>{" "}
      {status.unsandboxedAllowed
        ? "Outside Full access, CoWork asks before each command, an approved command runs with your full user permissions, and unattended tasks can't run commands."
        : "Your administrator doesn't allow commands without one, so CoWork refuses them outside Full access."}{" "}
      Install and start Docker to run commands in a container instead.
    </p>
  );
}

/** Settings > Permissions: whether shell commands on this computer run in a sandbox. */
export function CommandSandboxNotice() {
  const [status, setStatus] = useState<CommandSandboxStatus | null>(null);
  const [checking, setChecking] = useState(false);

  const check = useCallback(async (recheck: boolean) => {
    if (!hasHostMethod("getCommandSandboxStatus")) return;
    setChecking(true);
    try {
      setStatus(await window.electronAPI.getCommandSandboxStatus({ recheck }));
    } catch {
      setStatus(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void check(false);
  }, [check]);

  if (!status || status.type === "macos") return null;
  return (
    <>
      <CommandSandboxText status={status} />
      {status.type === "none" && (
        <button
          type="button"
          className="button-small button-secondary"
          disabled={checking}
          onClick={() => void check(true)}
        >
          {checking ? "Checking…" : "Check again"}
        </button>
      )}
    </>
  );
}
