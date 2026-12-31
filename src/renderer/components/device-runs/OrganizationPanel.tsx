import { useEffect, useState } from "react";
import { z } from "zod";
import { LOCAL_MANAGED_DEVICE_ID, type ManagedDevice } from "../../../shared/types";
import {
  directoryView,
  type OrgDocument,
  type OrgOperation,
} from "../../../shared/room-organization";
import { ROOM, identity } from "../../../shared/team-room";
import { deviceRequest } from "./coordinator";

export type ManagedRoom = { device: string; directory: OrgDocument };
type Change = Extract<OrgOperation, { kind: "update" }>["change"];
const options = {
  approval: "Require owner approval before starting assignments",
  crossTeam: "Allow rooms across teams",
  external: "Allow external clients",
  delegation: "Allow agent delegation",
  cloud: "Allow encrypted bucket backups",
} as const;
export function OrganizationPanel({
  devices,
  start,
}: {
  devices: ManagedDevice[];
  start: (selection: ManagedRoom) => void;
}) {
  const peers = devices.filter((d) => d.role === "local" || d.status === "connected");
  const [device, select] = useState<string>(LOCAL_MANAGED_DEVICE_ID);
  const [view, set] = useState<z.infer<typeof directoryView>>();
  const [active, open] = useState("");
  const [busy, wait] = useState(false),
    [error, warn] = useState("");
  const doc = view?.organizations.find((d) => d.id === active) ?? view?.organizations[0];
  const owner = doc?.members.find((m) => m.key === view?.self)?.role === "owner";
  const [adding, add] = useState(false);
  const [member, pick] = useState<OrgDocument["members"][number]>();
  async function run(operation: OrgOperation) {
    wait(true);
    warn("");
    try {
      const next = directoryView.parse(
        await deviceRequest(LOCAL_MANAGED_DEVICE_ID, ROOM.directory, {
          device,
          authority: view?.authority,
          operation,
        }),
      );
      set(next);
      if (operation.kind === "create") {
        open(
          next.organizations.find((d) => !view?.organizations.some((p) => p.id === d.id))?.id ?? "",
        );
        add(false);
      }
      pick(undefined);
    } catch {
      warn("Could not update the directory. Check your connection and permissions, then refresh.");
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    let live = true;
    wait(true);
    warn("");
    set(undefined);
    open("");
    pick(undefined);
    deviceRequest(LOCAL_MANAGED_DEVICE_ID, ROOM.directory, { device, operation: { kind: "list" } })
      .then((raw) => {
        if (live) set(directoryView.parse(raw));
      })
      .catch(() => {
        if (live) warn("Directory unavailable. Connect the host and refresh.");
      })
      .finally(() => {
        if (live) wait(false);
      });
    return () => {
      live = false;
    };
  }, [device]);
  function change(change: Change) {
    if (doc) void run({ kind: "update", id: doc.id, revision: doc.revision, change });
  }
  return (
    <fieldset disabled={busy} className="tr-content dr-row">
      <div className="dr-line">
        <label>
          Directory host{" "}
          <select value={device} onChange={(e) => select(e.target.value)}>
            {peers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <button className="dp-section-link" onClick={() => run({ kind: "list" })}>
          Refresh directory
        </button>
        {view && (
          <button className="dp-section-link" onClick={() => add(!adding)}>
            {adding ? "Cancel" : "New organization"}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {view && (
        <details>
          <summary>Directory signing key</summary>
          <code>{view.authority}</code>
        </details>
      )}
      {view && (adding || !doc) && (
        <form
          className="dr-row"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run({
              kind: "create",
              name: String(f.get("name")),
              team: String(f.get("team")),
              owner: String(f.get("owner")),
            });
          }}
        >
          <p>
            Keep this host online to renew managed rooms. Each organization has a separate member
            list, policy and activity history.
          </p>
          <div className="dr-line">
            <input
              required
              name="name"
              maxLength={64}
              aria-label="Organization name"
              placeholder="Organization name"
            />
            <input
              required
              name="team"
              maxLength={64}
              aria-label="Team name"
              placeholder="Team name"
            />
            <input
              required
              name="owner"
              maxLength={64}
              aria-label="Owner name"
              placeholder="Your name"
            />
            <button className="dp-filter-chip active">Create organization</button>
          </div>
        </form>
      )}
      {doc && !adding && (
        <>
          <div className="dr-line">
            <select
              aria-label="Managed organization"
              value={doc.id}
              onChange={(e) => {
                open(e.target.value);
                pick(undefined);
              }}
            >
              {view?.organizations.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.id.slice(0, 8)}
                </option>
              ))}
            </select>
            <strong>{doc.state}</strong>
            <span>
              {doc.members.length} members ·{" "}
              {doc.rooms.filter((r) => !r.closed && r.expires > Date.now()).length} /{" "}
              {doc.policy.maxRooms} rooms
            </span>
            {doc.state === "active" && (
              <button
                className="dp-filter-chip active"
                disabled={doc.members.length < 2}
                onClick={() => start({ directory: doc, device })}
              >
                New managed room
              </button>
            )}
          </div>
          {doc.state !== "closed" && (
            <div className="dr-line">
              <button
                className="dp-section-link"
                onClick={() =>
                  change({ kind: "state", state: doc.state === "paused" ? "active" : "paused" })
                }
              >
                {doc.state === "paused" ? "Resume managed rooms" : "Pause managed rooms"}
              </button>
              {owner && (
                <button
                  className="dp-section-link"
                  onClick={() => {
                    if (
                      window.confirm(
                        "Close this organization and cancel all managed room work? This cannot be undone.",
                      )
                    )
                      change({ kind: "state", state: "closed" });
                  }}
                >
                  Close organization
                </button>
              )}
            </div>
          )}
          <details>
            <summary>Registered rooms</summary>
            <p>
              Organization ID <code>{doc.id}</code>
            </p>
            {doc.rooms.map((r) => (
              <div key={r.id} className="dr-line">
                <span>
                  {r.name} ·{" "}
                  {r.closed || r.expires <= Date.now()
                    ? "Closed"
                    : "Ends " + new Date(r.expires).toLocaleString()}
                </span>
                {!r.closed && r.expires > Date.now() && (
                  <button
                    className="dp-section-link"
                    onClick={() => {
                      if (window.confirm("Close " + r.name + " and cancel outstanding work?"))
                        change({ kind: "closeRoom", room: r.id });
                    }}
                  >
                    Close managed room
                  </button>
                )}
              </div>
            ))}
          </details>
          {doc.state !== "closed" && doc.nominee === view?.self && (
            <div className="dr-line">
              <span>
                The owner offered you control of this organization. The previous owner will remain
                an administrator.
              </span>
              <button
                className="dp-filter-chip active"
                onClick={() => change({ kind: "acceptOwnership" })}
              >
                Accept ownership
              </button>
            </div>
          )}
          {doc.members.map((m) => (
            <div className="dr-line" key={m.key}>
              <strong>{m.name}</strong>
              <span>
                {m.team} · {m.role}
              </span>
              {doc.state !== "closed" && m.role !== "owner" && (owner || m.role !== "admin") && (
                <>
                  {owner && m.role === "admin" && (
                    <button
                      className="dp-section-link"
                      onClick={() => {
                        if (doc.nominee === m.key) change({ kind: "nominate" });
                        else if (
                          window.confirm(
                            "Offer ownership to " +
                              m.name +
                              "? You will become an administrator when they accept.",
                          )
                        )
                          change({ kind: "nominate", key: m.key });
                      }}
                    >
                      {doc.nominee === m.key ? "Cancel transfer" : "Offer ownership"}
                    </button>
                  )}
                  <button className="dp-section-link" onClick={() => pick(m)}>
                    Edit role or team
                  </button>
                  <button
                    className="dp-section-link"
                    onClick={() => {
                      if (
                        window.confirm(
                          "Remove " + m.name + " and close rooms that include this device?",
                        )
                      )
                        change({ kind: "remove", key: m.key });
                    }}
                  >
                    Remove
                  </button>
                </>
              )}
            </div>
          ))}
          {doc.state !== "closed" && (
            <>
              <div className="dr-line">
                <select
                  aria-label="Device to enroll"
                  defaultValue=""
                  onChange={async (e) => {
                    const id = e.target.value;
                    e.target.value = "";
                    if (!id) return;
                    wait(true);
                    warn("");
                    try {
                      const peer = identity.parse(
                        await deviceRequest(LOCAL_MANAGED_DEVICE_ID, ROOM.identify, { device: id }),
                      );
                      if (doc.members.some((m) => m.key === peer.key)) {
                        warn("Already enrolled.");
                        return;
                      }
                      pick({
                        ...peer,
                        name: peers.find((d) => d.id === id)!.name,
                        team: doc.members.find((m) => m.key === view?.self)!.team,
                        role: "worker",
                      });
                    } catch {
                      warn("Could not verify the selected device.");
                    } finally {
                      wait(false);
                    }
                  }}
                >
                  <option value="">Add a paired device…</option>
                  {peers
                    .filter((d) => d.role !== "local")
                    .map((d) => (
                      <option value={d.id} key={d.id}>
                        {d.name}
                      </option>
                    ))}
                </select>
              </div>
              {member && (
                <div className="dr-row">
                  <p>Verify this device’s public signing key with its administrator.</p>
                  <code>{member.key}</code>
                  <div className="dr-line">
                    <input
                      aria-label="Member name"
                      maxLength={64}
                      value={member.name}
                      onChange={(e) => pick({ ...member, name: e.target.value })}
                    />
                    <input
                      aria-label="Member team"
                      maxLength={64}
                      value={member.team}
                      onChange={(e) => pick({ ...member, team: e.target.value })}
                    />
                    <select
                      aria-label="Member role"
                      value={member.role}
                      onChange={(e) =>
                        pick({ ...member, role: e.target.value as typeof member.role })
                      }
                    >
                      <option value="observer">Observer</option>
                      <option value="worker">Worker</option>
                      <option value="dispatcher">Dispatcher</option>
                      {owner && <option value="admin">Admin</option>}
                    </select>
                    <button
                      className="dp-filter-chip active"
                      onClick={() => {
                        if (
                          doc.members.some((m) => m.key === member.key) &&
                          !window.confirm(
                            "Changing a member closes rooms that include the device. Continue?",
                          )
                        )
                          return;
                        change({ kind: "add", member });
                      }}
                    >
                      Save member
                    </button>
                    <button className="dp-section-link" onClick={() => pick(undefined)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              <details key={doc.id + doc.revision}>
                <summary>Organization policy</summary>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    const policy = {
                      ...doc.policy,
                      maxHours: Number(f.get("hours")),
                      maxRooms: Number(f.get("rooms")),
                    };
                    for (const key of Object.keys(options) as (keyof typeof options)[])
                      policy[key] = f.has(key);
                    if (
                      (policy.maxHours < doc.policy.maxHours ||
                        ["external", "delegation", "crossTeam"].some(
                          (k) => doc.policy[k as keyof typeof options] && !f.has(k),
                        )) &&
                      !window.confirm(
                        "This restriction closes existing rooms. Apply the new policy?",
                      )
                    )
                      return;
                    change({ kind: "policy", policy });
                  }}
                >
                  <fieldset className="tr-content dr-row" disabled={!owner}>
                    <div className="dr-line">
                      <label>
                        Maximum hours{" "}
                        <input
                          name="hours"
                          type="number"
                          min={1}
                          max={720}
                          required
                          defaultValue={doc.policy.maxHours}
                        />
                      </label>
                      <label>
                        Room limit{" "}
                        <input
                          name="rooms"
                          type="number"
                          min={1}
                          max={500}
                          required
                          defaultValue={doc.policy.maxRooms}
                        />
                      </label>
                    </div>
                    {Object.entries(options).map(([k, label]) => (
                      <label key={k}>
                        <input
                          type="checkbox"
                          name={k}
                          defaultChecked={doc.policy[k as keyof typeof options]}
                        />
                        {label}
                      </label>
                    ))}
                    {owner && <button className="dp-filter-chip">Save policy</button>}
                  </fieldset>
                </form>
              </details>
            </>
          )}
          <details>
            <summary>Directory activity · revision {doc.revision}</summary>
            <div className="tr-history">
              {[...doc.audit].reverse().map((entry, i) => (
                <div key={i}>
                  {new Date(entry.time).toLocaleString()} · {entry.actor} · {entry.action}
                </div>
              ))}
            </div>
          </details>
        </>
      )}
    </fieldset>
  );
}
