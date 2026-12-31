import { useCallback, useEffect, useState } from "react";
import {
  describeGpuMachineError,
  gpuMachineAddress,
  type GpuMachine,
  type GpuMachineCheckResult,
  type GpuMachineInput,
  type GpuMachineStatus,
} from "../../shared/gpu-machines";
import { hasHostMethods } from "../host/browser-capabilities";
import "./gpu-machine-settings.css";

interface Draft {
  id?: string;
  name: string;
  host: string;
  user: string;
  port: string;
  identityFile: string;
  hourlyUsd: string;
  baseFolder: string;
}

const EMPTY_DRAFT: Draft = {
  name: "",
  host: "",
  user: "",
  port: "",
  identityFile: "",
  hourlyUsd: "",
  baseFolder: "",
};

function draftOf(machine: GpuMachine): Draft {
  return {
    id: machine.id,
    name: machine.name,
    host: machine.host,
    user: machine.user ?? "",
    port: machine.port === undefined ? "" : String(machine.port),
    identityFile: machine.identityFile ?? "",
    hourlyUsd: machine.hourlyUsd === undefined ? "" : String(machine.hourlyUsd),
    baseFolder: machine.baseFolder ?? "",
  };
}

/** What the form holds as a machine. Accepts a pasted `ubuntu@203.0.113.5` in the address field. */
export function machineFromDraft(draft: Draft): GpuMachineInput {
  const typed = draft.host.trim().replace(/^ssh\s+/, "");
  const at = typed.lastIndexOf("@");
  const user = draft.user.trim() || (at > 0 ? typed.slice(0, at) : "");
  return {
    ...(draft.id ? { id: draft.id } : {}),
    name: draft.name.trim(),
    host: at > 0 ? typed.slice(at + 1) : typed,
    ...(user ? { user } : {}),
    ...(draft.port.trim() ? { port: Number(draft.port) } : {}),
    ...(draft.identityFile.trim() ? { identityFile: draft.identityFile.trim() } : {}),
    ...(draft.hourlyUsd.trim() ? { hourlyUsd: Number(draft.hourlyUsd) } : {}),
    ...(draft.baseFolder.trim() ? { baseFolder: draft.baseFolder.trim() } : {}),
  };
}

/** "1 × NVIDIA A10 (24 GB) · 1,380 GB free · ffmpeg, nvcc" */
export function describeMachineStatus(status: GpuMachineStatus): string {
  const groups = new Map<string, number>();
  for (const gpu of status.gpus) {
    const memory = gpu.memoryTotalMb ? ` (${Math.round(gpu.memoryTotalMb / 1024)} GB)` : "";
    const label = `${gpu.name}${memory}`;
    groups.set(label, (groups.get(label) ?? 0) + 1);
  }
  const gpus = [...groups].map(([label, count]) => `${count} × ${label}`).join(", ");
  return [
    gpus || "No NVIDIA GPU found",
    status.diskFreeGb === undefined ? "" : `${status.diskFreeGb.toLocaleString()} GB free`,
    status.tools.join(", "),
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Settings > Git & Machines > GPU Machines: computers the agent may use over SSH. Private keys stay
 * in their files; the person checks and trusts each machine's host key here.
 */
export function GpuMachineSettings() {
  const available = hasHostMethods("listGpuMachines", "saveGpuMachine", "checkGpuMachine");
  const [machines, setMachines] = useState<GpuMachine[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [checks, setChecks] = useState<Record<string, GpuMachineCheckResult | "checking">>({});
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const apply = useCallback((next: GpuMachine[]) => setMachines(next), []);

  useEffect(() => {
    if (!available) return;
    window.electronAPI
      .listGpuMachines()
      .then(apply)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [available, apply]);

  if (!available) {
    return (
      <div className="settings-section">
        <h3>GPU machines</h3>
        <p className="settings-description">
          GPU machines are set up in the CoWork OS desktop app.
        </p>
      </div>
    );
  }

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const check = async (id: string, ask: () => Promise<GpuMachineCheckResult>) => {
    setChecks((current) => ({ ...current, [id]: "checking" }));
    let result: GpuMachineCheckResult;
    try {
      result = await ask();
    } catch (e) {
      result = { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    setChecks((current) => ({ ...current, [id]: result }));
  };
  const connect = (id: string) => check(id, () => window.electronAPI.checkGpuMachine(id));

  const save = (form: Draft) => {
    const input = machineFromDraft(form);
    const problem = describeGpuMachineError(input);
    if (problem) {
      setError(problem);
      return;
    }
    void run(async () => {
      const next = await window.electronAPI.saveGpuMachine(input);
      apply(next);
      setDraft(null);
      const saved = next.find((machine) => machine.name === input.name);
      if (saved) void connect(saved.id);
    });
  };

  const field = (
    form: Draft,
    key: Exclude<keyof Draft, "id">,
    label: string,
    placeholder: string,
    hint?: string,
  ) => (
    <label className="settings-field">
      <span>{label}</span>
      <input
        type="text"
        className="settings-input"
        value={form[key]}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        disabled={busy}
        onChange={(event) => setDraft({ ...form, [key]: event.target.value })}
      />
      {hint ? <span className="settings-hint">{hint}</span> : null}
    </label>
  );

  return (
    <div className="gpu-machines">
      <div className="settings-section">
        <h3>GPU machines</h3>
        <p className="settings-description">
          Computers with GPUs that the agent can use over SSH, such as an instance you rent from
          Lambda or another provider, or your own workstation. The agent asks you before a task uses
          one for the first time. CoWork OS never starts or shuts down a machine: end the rental
          with your provider when you are done.
        </p>
      </div>

      {error ? (
        <div className="settings-error" role="alert">
          {error}
        </div>
      ) : null}

      <div className="settings-section">
        {machines === null ? (
          <div className="settings-loading">Loading machines…</div>
        ) : machines.length === 0 && !draft ? (
          <p className="settings-hint">No machines yet.</p>
        ) : (
          machines.map((machine) => {
            const result = checks[machine.id];
            return (
              <div key={machine.id} className="gpu-machine">
                <div className="gpu-machine-row">
                  <div className="gpu-machine-body">
                    <strong>{machine.name}</strong>
                    <span className="settings-hint">
                      <code>{gpuMachineAddress(machine)}</code>
                      {machine.hourlyUsd ? ` · $${machine.hourlyUsd} per hour (your price)` : ""}
                    </span>
                  </div>
                  <div className="gpu-machine-actions">
                    <button
                      type="button"
                      className="settings-button"
                      disabled={busy || result === "checking"}
                      onClick={() => void connect(machine.id)}
                    >
                      {result === "checking" ? "Connecting…" : "Check connection"}
                    </button>
                    <button
                      type="button"
                      className="settings-button"
                      disabled={busy}
                      onClick={() => {
                        setError("");
                        setDraft(draftOf(machine));
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="settings-button settings-button-danger"
                      disabled={busy}
                      onBlur={() => setConfirmRemove(null)}
                      onClick={() => {
                        if (confirmRemove !== machine.id) {
                          setConfirmRemove(machine.id);
                          return;
                        }
                        setConfirmRemove(null);
                        void run(async () =>
                          apply(await window.electronAPI.removeGpuMachine(machine.id)),
                        );
                      }}
                    >
                      {confirmRemove === machine.id ? "Remove from list" : "Remove"}
                    </button>
                  </div>
                </div>
                {result && result !== "checking" ? (
                  <CheckResult
                    result={result}
                    onTrust={(fingerprint) =>
                      void check(machine.id, () =>
                        window.electronAPI.trustGpuMachineHostKey({ id: machine.id, fingerprint }),
                      )
                    }
                  />
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {draft ? (
        <form
          className="gpu-machine-form"
          onSubmit={(event) => {
            event.preventDefault();
            save(draft);
          }}
        >
          <h3>{draft.id ? "Edit machine" : "Add a machine"}</h3>
          {field(draft, "name", "Name", "Lambda A10")}
          {field(
            draft,
            "host",
            "Address",
            "203.0.113.5",
            "An IP address, a host name, or a name from your SSH config.",
          )}
          <div className="gpu-machine-pair">
            {field(draft, "user", "User name", "ubuntu")}
            {field(draft, "port", "Port", "22")}
          </div>
          {field(
            draft,
            "identityFile",
            "Private key file",
            "~/.ssh/lambda.pem",
            "Leave empty to use your SSH agent or config. CoWork OS stores the path, never the key.",
          )}
          {field(
            draft,
            "baseFolder",
            "Folder on the machine",
            "~",
            "Optional. Task files and job logs go here. Choose your provider's persistent disk to " +
              "keep them after the machine is shut down.",
          )}
          {field(
            draft,
            "hourlyUsd",
            "Price per hour in US dollars",
            "",
            "Optional. What your provider charges for the whole machine. CoWork OS does not look this " +
              "up; it only uses your number to estimate what jobs cost.",
          )}
          <div className="gpu-machine-actions">
            <button
              type="submit"
              className="settings-button settings-button-primary"
              disabled={busy || !draft.name.trim() || !draft.host.trim()}
            >
              {busy ? "Saving…" : "Save and connect"}
            </button>
            <button
              type="button"
              className="settings-button"
              disabled={busy}
              onClick={() => {
                setError("");
                setDraft(null);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className="settings-button settings-button-primary gpu-machine-add"
          disabled={busy || machines === null}
          onClick={() => {
            setError("");
            setDraft(EMPTY_DRAFT);
          }}
        >
          Add machine
        </button>
      )}
    </div>
  );
}

function CheckResult({
  result,
  onTrust,
}: {
  result: GpuMachineCheckResult;
  onTrust: (fingerprint: string) => void;
}) {
  if (result.status) {
    return (
      <p className="settings-hint" role="status">
        Connected. {describeMachineStatus(result.status)}
      </p>
    );
  }
  const review = result.hostKeyReview;
  const fingerprint = review?.fingerprint;
  if (!review || !fingerprint) {
    return (
      <div className="settings-error" role="alert">
        {result.error ?? "The machine did not answer."}
      </div>
    );
  }
  return (
    <div className="gpu-machine-key" role="alert">
      <p>
        {review.issue === "changed"
          ? "This address presents a different key than before. That is normal after renting a new " +
            "machine at the same address, and a warning sign if it is the machine you used earlier."
          : "This is the first connection to this machine. Trust its key only if the fingerprint is " +
            "the one your provider or the machine itself shows."}
      </p>
      <p>
        {review.keyType} <code>{fingerprint}</code>
      </p>
      <button type="button" className="settings-button" onClick={() => onTrust(fingerprint)}>
        Trust this machine
      </button>
    </div>
  );
}
