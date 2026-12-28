import { OrganizationPanel, type ManagedRoom } from "./OrganizationPanel";
import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { MessagesSquare, Plus } from "lucide-react";
import {
  ROOM,
  listing,
  view,
  roomId,
  type RoomView,
  type Command,
} from "../../../shared/team-room";
import { LOCAL_MANAGED_DEVICE_ID, type ManagedDevice } from "../../../shared/types";
import { deviceRequest } from "./coordinator";
import { Work, Access, Documents, type OpenRoomTask, type RoomProps } from "./RoomWork";
import "./team-rooms.css";

const call = (method: string, params: unknown) =>
  deviceRequest(LOCAL_MANAGED_DEVICE_ID, method, params);
const value = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
type Devices = { devices: ManagedDevice[] };
function Enroll({
  device,
  org,
  prior,
}: {
  device: ManagedDevice;
  org?: string;
  prior?: RoomView["charter"]["members"][number];
}) {
  const local = device.role === "local";
  const [selected, select] = useState(local || !!prior);
  const [workspaces, set] = useState<{ name: string; id: string }[]>([]);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    void deviceRequest(device.id, "workspace.list")
      .then((raw) => {
        const list = z
          .object({ workspaces: z.array(z.object({ name: z.string(), id: roomId })) })
          .parse(raw);
        if (active) set(list.workspaces);
      })
      .catch(() => {
        if (active) set([]);
      });
    return () => {
      active = false;
    };
  }, [selected, device.id]);
  return (
    <div className="dr-row">
      <label>
        <input
          type="checkbox"
          name="members"
          value={device.id}
          checked={selected}
          disabled={local}
          onChange={(e) => select(e.target.checked)}
        />
        {device.name} {local && "· Owner"}
      </label>
      {selected && (
        <div className="dr-line">
          <select
            aria-label={"Room workspace on " + device.name}
            required
            name={"workspace" + device.id}
            key={workspaces.length}
            defaultValue={prior?.workspaceId ?? ""}
          >
            <option value="">Select workspace</option>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <input
            required
            name={"org" + device.id}
            aria-label={"Organization on " + device.name}
            readOnly={!!org}
            defaultValue={org ?? prior?.org ?? "My team"}
            maxLength={64}
          />
          {!local && (
            <select
              defaultValue={prior?.role}
              aria-label={"Role on " + device.name}
              name={"role" + device.id}
            >
              <option value="worker">Worker</option>
              <option value="dispatcher">Dispatcher</option>
              <option value="observer">Observer</option>
            </select>
          )}
          <input
            name={"skills" + device.id}
            defaultValue={prior?.skills.join(", ")}
            placeholder="Skills, comma separated"
            aria-label={"Skills on " + device.name}
          />
          <label>
            <input type="checkbox" defaultChecked={prior?.gpu} name={"gpu" + device.id} />
            GPU
          </label>
        </div>
      )}
    </div>
  );
}
function Create({
  managed,
  devices,
  onDone,
  prior,
}: {
  devices: ManagedDevice[];
  prior?: RoomView;
  managed?: ManagedRoom;
  onDone: (id?: string) => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const available = devices
    .filter((d) => d.role === "local" || d.status === "connected")
    .sort((a, b) => Number(b.role === "local") - Number(a.role === "local"));
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const members = available
      .filter((d) => d.role === "local" || f.getAll("members").includes(d.id))
      .map((d) => ({
        name: d.name,
        deviceId: d.id,
        org: value(f, "org" + d.id),
        workspaceId: value(f, "workspace" + d.id),
        role: d.role === "local" ? "owner" : value(f, "role" + d.id),
        gpu: f.has("gpu" + d.id),
        skills: value(f, "skills" + d.id)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      }));
    if (members.length < 2) return setError("Select another connected device.");
    setBusy(true);
    try {
      const data = await call(ROOM.create, {
        name: value(f, "name"),
        organization: managed
          ? {
              id: managed.directory.id,
              authority: managed.directory.authority,
              device: managed.device,
            }
          : undefined,
        replace: prior?.charter.id,
        members,
        hours: Number(f.get("hours")),
        external: f.has("external") && f.get("external") !== "off",
        readersOnly: f.get("external") === "read",
        moderate: f.get("external") === "review",
        delegate: f.has("delegate"),
      });
      onDone(z.object({ id: roomId }).parse(data).id);
    } catch {
      setError(
        "Could not create the room. Check workspace access, device versions and identities.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="dr-row" onSubmit={submit}>
      {managed && (
        <p>
          Managed by <strong>{managed.directory.name}</strong> · Choose enrolled devices and roles
          allowed by the directory.
        </p>
      )}
      <div className="dr-line">
        <input
          name="name"
          required
          maxLength={64}
          defaultValue={prior?.charter.name}
          aria-label="Room name"
          placeholder="Project name"
        />
        <label>
          Duration in hours
          <input
            required
            type="number"
            min={1}
            max={managed?.directory.policy.maxHours ?? 720}
            name="hours"
            defaultValue={Math.min(72, managed?.directory.policy.maxHours ?? 72)}
          />
        </label>
      </div>
      <p>
        Choose trusted, paired devices. The owner and dispatchers can assign work to members.
        Observers can read shared updates. Every device keeps its own history.
      </p>
      {prior && (
        <p role="alert">
          Replacing this room closes the previous one and cancels outstanding work when members
          reconnect. Only the devices selected below join. Messages, tasks, external access and
          credentials stay in the previous room.
        </p>
      )}
      {available.map((d) => (
        <Enroll
          key={d.id}
          device={d}
          org={managed?.directory.name}
          prior={prior?.charter.members[prior.links?.indexOf(d.id) ?? -1]}
        />
      ))}
      <label>
        <input
          disabled={!!managed && !managed.directory.policy.delegation}
          type="checkbox"
          name="delegate"
        />
        Allow dispatcher agents to delegate up to 16 plans per room
      </label>
      <label>
        External clients
        <select
          disabled={!!managed && !managed.directory.policy.external}
          name="external"
          defaultValue="off"
        >
          <option value="off">Off</option>
          <option value="read">Read public messages only</option>
          <option value="review">Require owner review for external posts</option>
          <option value="post">Read and post public messages</option>
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="dr-line">
        <button className="dp-filter-chip active" disabled={busy}>
          {prior ? "Replace room and close previous" : "Create room"}
        </button>
        <button type="button" className="dp-section-link" disabled={busy} onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Chat({ room, send }: RoomProps) {
  const [reply, setReply] = useState<string>(),
    [to, setTo] = useState(""),
    [query, search] = useState("");
  const operator = ["owner", "dispatcher"].includes(room.charter.members[room.slot - 1].role);
  const messages = room.events.filter(
    (e) => e.data.kind === "message" && e.data.text.toLowerCase().includes(query.toLowerCase()),
  );
  function pinned(id: string) {
    const pin = room.events
      .filter((e) => e.data.kind === "pin" && e.data.message === id)
      .at(-1)?.data;
    return pin?.kind === "pin" && pin.pinned;
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form),
      at = value(f, "at");
    if (
      await send({
        kind: "message",
        text: value(f, "message"),
        key: crypto.randomUUID(),
        reply,
        target: Number(to) || undefined,
        at: at ? Date.parse(at) : undefined,
      })
    ) {
      form.reset();
      setReply(undefined);
      setTo("");
    }
  }
  return (
    <div className="dr-row">
      <div className="dr-line">
        <input
          type="search"
          aria-label="Search messages"
          placeholder="Search messages"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {!!room.unread && (
          <button className="dp-section-link" onClick={() => send({ kind: "mark" })}>
            Mark {room.unread} read
          </button>
        )}
        <button
          className="dp-section-link"
          onClick={() => send({ kind: "mark", subscribe: room.subscribed === false })}
        >
          {room.subscribed === false ? "Show unread count" : "Mute unread count"}
        </button>
        {!!room.pending && (
          <details>
            <summary>{room.pending} scheduled here</summary>
            {room.scheduled?.map((s) => (
              <div key={s.id} className="dr-review">
                {new Date(s.at).toLocaleString()} · {s.text}
                <button
                  className="dp-section-link"
                  onClick={() => send({ kind: "unschedule", message: s.id })}
                >
                  Cancel scheduled post
                </button>
              </div>
            ))}
          </details>
        )}
      </div>
      {room.held?.map((item) => (
        <div key={item.id} className="dr-review">
          <strong>External post awaiting review</strong>
          <pre>{item.text}</pre>
          <div className="dr-line">
            {[true, false].map((allow) => (
              <button
                key={String(allow)}
                className="dp-filter-chip"
                onClick={() => send({ kind: "moderate", message: item.id, allow })}
              >
                {allow ? "Publish to room" : "Reject post"}
              </button>
            ))}
          </div>
        </div>
      ))}
      {!messages.length && (
        <p>
          Post a shared update or choose a recipient for an encrypted direct message. Mention a
          teammate with @ followed by their number.
        </p>
      )}
      <div className="tr-history">
        {messages
          .sort((a, b) => Number(pinned(b.id)) - Number(pinned(a.id)) || b.time - a.time)
          .map((e) => {
            const m = e.data;
            if (m.kind !== "message") return null;
            const parent = room.events.find((x) => x.id === m.reply)?.data;
            const target = m.target ? (e.from === room.slot ? m.target : e.from) : undefined;
            const receipts = room.events.filter(
              (x) => x.data.kind === "receipt" && x.data.message === e.id,
            ).length;
            return (
              <article
                key={e.id}
                className={
                  new RegExp("@" + room.slot + "(?![0-9])").test(m.text) ? "tr-mention" : ""
                }
              >
                <div className="dr-line">
                  <strong>
                    {pinned(e.id) && "Pinned · "}
                    {room.charter.members[e.from - 1].name} · {e.origin}
                  </strong>
                  <span>
                    {m.target ? "Private · " : ""}
                    {new Date(e.time).toLocaleString()} · {receipts} received
                  </span>
                </div>
                {parent?.kind === "message" && <blockquote>{parent.text.slice(0, 120)}</blockquote>}
                <div className="tr-body">{m.text}</div>
                {!room.stopped && (
                  <div className="dr-line">
                    <button
                      className="dp-section-link"
                      onClick={() => {
                        setReply(e.id);
                        setTo(target ? String(target) : "");
                      }}
                    >
                      Reply
                    </button>
                    {operator && !m.target && (
                      <button
                        className="dp-section-link"
                        onClick={() => send({ kind: "pin", message: e.id, pinned: !pinned(e.id) })}
                      >
                        {pinned(e.id) ? "Unpin" : "Pin"}
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
      </div>
      {!room.stopped && !room.paused && room.charter.members[room.slot - 1].role !== "observer" && (
        <form className="dr-row" onSubmit={submit}>
          {reply && (
            <button type="button" className="dp-section-link" onClick={() => setReply(undefined)}>
              Cancel reply
            </button>
          )}
          <textarea
            name="message"
            rows={2}
            required
            maxLength={6000}
            aria-label="Room message"
            placeholder="Write an update…"
          />
          <div className="dr-line">
            <select
              value={to}
              aria-label="Recipient"
              disabled={!!reply}
              onChange={(e) => setTo(e.target.value)}
            >
              <option value="">Everyone</option>
              {room.charter.members
                .filter((m) => m.slot !== room.slot)
                .map((m) => (
                  <option key={m.slot} value={m.slot}>
                    {m.name}
                  </option>
                ))}
            </select>
            <label>
              Send later
              <input type="datetime-local" name="at" />
            </label>
            <button className="dp-filter-chip active">Send message</button>
          </div>
        </form>
      )}
    </div>
  );
}
function Audit({ room }: RoomProps) {
  const [query, search] = useState("");
  const total = room.events.reduce(
    (sum, e) => {
      if (e.data.kind === "progress" && e.data.usage) {
        sum.cost += e.data.usage.cost;
        sum.tokens += e.data.usage.tokens;
      }
      if (e.data.kind === "assign") sum.jobs++;
      return sum;
    },
    { cost: 0, tokens: 0, jobs: 0 },
  );
  return (
    <div className="dr-row">
      <div className="dr-line">
        <strong>{total.jobs} assignments</strong>
        <span>
          {total.tokens.toLocaleString()} tokens · ${total.cost.toFixed(4)} recorded on finished
          tasks
        </span>
      </div>
      <input
        type="search"
        placeholder="Search events, members and tasks"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <div className="tr-history">
        {[...room.events].reverse().map((e) => {
          const d = e.data.kind === "attachment" ? { ...e.data, text: "See Documents" } : e.data;
          const title = [
            room.charter.members[e.from - 1].name,
            e.origin,
            d.kind,
            "stage" in d ? d.stage : "",
          ]
            .filter(Boolean)
            .join(" · ");
          if (!(title + JSON.stringify(d)).toLowerCase().includes(query.toLowerCase())) return null;
          return (
            <details key={e.id}>
              <summary>
                {new Date(e.time).toLocaleString()} · {title}
              </summary>
              <pre>{JSON.stringify(d, null, 2)}</pre>
            </details>
          );
        })}
      </div>
    </div>
  );
}
const tabs = { Messages: Chat, Work, Documents, Activity: Audit, Access };
function Panel({
  id,
  onOpenTask,
  onReplace,
}: {
  id: string;
  onReplace: (room: RoomView) => void;
  onOpenTask: OpenRoomTask;
}) {
  const [room, set] = useState<RoomView>(),
    [tab, show] = useState<keyof typeof tabs>("Messages");
  const [error, setError] = useState(""),
    [rev, bump] = useState(0),
    [busy, wait] = useState(false);
  const [confirm, ask] = useState<"room" | "org">();
  useEffect(() => {
    let active = true,
      timer: number;
    async function read() {
      try {
        const data = view.parse(await call(ROOM.command, { id, command: { kind: "read" } }));
        if (active) set(data);
      } catch {
        if (active) setError("Room unavailable. Check this profile’s key storage.");
      }
      if (active) timer = window.setTimeout(read, 4000);
    }
    void read();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [id, rev]);
  if (!room) return <p>{error || "Opening room…"}</p>;
  const org = room.charter.members[0].org;
  async function send(command: Command, all = false) {
    if (busy) return false;
    wait(true);
    setError("");
    try {
      if (all && command.kind === "pause")
        await call(ROOM.pauseOrg, { org, paused: command.paused });
      else if (all) await call(ROOM.stopOrg, { org });
      else await call(ROOM.command, { id, command });
      ask(undefined);
      bump((n) => n + 1);
      return true;
    } catch (err) {
      setError(
        err instanceof Error && err.message.length < 180
          ? err.message
          : "Could not save this update. Check your role and the fields.",
      );
      return false;
    } finally {
      wait(false);
    }
  }
  const Content = tabs[tab];
  return (
    <div className="dr-row">
      <div className="dr-line">
        {room.charter.members.map((m) => {
          const live = room.online.find((p) => p.slot === m.slot);
          return (
            <div className="tr-peer" key={m.slot}>
              <strong>
                <span className="dr-status" data-state={live ? "verified" : "offline"} /> @{m.slot}{" "}
                {m.name}
              </strong>
              <small>
                {live
                  ? `${live.freeGiB} GiB free · ${live.busy} running · ${live.model}`
                  : "Offline"}
              </small>
              <small>
                {[m.org, m.role, ...m.skills, m.gpu ? "GPU" : ""].filter(Boolean).join(" · ")}
              </small>
            </div>
          );
        })}
      </div>
      <div className="dr-line">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((t) => (
          <button
            key={t}
            onClick={() => show(t)}
            aria-pressed={tab === t}
            className={"dp-filter-chip" + (t === tab ? " active" : "")}
          >
            {t}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {room.management && (
        <p>
          Managed by {room.charter.members[0].org} ·{" "}
          {room.management.state === "offline"
            ? "Waiting for directory confirmation"
            : room.management.state}{" "}
          · Policy revision {room.management.revision}
        </p>
      )}
      {room.paused && !room.stopped && (
        <p role="status">
          Paused. New work, agent tool calls and posts are on hold. Actions already underway can
          finish.
        </p>
      )}
      <fieldset className="tr-content" disabled={busy}>
        <Content room={room} send={send} onOpenTask={onOpenTask} />
      </fieldset>
      <div className="dr-line">
        <span>
          {room.stopped ? "Closed" : "Ends " + new Date(room.charter.expires).toLocaleString()}
        </span>
        {room.slot === 1 && !room.management && (
          <button className="dp-section-link" onClick={() => onReplace(room)}>
            Change members or roles
          </button>
        )}
        {!room.stopped &&
          room.slot === 1 &&
          (!room.management || room.management.state === "active") && (
            <>
              <button
                className="dp-section-link"
                onClick={() => send({ kind: "pause", paused: !room.paused })}
              >
                {room.paused ? "Resume room" : "Pause room"}
              </button>
              {!room.management && (
                <button
                  className="dp-section-link"
                  onClick={() => {
                    if (
                      window.confirm(
                        (room.paused ? "Resume" : "Pause") + " all rooms you own for " + org + "?",
                      )
                    )
                      void send({ kind: "pause", paused: !room.paused }, true);
                  }}
                >
                  {room.paused ? "Resume organization" : "Pause organization"}
                </button>
              )}
              <button className="dp-section-link" onClick={() => ask("room")}>
                Stop room
              </button>
              {!room.management && (
                <button className="dp-section-link" onClick={() => ask("org")}>
                  Stop organization
                </button>
              )}
            </>
          )}
      </div>
      {confirm && (
        <div className="dr-review">
          Cancel work and close {confirm === "org" ? "every room you own for " + org : "this room"}?
          Offline devices stop when they reconnect.
          <div className="dr-line">
            <button
              className="dp-filter-chip"
              onClick={() => send({ kind: "stop" }, confirm === "org")}
            >
              Confirm stop
            </button>
            <button className="dp-section-link" onClick={() => ask(undefined)}>
              Keep running
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
export function TeamRooms({ devices, onOpenTask }: Devices & { onOpenTask: OpenRoomTask }) {
  const [list, set] = useState<z.infer<typeof listing>>([]),
    [active, open] = useState<string>(),
    [prior, replace] = useState<RoomView>(),
    [closed, showClosed] = useState(false),
    [managed, manage] = useState<ManagedRoom>(),
    [directory, toggleDirectory] = useState(false),
    [creating, create] = useState(false);
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      try {
        const items = listing.parse(await call(ROOM.list, {}));
        if (live) set(items);
      } catch {
        /* Older desktop hosts do not advertise rooms. */
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 10000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [active]);
  return (
    <section className="dr-panel tr-panel" aria-label="Team rooms">
      <div className="dr-line">
        <MessagesSquare size={16} />
        <span className="dp-section-label">Team rooms</span>
        {list.some((r) => r.unread) && (
          <span>{list.reduce((n, r) => n + (r.unread ?? 0), 0)} unread</span>
        )}
        {list.some((r) => r.stopped) && (
          <label>
            <input
              type="checkbox"
              checked={closed}
              onChange={(e) => showClosed(e.target.checked)}
            />
            Include closed rooms
          </label>
        )}
        {list.length > 0 && (
          <select
            aria-label="Open room"
            value={active ?? ""}
            onChange={(e) => open(e.target.value || undefined)}
          >
            <option value="">Open a room</option>
            {list
              .filter((r) => closed || !r.stopped || r.id === active)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                  {r.stopped ? " · Closed" : ""}
                </option>
              ))}
          </select>
        )}
        {!creating && (
          <button
            className="dp-section-link"
            aria-expanded={directory}
            onClick={() => toggleDirectory(!directory)}
          >
            Organizations
          </button>
        )}
        {!creating && (
          <button
            className="dp-filter-chip dr-new"
            onClick={() => {
              toggleDirectory(false);
              manage(undefined);
              create(true);
            }}
          >
            <Plus size={14} />
            New room
          </button>
        )}
      </div>
      {directory ? (
        <OrganizationPanel
          devices={devices}
          start={(selection) => {
            manage(selection);
            toggleDirectory(false);
            create(true);
          }}
        />
      ) : creating ? (
        <Create
          managed={managed}
          prior={prior}
          devices={devices}
          onDone={(id) => {
            manage(undefined);
            replace(undefined);
            create(false);
            if (id) open(id);
          }}
        />
      ) : active ? (
        <Panel
          onReplace={(r) => {
            replace(r);
            create(true);
          }}
          key={active}
          id={active}
          onOpenTask={onOpenTask}
        />
      ) : (
        <p>Message agents across devices and assign work by skill, availability or dependency.</p>
      )}
    </section>
  );
}
