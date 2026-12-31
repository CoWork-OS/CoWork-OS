import { useState, type FormEvent } from "react";
import {
  latest,
  effectiveJob,
  ownership,
  approvalFor,
  heads,
  mergeText,
  mediaLimit,
  type RoomView,
  type Command,
  type Job,
  type RoomEvent,
} from "../../../shared/team-room";

export type OpenRoomTask = (
  taskId: string,
  remote?: { deviceId: string; deviceName: string },
) => void;
export type RoomProps = {
  onOpenTask?: OpenRoomTask;
  room: RoomView;
  send: (cmd: Command) => Promise<boolean>;
};
const words = (value: FormDataEntryValue | null) =>
  String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const field = (f: FormData, name: string) => String(f.get(name) ?? "").trim();
type Assignment = RoomEvent & { data: Job };
function assignments(room: RoomView) {
  return room.events
    .filter((e): e is Assignment => e.data.kind === "assign")
    .map((e) => ({ ...e, data: effectiveJob(room.events, e.id, e.data) }));
}
function Graph({
  room,
  jobs,
  onOpenTask,
}: {
  room: RoomView;
  jobs: Assignment[];
  onOpenTask?: OpenRoomTask;
}) {
  const [picked, setPicked] = useState("");
  const active = jobs.find((j) => j.id === picked);
  const target = active && room.charter.members[active.data.target - 1];
  const selected = active && latest(room.events, active.id);
  const taskId = selected?.task;
  const deviceId = target && room.links?.[target.slot - 1];
  const related = new Set([
    picked,
    ...(active?.data.after ?? []),
    ...jobs.filter((j) => j.data.after.includes(picked)).map((j) => j.id),
  ]);
  if (!jobs.length)
    return (
      <p>
        Assign a task to start a dependency graph. Each device acknowledges work before it starts.
      </p>
    );
  const levels = new Map<string, number>();
  for (const job of jobs)
    levels.set(job.id, 1 + Math.max(0, ...job.data.after.map((k) => levels.get(k) ?? 0)));
  const count = new Map<number, number>();
  const points = new Map(
    jobs.map((j) => {
      const col = levels.get(j.id)!;
      const row = count.get(col) ?? 0;
      count.set(col, row + 1);
      return [j.id, { x: (col - 1) * 240 + 5, y: row * 96 + 5 }];
    }),
  );
  const w = Math.max(...levels.values()) * 240,
    h = Math.max(...count.values()) * 96;
  return (
    <>
      <div className="tr-scroll" aria-label="Task dependencies">
        <div style={{ position: "relative", width: w, height: h }}>
          <svg width={w} height={h} aria-hidden="true">
            {jobs.flatMap((j) =>
              j.data.after.map((id) => {
                const a = points.get(id),
                  b = points.get(j.id)!;
                if (!a) return null;
                return (
                  <path
                    key={id + j.id}
                    d={`M${a.x + 200} ${a.y + 38} C${a.x + 224} ${a.y + 38} ${b.x - 24} ${b.y + 38} ${b.x} ${b.y + 38}`}
                    fill="none"
                    stroke={
                      id === picked || j.id === picked ? "var(--color-accent)" : "currentColor"
                    }
                    strokeWidth={2}
                  />
                );
              }),
            )}
          </svg>
          {jobs.map((j) => {
            const { x, y } = points.get(j.id)!;
            const report = latest(room.events, j.id);
            const state = report?.waiting
              ? "awaiting " + report.waiting
              : (report?.stage ?? (room.stopped ? "stopped" : "queued"));
            return (
              <button
                key={j.id}
                className="tr-node"
                title={
                  room.charter.members[j.data.target - 1]?.name +
                  " · " +
                  state +
                  " — " +
                  j.data.text
                }
                data-state={report?.waiting ? "waiting" : state}
                aria-pressed={picked === j.id}
                style={{ left: x, top: y, opacity: picked && !related.has(j.id) ? 0.5 : 1 }}
                onClick={() => setPicked(j.id === picked ? "" : j.id)}
              >
                <small>
                  {room.charter.members[j.data.target - 1]?.name} · {state}
                </small>
                <strong>{j.data.text}</strong>
              </button>
            );
          })}
        </div>
      </div>
      {active && (
        <div className="dr-review">
          <strong>{active.data.text}</strong>
          {active.data.standby && (
            <p>
              {ownership(room.events, active.id)
                ? active.data.target === active.data.standby
                  ? "Recovered on backup"
                  : "Reserved on original device"
                : "Automatic failover to " + room.charter.members[active.data.standby - 1].name}
            </p>
          )}
          {selected?.waiting && (
            <p>
              Waiting for {selected.waiting} on {target?.name}.
            </p>
          )}
          {taskId && target && onOpenTask && (deviceId || target.slot === room.slot) && (
            <button
              className="dp-section-link"
              onClick={() =>
                onOpenTask(
                  taskId,
                  target.slot !== room.slot && deviceId
                    ? { deviceId, deviceName: target.name }
                    : undefined,
                )
              }
            >
              Open task on {target.name}
            </button>
          )}
          <p>
            {active.data.mode} ·{" "}
            {active.data.deadline
              ? new Date(active.data.deadline).toLocaleString()
              : "Room deadline"}{" "}
            {active.data.branch &&
              " · " + active.data.branch + " @ " + active.data.commit?.slice(0, 10)}
          </p>
          {active.data.fields.length > 0 && <p>Result fields · {active.data.fields.join(", ")}</p>}
          {room.events.map((e) =>
            "job" in e.data && e.data.job === active.id && "text" in e.data && e.data.text ? (
              <pre key={e.id}>{e.data.text}</pre>
            ) : null,
          )}
        </div>
      )}
    </>
  );
}
export function Work({ room, send, onOpenTask }: RoomProps) {
  const jobs = assignments(room);
  const me = room.charter.members[room.slot - 1];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget,
      f = new FormData(form);
    const target = Number(f.get("target")) || undefined;
    const deadline = field(f, "deadline");
    const ok = await send({
      kind: "assign",
      text: field(f, "job"),
      mode: f.get("execute") ? "execute" : "plan",
      target,
      key: crypto.randomUUID(),
      after: f.getAll("after").map(String),
      fields: words(f.get("fields")),
      model: field(f, "model") || undefined,
      skill: field(f, "skill") || undefined,
      memory: Number(f.get("memory")) || undefined,
      gpu: f.has("gpu"),
      standby: Number(f.get("standby")) || undefined,
      approval: room.management?.approval || f.has("approval"),
      branch: f.has("branch"),
      checkpoint: field(f, "checkpoint") || undefined,
      deadline: deadline ? Date.parse(deadline) : undefined,
    });
    if (ok) form.reset();
  }
  return (
    <>
      {!room.stopped &&
        room.slot === 1 &&
        jobs
          .filter(
            (j) =>
              (j.data.approval || room.management?.approval) &&
              !room.paused &&
              !latest(room.events, j.id)?.task &&
              approvalFor(room.events, j.id) === undefined &&
              (!j.data.deadline || j.data.deadline > Date.now()),
          )
          .map((j) => (
            <div className="dr-review" key={j.id}>
              <strong>
                Start {j.data.mode} work on {room.charter.members[j.data.target - 1].name}?
              </strong>
              <pre>{j.data.text}</pre>
              <details>
                <summary>Assignment details</summary>
                <pre>{JSON.stringify(j.data, null, 2)}</pre>
              </details>
              <div className="dr-line">
                {[true, false].map((allow) => (
                  <button
                    key={String(allow)}
                    className="dp-filter-chip"
                    onClick={() => send({ kind: "decision", job: j.id, allow })}
                  >
                    {allow ? "Approve assignment" : "Deny assignment"}
                  </button>
                ))}
              </div>
            </div>
          ))}
      <Graph jobs={jobs} room={room} onOpenTask={onOpenTask} />
      {!room.stopped && !room.paused && ["owner", "dispatcher"].includes(me.role) && (
        <form className="dr-row" onSubmit={submit}>
          <textarea
            required
            maxLength={6000}
            aria-label="Room assignment"
            name="job"
            rows={2}
            placeholder="What should an agent deliver?"
          />
          <div className="dr-line">
            <select name="target" aria-label="Assign to">
              <option value="">Best available device</option>
              {room.charter.members
                .filter((m) => m.role !== "observer")
                .map((m) => (
                  <option key={m.slot} value={m.slot}>
                    {m.name}
                  </option>
                ))}
            </select>
            <input name="skill" placeholder="Required skill" aria-label="Required skill" />
            <label>
              <input type="checkbox" name="execute" />
              Execute with approvals
            </label>
            <button className="dp-filter-chip active">Assign task</button>
          </div>
          <div className="dr-line">
            <label>
              Offline failover
              <select name="standby" aria-label="Offline failover">
                <option value="">Off</option>
                {room.charter.members
                  .filter((m) => m.role !== "observer")
                  .map((m) => (
                    <option key={m.slot} value={m.slot}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                name="approval"
                disabled={room.management?.approval}
                defaultChecked={room.management?.approval}
              />
              Require owner approval before starting
            </label>
          </div>
          <details>
            <summary>Dependencies, results and resources</summary>
            <div className="dr-row">
              <p>
                Use a directly paired backup with the same capabilities. After 60 seconds offline,
                it can take over from the last shared checkpoint. The first action reserves the
                original device. Git worktrees and delegated credentials need a fixed device.
              </p>
              {jobs.length > 0 && (
                <label>
                  Start after
                  <select multiple name="after">
                    {jobs.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.data.text.slice(0, 64)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="dr-line">
                <label>
                  Deadline
                  <input name="deadline" type="datetime-local" />
                </label>
                <input
                  name="fields"
                  aria-label="Required JSON string fields"
                  placeholder="JSON fields, comma separated"
                />
                <input name="model" aria-label="Required model" placeholder="Exact model" />
                <input
                  name="memory"
                  aria-label="Required free memory"
                  type="number"
                  min="0"
                  placeholder="Free GiB"
                />
                <label>
                  <input type="checkbox" name="gpu" />
                  GPU required
                </label>
              </div>
              <label>
                <input type="checkbox" name="branch" />
                Hand off the current clean Git branch to an isolated worktree
              </label>
              <p>Both repositories need the same commit. Uncommitted files stay local.</p>
              <select name="checkpoint" aria-label="Continue from checkpoint">
                <option value="">Start fresh</option>
                {room.events.map((e) =>
                  e.data.kind === "checkpoint" &&
                  ["completed", "expired", "failed", "cancelled"].includes(
                    latest(room.events, e.data.job)?.stage ?? "",
                  ) ? (
                    <option key={e.id} value={e.id}>
                      Continue · {e.data.text.slice(0, 65)}
                    </option>
                  ) : null,
                )}
              </select>
            </div>
          </details>
        </form>
      )}
    </>
  );
}

function download(name: string, data: string) {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
export function Documents({ room, send }: RoomProps) {
  const [problem, warn] = useState(false);
  async function attach(file?: File) {
    if (!file) return;
    warn(false);
    try {
      if (file.size > mediaLimit) throw new Error();
      const text = btoa(
        Array.from(new Uint8Array(await file.arrayBuffer()), (byte) =>
          String.fromCharCode(byte),
        ).join(""),
      );
      if (!(await send({ kind: "attachment", name: file.name, text }))) warn(true);
    } catch {
      warn(true);
    }
  }
  const [draft, setDraft] = useState<{
    name: string;
    text: string;
    parents: string[];
    conflict?: boolean;
  }>();
  const docs = room.events.filter(
    (e): e is RoomEvent & { data: Extract<RoomEvent["data"], { kind: "document" }> } =>
      e.data.kind === "document",
  );
  const names = [...new Set(docs.map((e) => e.data.name))];
  const writable =
    !room.stopped && !room.paused && room.charter.members[room.slot - 1].role !== "observer";
  return (
    <>
      <p>
        Shared text files keep every version. If two devices edit offline, review both copies before
        publishing a merge.
      </p>
      {!room.bucket && (
        <details>
          <summary>Set up cloud backup</summary>
          <p>
            Set COWORK_ROOM_BUCKET to s3://bucket/prefix or gs://bucket/prefix on this host. For S3
            also set COWORK_ROOM_BUCKET_REGION. Use the host’s AWS credentials or Google Application
            Default Credentials and restart CoWork OS. Enable each room separately.
          </p>
        </details>
      )}
      {room.bucket && (
        <div className="dr-row">
          <strong>Cloud backup</strong>
          <code>{room.bucket.label}</code>
          <span>
            {room.bucket.busy
              ? "Verifying files…"
              : room.bucket.failed
                ? "Backup pending. Check permissions and credentials. Retrying in one minute."
                : room.bucket.enabled
                  ? room.bucket.count +
                    " encrypted files verified" +
                    (room.bucket.time ? " · " + new Date(room.bucket.time).toLocaleString() : "")
                  : "Off"}
          </span>
          {room.management && !room.management.cloud && (
            <p>Bucket backups are disabled by organization policy.</p>
          )}
          <div className="dr-line">
            <button
              className="dp-filter-chip"
              disabled={
                !room.bucket.enabled &&
                (room.stopped || room.paused || (!!room.management && !room.management.cloud))
              }
              onClick={() =>
                send({ kind: "cloud", action: room.bucket!.enabled ? "disable" : "enable" })
              }
            >
              {room.bucket.enabled ? "Disable cloud backup" : "Enable cloud backup"}
            </button>
            {room.bucket.enabled && (
              <button
                className="dp-section-link"
                disabled={
                  room.bucket.busy ||
                  room.stopped ||
                  room.paused ||
                  (!!room.management && !room.management.cloud)
                }
                onClick={() => send({ kind: "cloud", action: "verify" })}
              >
                Verify all files now
              </button>
            )}
          </div>
        </div>
      )}
      {room.canMirror && (
        <div className="dr-line">
          <button className="dp-section-link" onClick={() => send({ kind: "mirror" })}>
            Back up shared files to mounted storage
          </button>
          {room.mirror && (
            <span>
              {room.mirror.count} encrypted files verified ·{" "}
              {new Date(room.mirror.time).toLocaleTimeString()}
            </span>
          )}
        </div>
      )}
      {writable && (
        <label>
          Share a PNG, JPEG, WebP or PDF up to 192 KiB with all members
          <input
            aria-label="Share attachment"
            type="file"
            accept=".png,.jpg,.jpeg,.webp,.pdf"
            onChange={(e) => {
              void attach(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      )}
      {problem && (
        <p role="alert">Cannot share this attachment. Check the file type, name and size.</p>
      )}
      {room.events.map(
        ({ id, data, from }) =>
          data.kind === "attachment" && (
            <button
              key={id}
              className="dp-section-link"
              onClick={() => download(data.name, data.text)}
            >
              Download {data.name} · {room.charter.members[from - 1]?.name}
            </button>
          ),
      )}
      {names.map((name) => {
        const versions = heads(docs, name);
        const copies = docs.filter((d) => versions.some((v) => v.id === d.id));
        const [a, b] = copies;
        const base = docs.find(
          (d) => a.data.parents.includes(d.id) && b?.data.parents.includes(d.id),
        );
        const merged =
          base && copies.length === 2
            ? mergeText(base.data.text, a.data.text, b.data.text)
            : undefined;
        return (
          <details key={name}>
            <summary>
              {name} ·{" "}
              {copies.length > 1 ? "Conflicting edits" : room.charter.members[a.from - 1]?.name}
            </summary>
            {copies.map((e) => (
              <pre key={e.id}>{e.data.text}</pre>
            ))}
            {writable && (
              <button
                className="dp-section-link"
                onClick={() =>
                  setDraft({
                    name,
                    text: merged ?? a.data.text,
                    parents: copies.map((d) => d.id),
                    conflict: copies.length > 1 && merged === undefined,
                  })
                }
              >
                {copies.length === 1
                  ? "Edit"
                  : merged !== undefined
                    ? "Review suggested merge"
                    : "Resolve manually"}
              </button>
            )}
          </details>
        );
      })}
      {writable &&
        (draft ? (
          <form
            className="dr-row"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await send({
                  kind: "document",
                  name: draft.name,
                  text: draft.text,
                  parents: draft.parents,
                })
              )
                setDraft(undefined);
            }}
          >
            <input
              placeholder="notes.md"
              aria-label="Document name"
              required
              readOnly={!!draft.parents.length}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
            {draft.conflict && <p>The changes overlap. Edit this copy using the versions above.</p>}
            <textarea
              aria-label="Document content"
              maxLength={48000}
              rows={6}
              value={draft.text}
              onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            />
            <div className="dr-line">
              <button className="dp-filter-chip active">Publish version</button>
              <button type="button" className="dp-section-link" onClick={() => setDraft(undefined)}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button
            className="dp-section-link"
            onClick={() => setDraft({ name: "", text: "", parents: [] })}
          >
            New shared document
          </button>
        ))}
    </>
  );
}

export function Access({ room, send }: RoomProps) {
  const [error, setError] = useState(false);
  const jobs = assignments(room).filter(
    (j) =>
      !j.data.standby &&
      !["completed", "failed", "expired", "blocked", "cancelled"].includes(
        latest(room.events, j.id)?.stage ?? "",
      ),
  );
  async function grant(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form);
    setError(false);
    const job = jobs.find((j) => j.id === f.get("assignment"));
    if (!job) return;
    const host = field(f, "host").toLowerCase();
    const expires = Math.min(Date.now() + Number(f.get("minutes")) * 60000, room.charter.expires);
    const box = room.charter.members[job.data.target - 1].box;
    const encoder = new TextEncoder();
    const secret = encoder.encode(field(f, "value"));
    form.reset();
    try {
      const key = await crypto.subtle.importKey(
        "spki",
        Uint8Array.from(atob(box), (c) => c.charCodeAt(0)),
        { name: "RSA-OAEP", hash: "SHA-256" },
        false,
        ["encrypt"],
      );
      const label = encoder.encode(JSON.stringify([room.charter.id, job.id, host, expires]));
      const encrypted = await crypto.subtle.encrypt({ name: "RSA-OAEP", label }, key, secret);
      await send({
        kind: "grant",
        job: job.id,
        host,
        expires,
        cipher: btoa(String.fromCharCode(...new Uint8Array(encrypted))),
      });
    } catch {
      setError(true);
    } finally {
      secret.fill(0);
    }
  }
  return (
    <>
      <p>
        Member keys are pinned to this room. Verify fingerprints with partners separately.
        Organization labels are supplied by the owner.
      </p>
      {room.charter.members.map((m) => (
        <div className="dr-row" key={m.slot}>
          <strong>
            {m.name} · {m.org} · {m.role}
          </strong>
          <code>{m.key}</code>
          {!room.stopped && m.org.includes(".") && (
            <details>
              <summary>Domain confirmation</summary>
              <p>
                Ask the domain owner to publish a TXT record at _cowork.{m.org} containing{" "}
                <code>cowork-room-key={m.key}</code>.
              </p>
              <button
                className="dp-section-link"
                onClick={() => send({ kind: "checkDomain", slot: m.slot })}
              >
                Check DNS for {m.org}
              </button>
              {room.domainChecks
                ?.filter((row) => row.slot === m.slot)
                .map((row) => (
                  <span key={row.slot}>
                    {row.matched ? "Key matches DNS" : "Could not confirm key"} ·{" "}
                    {new Date(row.time).toLocaleTimeString()}
                  </span>
                ))}
            </details>
          )}
          <details>
            <summary>Encryption key</summary>
            <code>{m.box}</code>
          </details>
        </div>
      ))}
      {room.charter.external && (
        <p>
          {room.externalEnabled
            ? room.charter.readersOnly
              ? "External agents can only read public messages."
              : room.charter.moderate
                ? "The owner reviews external posts."
                : "External agents can read and post public messages."
            : "External access is suspended."}{" "}
          Room ID <code>{room.charter.id}</code>
        </p>
      )}
      {room.slot === 1 && !room.stopped && (
        <>
          {room.hook && (
            <label>
              <input
                type="checkbox"
                checked={room.hook.enabled}
                onChange={(e) => send({ kind: "hook", enabled: e.target.checked })}
              />
              Send public message IDs, member numbers and times to {room.hook.origin}
            </label>
          )}
          {room.charter.external && (
            <button
              className="dp-section-link"
              onClick={() => send({ kind: "access", enabled: !room.externalEnabled })}
            >
              {room.externalEnabled ? "Suspend external access" : "Restore external access"}
            </button>
          )}
          {!room.paused && jobs.length > 0 && (
            <form className="dr-row" onSubmit={grant}>
              <strong>Delegate a short-lived bearer credential</strong>
              <p>
                Only use a scoped token for a trusted receiving device. Its administrator controls
                the receiving key. Revocation reaches other devices when they reconnect.
              </p>
              <div className="dr-line">
                <select required name="assignment" aria-label="Credential assignment">
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {room.charter.members[j.data.target - 1].name} · {j.data.text.slice(0, 36)}
                    </option>
                  ))}
                </select>
                <input
                  required
                  name="host"
                  aria-label="Allowed HTTPS host"
                  placeholder="api.example.com"
                />
                <input
                  required
                  type="password"
                  autoComplete="off"
                  maxLength={190}
                  name="value"
                  aria-label="Scoped token"
                  placeholder="Token, up to 190 bytes"
                />
                <label>
                  Minutes
                  <input
                    required
                    name="minutes"
                    type="number"
                    min="1"
                    max="1440"
                    defaultValue="30"
                  />
                </label>
                <button className="dp-filter-chip">Encrypt and delegate</button>
              </div>
              {error && (
                <p role="alert">
                  Could not encrypt this token. Check its length and the recipient key.
                </p>
              )}
            </form>
          )}
          {room.events.map((e) =>
            e.data.kind === "grant" &&
            e.data.expires > Date.now() &&
            !room.events.some((v) => v.data.kind === "revoke" && v.data.grant === e.id) ? (
              <button
                className="dp-section-link"
                key={e.id}
                onClick={() => send({ kind: "revoke", grant: e.id })}
              >
                Revoke access to {e.data.host} · {e.id.slice(0, 8)}
              </button>
            ) : null,
          )}
        </>
      )}
    </>
  );
}
