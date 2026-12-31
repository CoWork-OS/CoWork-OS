import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Plus, Network, ChevronDown, ChevronRight, ArrowUpRight } from "lucide-react";
import {
  DEVICE_RUN_COORDINATOR,
  runFolder,
  runProgress,
  recoveryBox,
  MAX_STANDBYS,
  standbyKeys,
  type RunProgress,
  type DeviceRunDecision,
  type DeviceRunSnapshot,
} from "../../../shared/device-run";
import { classifyRunOutcome } from "../../../shared/run-outcome";
import {
  LOCAL_MANAGED_DEVICE_ID,
  type ManagedDevice,
  type InputRequestAnswer,
} from "../../../shared/types";
import {
  decide,
  deviceRequest,
  forgetRun,
  memberLabel,
  readMember,
  readRuns,
  refreshProtectedRuns,
  startRun,
  type Manifest,
  type Member,
} from "./coordinator";
import "./device-runs.css";

interface Props {
  devices: ManagedDevice[];
  onOpenTask: (taskId: string, remote?: { deviceId: string; deviceName: string }) => void;
}

function available(device: ManagedDevice) {
  return device.role === "local" || device.status === "connected";
}

function AssignmentRow({
  device,
  selected,
  toggle,
  busy,
}: {
  device: ManagedDevice;
  selected: boolean;
  toggle: () => void;
  busy: boolean;
}) {
  const [folders, setFolders] = useState<{ id: string; name: string }[]>();
  const online = available(device);
  useEffect(() => {
    if (!selected || !online) return;
    let active = true;
    setFolders(undefined);
    void deviceRequest(device.id, "workspace.list")
      .then((raw) => {
        const result = z
          .object({ workspaces: z.array(z.object({ id: z.string().uuid(), name: z.string() })) })
          .parse(raw);
        if (active) setFolders(result.workspaces);
      })
      .catch(() => {
        if (active) setFolders([]);
      });
    return () => {
      active = false;
    };
  }, [device.id, selected, online]);
  return (
    <div className="dr-row">
      <label>
        <input
          type="checkbox"
          checked={selected}
          onChange={toggle}
          disabled={busy || (!online && !selected)}
        />{" "}
        {device.name}
        {!online && " · Offline"}
      </label>
      {selected && (
        <>
          <div className="dr-line">
            <select
              aria-label={`Mode on ${device.name}`}
              name={`mode-${device.id}`}
              disabled={busy}
            >
              <option value="execute">Execute</option>
              <option value="plan">Plan</option>
            </select>
            <select
              aria-label={`Workspace on ${device.name}`}
              name={`workspace-${device.id}`}
              required
              defaultValue=""
              disabled={busy}
            >
              <option value="">
                {!folders
                  ? "Loading workspaces…"
                  : folders.length
                    ? "Choose workspace"
                    : "No workspace available"}
              </option>
              {folders?.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </div>
          <textarea
            aria-label={`Task on ${device.name}`}
            name={`prompt-${device.id}`}
            required
            maxLength={16000}
            rows={2}
            placeholder="What should this device do?"
            disabled={busy}
          />
        </>
      )}
    </div>
  );
}

function RunForm({
  devices,
  onStart,
  close,
}: Pick<Props, "devices"> & { onStart: (runs: Manifest[]) => void; close: () => void }) {
  const [protect, setProtect] = useState(false);
  const [sync, setSync] = useState(false);
  const [bucket, setBucket] = useState<string | null>();
  useEffect(() => {
    let active = true;
    void deviceRequest(LOCAL_MANAGED_DEVICE_ID, DEVICE_RUN_COORDINATOR.bucket, {})
      .then((result) => {
        const { label } = z.object({ label: z.string().nullable() }).parse(result);
        if (active) setBucket(label);
      })
      .catch(() => {
        if (active) setBucket(null);
      });
    return () => {
      active = false;
    };
  }, []);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready =
    selected.length >= 2 &&
    selected.length <= 12 &&
    selected.every((id) => devices.some((d) => d.id === id && available(d)));
  return (
    <form
      className="dr-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!ready || busy) return;
        const form = new FormData(event.currentTarget);
        const assignments = selected.map((deviceId) => ({
          deviceId,
          executionMode:
            form.get(`mode-${deviceId}`) === "plan" ? ("plan" as const) : ("execute" as const),
          workspaceId: String(form.get(`workspace-${deviceId}`) ?? ""),
          prompt: String(form.get(`prompt-${deviceId}`) ?? "").trim(),
        }));
        if (assignments.some((a) => !a.prompt)) return setError("Enter a task for each device.");
        const standby = String(form.get("standby") ?? "")
          .trim()
          .split(/\s+/);
        if (protect && (!bucket || !standbyKeys.safeParse(standby).success))
          return setError(
            `Enter 1 to ${MAX_STANDBYS} different standby public keys, one per line.`,
          );
        if (protect && !sync && !form.has("migrate") && !form.has("failover"))
          return setError("Select file sync or task migration to coordinate.");
        setBusy(true);
        setError("");
        try {
          onStart(
            await startRun(
              assignments,
              {
                sync: form.has("sync"),
                migrate: form.has("migrate") || form.has("failover"),
                ...(form.has("failover") ? { failover: true as const } : {}),
              },
              Number(form.get("hours")),
              form.has("cloud") && bucket ? bucket : undefined,
              protect && bucket ? { standby, coordinationBucket: bucket } : undefined,
            ),
          );
        } catch {
          setError(
            protect
              ? "Check bucket access and verify each standby key belongs to a different desktop. Check admin access to all workers."
              : "Could not start the run. Check local storage, connections and that each host supports device runs with admin access.",
          );
          setBusy(false);
        }
      }}
    >
      <p>Choose 2–12 devices to work in parallel with the Ask for approval profile.</p>
      {devices.map((device) => (
        <AssignmentRow
          key={device.id}
          device={device}
          selected={selected.includes(device.id)}
          busy={busy}
          toggle={() =>
            setSelected((ids) =>
              ids.includes(device.id) ? ids.filter((id) => id !== device.id) : [...ids, device.id],
            )
          }
        />
      ))}
      <div className="dr-row dr-options">
        <label>
          <input disabled={busy} type="checkbox" name="migrate" />
          Automatic task migration
        </label>
        <p>
          Move an interrupted task, a task queued for a minute, or a provider failure to another
          selected workspace when safe. Share its instructions and progress summary.
        </p>
        <label>
          <input disabled={busy} type="checkbox" name="failover" />
          Automatic offline failover
        </label>
        <p>
          Includes migration. After a minute offline, another participant can restart work from an
          encrypted checkpoint. Actions and approvals lock work to its original host.
        </p>
        <label>
          <input
            disabled={busy}
            type="checkbox"
            name="sync"
            checked={sync}
            onChange={(event) => setSync(event.target.checked)}
          />
          Sync files between agents
        </label>
        <p>
          Share files up to 8 GiB and entire folders with all selected devices. Updates reuse
          matching chunks. Keep sensitive data out of the outbox.
        </p>
        {sync &&
          (bucket ? (
            <>
              <label>
                <input disabled={busy} type="checkbox" name="cloud" />
                Sync through an encrypted cloud bucket
              </label>
              <p>
                Save revisions to <code>{bucket}</code>. This desktop can deliver saved files while
                the sender is offline. Bucket storage and transfer charges may apply.
              </p>
            </>
          ) : (
            bucket === null && (
              <p>
                For offline delivery, configure an S3 or Google Cloud Storage bucket with{" "}
                <code>COWORK_ROOM_BUCKET</code> on this desktop.
              </p>
            )
          ))}
        {bucket && (
          <>
            <label>
              <input
                disabled={busy}
                type="checkbox"
                checked={protect}
                onChange={(event) => setProtect(event.target.checked)}
              />
              Automatic coordinator failover
            </label>
            {protect && (
              <>
                <p>
                  Save encrypted checkpoints to <code>{bucket}</code>. Copy and verify the public
                  key from Coordinator recovery on each trusted desktop. Each can manage assignments
                  and read this run’s saved files. Paste up to {MAX_STANDBYS} keys, one per line.
                </p>
                <textarea
                  name="standby"
                  aria-label="Standby public key"
                  placeholder="One standby public key per line"
                  rows={3}
                  wrap="off"
                  spellCheck={false}
                  maxLength={420 * MAX_STANDBYS}
                  required
                  disabled={busy}
                />
                <p>
                  Register the run code on each standby and save an offline kit after starting. One
                  standby can take over after a minute without a renewal. Enable cloud file sync
                  above to recover saved outbox files too.
                </p>
              </>
            )}
          </>
        )}
        <label>
          Background coordination limit
          <select name="hours" defaultValue="24" disabled={busy}>
            <option value="1">1 hour</option>
            <option value="24">24 hours</option>
            <option value="72">3 days</option>
            <option value="168">7 days</option>
            <option value="720">30 days</option>
          </select>
        </label>
      </div>
      {devices.filter(available).length < 2 && <p>Connect another device below to start a run.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="dr-line">
        <button className="dp-filter-chip active" disabled={!ready || busy}>
          {busy ? "Starting…" : "Start run"}
        </button>
        <button type="button" className="dp-filter-chip" disabled={busy} onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Questions({
  input,
  submit,
  busy,
}: {
  input: DeviceRunSnapshot["inputs"][number];
  submit: (decision: DeviceRunDecision) => void;
  busy: boolean;
}) {
  const [answers, setAnswers] = useState<Record<string, InputRequestAnswer>>({});
  return (
    <div className="dr-review">
      {input.questions.map((q) => (
        <fieldset disabled={busy} key={q.id}>
          <legend>{q.question}</legend>
          {q.options.map((option) => (
            <label key={option.label}>
              <input
                type="radio"
                name={input.id + q.id}
                checked={answers[q.id]?.optionLabel === option.label}
                onChange={() => setAnswers({ ...answers, [q.id]: { optionLabel: option.label } })}
              />
              {option.label} {option.description}
            </label>
          ))}
          <textarea
            aria-label={q.question}
            rows={2}
            placeholder="Type an answer or result"
            maxLength={16000}
            value={answers[q.id]?.otherText ?? ""}
            onChange={(e) => setAnswers({ ...answers, [q.id]: { otherText: e.target.value } })}
          />
        </fieldset>
      ))}
      <button
        className="dp-filter-chip active"
        disabled={
          busy ||
          input.questions.some(
            (q) => !(answers[q.id]?.optionLabel || answers[q.id]?.otherText?.trim()),
          )
        }
        onClick={() => submit({ kind: "input", id: input.id, answers })}
      >
        Send answer
      </button>
    </div>
  );
}

function RunMember({
  runId,
  member,
  device,
  watching,
  onOpenTask,
}: Pick<Props, "onOpenTask"> & {
  watching?: boolean;
  runId: string;
  member: Member;
  device?: ManagedDevice;
}) {
  const [snapshot, setSnapshot] = useState<DeviceRunSnapshot>();
  const [message, setMessage] = useState("Syncing…");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const current = useRef(0);
  const { deviceId } = member;
  const online = !!device && available(device);

  useEffect(() => {
    if (!online) {
      // A reconnect must refresh the host before enabling a decision again.
      setMessage("Syncing…");
      return;
    }
    if (busy) return;
    const generation = ++current.current;
    let timer: number;
    async function sync() {
      try {
        const result = await readMember(runId, member);
        if (generation !== current.current) return;
        setSnapshot(result ?? undefined);
        setMessage(result ? "" : "Start unconfirmed. Check this device before trying again.");
      } catch {
        if (generation === current.current) setMessage("Sync unavailable. Retrying…");
      }
      if (generation === current.current) timer = window.setTimeout(sync, 5000);
    }
    void sync();
    return () => {
      current.current++;
      window.clearTimeout(timer);
    };
  }, [runId, member, online, busy, refresh]);

  async function submit(decision: DeviceRunDecision) {
    if (!snapshot || busy || !online || message) return;
    current.current++;
    setBusy(true);
    setNotice("");
    try {
      if (!(await decide(deviceId, snapshot, decision)))
        setNotice("Request changed or already handled. Check the latest status.");
    } catch {
      setNotice("Response unconfirmed. Check the device before responding again.");
    } finally {
      setMessage("Syncing…");
      setBusy(false);
    }
  }
  const missing = deviceId.match(/^unmapped:(\d+)$/);
  const state = missing
    ? "Pair or reconnect this worker"
    : online
      ? message
      : device
        ? "Offline · reconnect to sync"
        : "Device removed";
  const outcome = snapshot && classifyRunOutcome(snapshot);
  const attention =
    snapshot && (snapshot.approvals.length || snapshot.inputs.length || snapshot.reviewOnHost);
  return (
    <div className="dr-row">
      <div className="dr-line">
        <strong>
          {missing ? "Agent " + (Number(missing[1]) + 1) : (device?.name ?? deviceId)}
        </strong>
        <span
          className="dr-status"
          data-state={state ? "unknown" : attention ? "attention" : outcome?.kind}
        >
          {state || (snapshot && memberLabel(snapshot))}
        </span>
        {online && !busy && (
          <button className="dp-section-link" onClick={() => setRefresh((n) => n + 1)}>
            Refresh
          </button>
        )}
      </div>
      {snapshot && (
        <button
          className="dp-section-link dr-title"
          disabled={!online || !!state}
          onClick={() =>
            onOpenTask(
              snapshot.taskId,
              deviceId === LOCAL_MANAGED_DEVICE_ID
                ? undefined
                : { deviceId, deviceName: device!.name },
            )
          }
        >
          {snapshot.title} <ArrowUpRight size={13} aria-hidden="true" />
        </button>
      )}
      {notice && <p role="status">{notice}</p>}
      {watching && attention && !state ? (
        <p>Review this request on the active coordinator or worker.</p>
      ) : (
        snapshot &&
        !state && (
          <>
            {snapshot.reviewOnHost && (
              <p>Open this task on the original device for the full review.</p>
            )}
            {snapshot.approvals.map((a) => (
              <div className="dr-review" key={a.revisionHash}>
                <strong>{a.description}</strong>
                {a.command ? (
                  <>
                    <pre>{a.command}</pre>
                    {a.cwd && <p>Working folder · {a.cwd}</p>}
                    <details>
                      <summary>Operation details</summary>
                      <pre>{a.details}</pre>
                    </details>
                  </>
                ) : (
                  <pre>{a.details}</pre>
                )}
                <div className="dr-line">
                  {[false, true].map((approved) => (
                    <button
                      key={String(approved)}
                      className="dp-filter-chip"
                      disabled={busy}
                      onClick={() =>
                        void submit({
                          kind: "approval",
                          id: a.id,
                          revisionHash: a.revisionHash,
                          approved,
                        })
                      }
                    >
                      {approved ? "Allow once" : "Deny"}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {snapshot.inputs.map((input) => (
              <Questions key={input.id} input={input} busy={busy} submit={submit} />
            ))}
            {outcome?.nextAction === "reconcile" && (
              <p>Check whether the change took effect before trying again.</p>
            )}
          </>
        )
      )}
    </div>
  );
}

function transferSize(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + " KiB";
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + " MiB";
  return (bytes / 1024 ** 3).toFixed(2) + " GiB";
}

function KitActions({ runId }: { runId: string }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function manage(save: boolean) {
    setBusy(true);
    setNotice("");
    try {
      const result = await deviceRequest(
        LOCAL_MANAGED_DEVICE_ID,
        save ? DEVICE_RUN_COORDINATOR.exportKit : DEVICE_RUN_COORDINATOR.verifyKit,
        { runId },
      );
      if (z.object({ verified: z.literal(true) }).safeParse(result).success)
        setNotice(
          save
            ? "Kit saved and verified against the current checkpoint."
            : "Kit verified against the current checkpoint.",
        );
    } catch {
      setNotice(
        save
          ? "Kit could not be verified. Use new filenames in separate folders outside CoWork OS and check the bucket."
          : "Check both kit files and access to the original bucket.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <strong>Offline recovery kit</strong>
      <p>
        Save both files now to recover even if every profile is lost. Keep the unlock file offline,
        separate from the encrypted file. Together they grant access to this run with the original
        bucket.
      </p>
      <div className="dr-line">
        <button
          className="dp-filter-chip"
          type="button"
          disabled={busy}
          onClick={() => manage(true)}
        >
          Save recovery kit
        </button>
        <button
          className="dp-filter-chip"
          type="button"
          disabled={busy}
          onClick={() => manage(false)}
        >
          Verify kit
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}

function Coordination({ run, devices, onOpenTask }: Props & { run: Manifest }) {
  const [progress, setProgress] = useState<RunProgress>();
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [changing, setChanging] = useState(false);
  async function change(method: string) {
    setChanging(true);
    try {
      const result = await deviceRequest(LOCAL_MANAGED_DEVICE_ID, method, { runId: run.runId });
      setProgress(runProgress.parse(result));
      setRefresh((n) => n + 1);
    } catch {
      setError(true);
    } finally {
      setChanging(false);
    }
  }
  useEffect(() => {
    let active = true;
    let timer: number;
    async function read() {
      try {
        const result = runProgress.parse(
          await deviceRequest(LOCAL_MANAGED_DEVICE_ID, DEVICE_RUN_COORDINATOR.inspect, {
            runId: run.runId,
          }),
        );
        if (!active) return;
        setProgress(result);
        setError(false);
        if (
          result.state !== "active" &&
          result.state !== "paused" &&
          result.continuity?.role !== "unavailable"
        ) {
          // A different coordinator can restart a saved-file restore.
          if (run.protectedRun) timer = window.setTimeout(read, 15000);
          return;
        }
      } catch {
        if (active) setError(true);
      }
      if (active) timer = window.setTimeout(read, 3000);
    }
    void read();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [run.runId, run.protectedRun, run.watching, refresh]);
  const name = (slot: number) =>
    devices.find((d) => d.id === run.members[slot - 1]?.deviceId)?.name ?? "Unavailable device";
  return (
    <div className="dr-review dr-progress">
      <div className="dr-line">
        <strong>
          {[
            progress?.cloud?.restoring
              ? "File recovery"
              : run.options?.failover
                ? "Auto migration and failover"
                : run.options?.migrate && "Auto migration",
            run.options?.sync && "File sync",
          ]
            .filter(Boolean)
            .join(" · ")}
        </strong>
        {progress && (
          <span>
            {progress.state}
            {run.options?.sync &&
              ` · ${progress.delivered} revision${progress.delivered === 1 ? "" : "s"} shared`}
          </span>
        )}
        {(!progress?.continuity || progress.continuity.role === "leader") &&
          (progress?.state === "active" || progress?.state === "paused") && (
            <>
              <button
                className="dp-section-link"
                disabled={changing}
                onClick={() =>
                  change(
                    progress.state === "active"
                      ? DEVICE_RUN_COORDINATOR.pause
                      : DEVICE_RUN_COORDINATOR.resume,
                  )
                }
              >
                {progress.state === "active" ? "Pause coordination" : "Resume coordination"}
              </button>
              <button
                className="dp-section-link"
                disabled={changing}
                onClick={() => change(DEVICE_RUN_COORDINATOR.stop)}
              >
                Stop coordination
              </button>
            </>
          )}
      </div>
      {progress?.continuity && (
        <div className="dr-row">
          <strong>
            {
              {
                leader: "Coordinating here",
                standby: "Standby · watching for takeover",
                unavailable: "Coordinator unavailable · checking ownership",
                ended: "Coordination ended",
              }[progress.continuity.role]
            }{" "}
            · Term {progress.continuity.term}
          </strong>
          <span>
            {progress.continuity.bucket} · Checkpoint {progress.continuity.revision}
          </span>
          {progress.continuity.role === "leader" &&
            progress.continuity.standbys?.map(({ slot, workers, recovered }) => (
              <span
                className="dr-status"
                key={recovered ?? slot}
                data-state={workers === run.members.length ? "verified" : "attention"}
              >
                {slot === 0
                  ? `Recovered desktop ${recovered}`
                  : slot === 1
                    ? "Original coordinator"
                    : `Standby ${slot - 1}`}{" "}
                ·{" "}
                {workers === undefined
                  ? "No recent check-in"
                  : `${workers} of ${run.members.length} workers connected`}
              </span>
            ))}
          <details>
            <summary>Coordinator recovery code</summary>
            <p>
              Register this code on each designated desktop using Coordinator recovery. Confirm each
              standby checks in. The code requires an enrolled profile.
            </p>
            <textarea
              aria-label="Coordinator recovery code"
              readOnly
              rows={2}
              onFocus={(e) => e.target.select()}
              value={progress.continuity.ticket}
            />
          </details>
          {progress.continuity.role !== "unavailable" && (
            <KitActions key={run.runId} runId={run.runId} />
          )}
        </div>
      )}
      {progress?.state === "paused" && (
        <p>
          File sync and migration are paused. Running tasks and transfers already in progress can
          finish.
        </p>
      )}
      {progress?.cloud && (
        <div className="dr-row">
          <strong>
            {progress.cloud.restoring ? "Restoring from " : "Encrypted sync · "}
            {progress.cloud.label}
          </strong>
          <span>
            {progress.cloud.saved} saved · {progress.cloud.pending} pending ·{" "}
            {transferSize(progress.cloud.uploaded)} uploaded · {transferSize(progress.cloud.reused)}{" "}
            reused in storage · {transferSize(progress.cloud.downloaded)} retrieved for delivery
          </span>
          <p>
            {progress.continuity && ["standby", "unavailable"].includes(progress.continuity.role)
              ? "Disconnecting this standby leaves the active run in place."
              : progress.continuity
                ? "Removing this run ends recovery for all coordinators."
                : "Removing this run erases the local restore index."}{" "}
            Encrypted objects stay in the bucket.
          </p>
          {progress.cloud.saved > 0 &&
            (progress.state === "finished" || progress.state === "stopped") && (
              <>
                <button
                  type="button"
                  className="dp-section-link"
                  disabled={changing}
                  onClick={() => change(DEVICE_RUN_COORDINATOR.restore)}
                >
                  Restore saved revisions
                </button>
                <p>
                  Check all original inboxes for up to 24 hours. Restore missing copies and keep
                  local edits. Recovery leaves tasks alone.
                </p>
              </>
            )}
        </div>
      )}
      {progress?.sentBytes !== undefined && (
        <div className="dr-line">
          <span>
            {transferSize(progress.sentBytes)} sent · {transferSize(progress.reusedBytes ?? 0)}{" "}
            reused on receiving devices
          </span>
        </div>
      )}
      {progress?.transfer && (
        <div className="dr-line" role="status">
          <progress
            aria-label="File transfer"
            value={progress.transfer.bytes}
            max={progress.transfer.total}
          />
          <span>
            {progress.transfer.index &&
              `File ${progress.transfer.index} of ${progress.transfer.count} · `}
            {transferSize(progress.transfer.bytes)} of {transferSize(progress.transfer.total)}
          </span>
        </div>
      )}
      {run.options?.sync && (
        <details>
          <summary>Shared folders</summary>
          <p>
            Publish in <code>{runFolder(run.runId)}/outbox</code>. Find copies in{" "}
            <code>{runFolder(run.runId)}/inbox</code>.
          </p>
          <p>
            {run.options.incremental
              ? "Up to 16 top-level items, 1,024 entries including subfolders, 8 GiB per file and 16 GiB combined. Keep the same path to reuse unchanged files and 512 KiB chunks."
              : run.options.folders
                ? "Up to 16 top-level items, 1,024 entries including subfolders, 2 GiB per file and 4 GiB combined. Each folder arrives together with its supported files."
                : run.options.chunked
                  ? "Up to 16 files, 256 MiB each and 1 GiB combined. Supports text, images, documents, audio, video, archives and binary data."
                  : "Up to 16 text files per outbox, 64 KiB each and 256 KiB combined."}{" "}
            Edits create new copies.
          </p>
          {run.members.map((m, i) => (
            <div key={m.deviceId}>
              Agent {i + 1} · {name(i + 1)}
            </div>
          ))}
        </details>
      )}
      {error && <p role="alert">Coordination status unavailable.</p>}
      {progress?.recovery?.map((message, i) => (
        <p key={i}>
          {name(i + 1)} · {message}
        </p>
      ))}
      {progress?.notice && <p role="status">{progress.notice}</p>}
      {progress?.moves.map((move) => {
        const member = run.members[move.to - 1];
        return (
          <div key={move.runId}>
            <strong>
              {move.offline && "Offline failover · "}
              {move.confirmed ? "Moved" : "Moving"} from {name(move.from)} to {name(move.to)}
            </strong>
            {move.confirmed && member && (
              <RunMember
                runId={move.runId}
                member={member}
                watching={run.watching}
                onOpenTask={onOpenTask}
                device={devices.find((d) => d.id === member.deviceId)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function CoordinatorRecovery({ registered }: { registered: (runId: string) => void }) {
  const [config, setConfig] = useState<{ label: string; box: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void (async () => {
      const { label } = z
        .object({ label: z.string() })
        .parse(await deviceRequest(LOCAL_MANAGED_DEVICE_ID, DEVICE_RUN_COORDINATOR.bucket, {}));
      const { box } = z
        .object({ box: recoveryBox })
        .parse(
          await deviceRequest(LOCAL_MANAGED_DEVICE_ID, DEVICE_RUN_COORDINATOR.recoveryKey, {}),
        );
      setConfig({ label, box });
    })().catch(() =>
      setError("Configure COWORK_ROOM_BUCKET and unlock this profile to use coordinator recovery."),
    );
  }, []);
  return (
    <div className="dr-row">
      {config && (
        <form
          className="dr-review"
          onSubmit={async (event) => {
            event.preventDefault();
            const ticket = String(new FormData(event.currentTarget).get("ticket") ?? "").trim();
            setBusy(true);
            try {
              const { runId } = z.object({ runId: z.string().uuid() }).parse(
                await deviceRequest(LOCAL_MANAGED_DEVICE_ID, DEVICE_RUN_COORDINATOR.enroll, {
                  bucket: config.label,
                  ticket,
                }),
              );
              registered(runId);
            } catch {
              setError(
                "Check the run code, original bucket and authorized profile. The run may already be registered.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <strong>Use this desktop as a standby</strong>
          <p>
            Pair this desktop with the workers and configure the same bucket on all desktops. Share
            this public key with the coordinator when starting the run.
          </p>
          <textarea
            aria-label="This desktop’s public recovery key"
            readOnly
            rows={2}
            value={config.box}
            onFocus={(e) => e.target.select()}
          />
          <p>
            Enter the recovery code directly from the trusted coordinator. This grants the run
            access to paired workers. Keep this desktop running to take over automatically.
          </p>
          <textarea
            name="ticket"
            required
            rows={2}
            aria-label="Run recovery code"
            placeholder="Run recovery code"
            maxLength={80}
          />
          <div className="dr-line">
            <code>{config.label}</code>
            <button className="dp-filter-chip active" disabled={busy}>
              Register standby
            </button>
          </div>
          <div className="dr-row">
            <strong>Recover on a replacement desktop</strong>
            <p>
              Choose the encrypted recovery file and its separate unlock file from a trusted kit.
              Pair with the original workers. An active coordinator keeps control.
            </p>
            <div className="dr-line">
              <button
                type="button"
                className="dp-filter-chip"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    const result = await deviceRequest(
                      LOCAL_MANAGED_DEVICE_ID,
                      DEVICE_RUN_COORDINATOR.importKit,
                      { bucket: config.label },
                    );
                    if (!z.object({ cancelled: z.literal(true) }).safeParse(result).success)
                      registered(z.object({ runId: z.string().uuid() }).parse(result).runId);
                  } catch {
                    setError(
                      "Check both kit files and the original bucket. The run may already be registered or removed.",
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Recover from kit
              </button>
            </div>
          </div>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function DeviceRuns({ devices, onOpenTask }: Props) {
  const [runs, setRuns] = useState(() => {
    try {
      return readRuns();
    } catch {
      return null;
    }
  });
  const [recovery, setRecovery] = useState(false);
  const [creating, setCreating] = useState(false);
  const [active, setActive] = useState(runs?.[0]?.runId);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    async function refresh() {
      try {
        const next = await refreshProtectedRuns();
        if (live)
          setRuns((previous) =>
            previous && JSON.stringify(previous) !== JSON.stringify(next) ? next : previous,
          );
      } catch {
        /* Older hosts can still show local history. */
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, []);
  const run = runs?.find((r) => r.runId === active);
  const Icon = run ? ChevronDown : ChevronRight;
  if (!runs) return <p role="alert">Device run history is unavailable on this computer.</p>;
  return (
    <section className="dr-panel" aria-label="Device runs">
      <div className="dr-line">
        <Network size={16} />
        <span className="dp-section-label">Device runs</span>
        {!!runs.length && (
          <>
            <button
              aria-expanded={!!run}
              className="dp-section-link"
              onClick={() => setActive(run ? undefined : runs[0].runId)}
            >
              <Icon size={16} /> {run ? "Hide" : "Show"}
            </button>
            <select
              aria-label="Run history"
              value={active ?? runs[0].runId}
              onChange={(event) => setActive(event.target.value)}
            >
              {runs.map((r) => (
                <option value={r.runId} key={r.runId}>
                  {new Date(r.startedAt).toLocaleString()} · {r.members.length} devices
                </option>
              ))}
            </select>
          </>
        )}
        {!creating && (
          <button
            className="dp-section-link"
            aria-expanded={recovery}
            onClick={() => setRecovery(!recovery)}
          >
            Coordinator recovery
          </button>
        )}
        {!creating && (
          <button className="dp-filter-chip dr-new" onClick={() => setCreating(true)}>
            <Plus size={14} /> New device run
          </button>
        )}
      </div>
      {recovery && !creating && (
        <CoordinatorRecovery
          registered={(id) => {
            setRecovery(false);
            setActive(id);
            void refreshProtectedRuns()
              .then(setRuns)
              .catch(() => setError("Could not load the registered run."));
          }}
        />
      )}
      {creating && (
        <RunForm
          devices={devices}
          close={() => setCreating(false)}
          onStart={(history) => {
            setRuns(history);
            setActive(history[0]?.runId);
            setCreating(false);
          }}
        />
      )}
      {run && (
        <>
          {run.options && (
            <Coordination key={run.runId} run={run} devices={devices} onOpenTask={onOpenTask} />
          )}
          {run.members.map((member) => (
            <RunMember
              key={run.runId + member.deviceId}
              runId={run.runId}
              member={member}
              watching={run.watching}
              device={devices.find((d) => d.id === member.deviceId)}
              onOpenTask={onOpenTask}
            />
          ))}
          <button
            className="dp-section-link"
            onClick={async () => {
              try {
                if (
                  run.protectedRun &&
                  !run.watching &&
                  !window.confirm(
                    "End recovery for every coordinator? Saved kits and recovery codes will stop working. Worker tasks and bucket objects will remain.",
                  )
                )
                  return;
                if (run.options)
                  await deviceRequest(
                    LOCAL_MANAGED_DEVICE_ID,
                    run.watching ? DEVICE_RUN_COORDINATOR.withdraw : DEVICE_RUN_COORDINATOR.forget,
                    {
                      runId: run.runId,
                    },
                  );
                const next = forgetRun(run.runId);
                setRuns(next);
                setActive(next[0]?.runId);
              } catch {
                setError("Could not update device run history.");
              }
            }}
          >
            {run.watching
              ? "Disconnect this standby"
              : run.protectedRun
                ? "End recovery for all coordinators and remove run"
                : run.options
                  ? "Stop coordination and remove (keep tasks)"
                  : "Remove from this list (keep tasks)"}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
