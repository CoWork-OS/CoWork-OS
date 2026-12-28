import { hash, checkPermit, permitDuration } from "./room-permit";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ROOM, identity, roomId, type Charter } from "../../shared/team-room";
import {
  defaultOrgPolicy,
  orgLocal,
  orgOperation,
  directoryView,
  type OrgDocument,
  type OrgPermit,
  type OrgOperation,
} from "../../shared/room-organization";
import { LOCAL_MANAGED_DEVICE_ID } from "../../shared/types";
import { RoomStore, verifyRoom } from "./room-store";
import { enrollment, verifyCharter } from "./room-log";

const request = z
  .object({
    authority: identity.shape.key,
    caller: identity,
    nonce: roomId,
    time: z.number().int(),
    action: z.union([
      orgOperation,
      z.object({ kind: z.literal("register"), enrollment }).strict(),
      z
        .object({
          kind: z.literal("renew"),
          id: roomId,
          room: roomId,
          retire: z.literal(true).optional(),
        })
        .strict(),
    ]),
    signature: z.string().max(128),
  })
  .strict();
type Action = z.infer<typeof request>["action"];
const rank = { owner: 4, admin: 3, dispatcher: 2, worker: 1, observer: 0 };
function authorize(doc: OrgDocument, c: Charter) {
  if (
    doc.state !== "active" ||
    c.expires > Date.now() + doc.policy.maxHours * 3600000 ||
    (c.external && !doc.policy.external) ||
    (c.delegate && !doc.policy.delegation)
  )
    throw new Error("Organization policy does not allow these room settings.");
  const teams = new Set<string>();
  for (const m of c.members) {
    const registered = doc.members.find((x) => x.key === m.key && x.box === m.box);
    if (
      !registered ||
      rank[registered.role] < (m.role === "owner" ? rank.admin : rank[m.role]) ||
      m.org !== doc.name
    )
      throw new Error("Device or role not authorized by the organization.");
    teams.add(registered.team);
  }
  if (!doc.policy.crossTeam && teams.size > 1)
    throw new Error("Members must belong to the same team.");
}
function audit(doc: OrgDocument, actor: string, action: string) {
  doc.audit = [...doc.audit, { time: Date.now(), actor, action }].slice(-500);
  doc.revision++;
}
function update(
  doc: OrgDocument,
  actor: OrgDocument["members"][number],
  op: Extract<OrgOperation, { kind: "update" }>,
) {
  if (doc.revision !== op.revision) throw new Error("Organization changed. Refresh first.");
  if (doc.state === "closed" || rank[actor.role] < rank.admin)
    throw new Error("Organization administrator required.");
  const action = op.change;
  let description: string;
  if (action.kind === "nominate") {
    const admin = doc.members.find((m) => m.key === action.key && m.role === "admin");
    if (actor.role !== "owner" || (action.key && !admin))
      throw new Error("Nominate an administrator.");
    doc.nominee = admin?.key;
    description = admin ? "Offered ownership to " + admin.name : "Cancelled ownership transfer";
  } else if (action.kind === "acceptOwnership") {
    if (actor.role !== "admin" || actor.key !== doc.nominee)
      throw new Error("No pending ownership transfer.");
    doc.members.find((m) => m.role === "owner")!.role = "admin";
    actor.role = "owner";
    delete doc.nominee;
    description = "Accepted ownership";
  } else if (action.kind === "closeRoom") {
    const entry = doc.rooms.find((r) => r.id === action.room);
    if (!entry || entry.closed) throw new Error("No active room.");
    entry.closed = true;
    description = "Closed room " + entry.name;
  } else if (action.kind === "state") {
    if (action.state === "closed" && actor.role !== "owner")
      throw new Error("Only the owner can close an organization.");
    doc.state = action.state;
    if (doc.state === "closed") doc.rooms.forEach((r) => (r.closed = true));
    description = "Organization " + action.state;
  } else if (action.kind === "policy") {
    if (actor.role !== "owner") throw new Error("Owner required.");
    const prev = doc.policy;
    const next = action.policy;
    // The hub does not retain private room charters. New restrictions that
    // change the original charter require re-enrollment.
    if (
      (prev.external && !next.external) ||
      (prev.delegation && !next.delegation) ||
      (prev.crossTeam && !next.crossTeam) ||
      next.maxHours < prev.maxHours
    )
      doc.rooms.forEach((r) => (r.closed = true));
    doc.policy = next;
    description = "Updated policy " + JSON.stringify(next);
  } else {
    const key = action.kind === "add" ? action.member.key : action.key;
    const old = doc.members.find((m) => m.key === key);
    if (old?.role === "owner" || (old?.role === "admin" && actor.role !== "owner"))
      throw new Error("Protected administrator.");
    if (action.kind === "remove" && !old) throw new Error("Unknown member.");
    if (doc.nominee === key) delete doc.nominee;
    doc.members = doc.members.filter((m) => m.key !== key);
    if (action.kind === "add") {
      const member = action.member;
      if (
        member.role === "owner" ||
        (member.role === "admin" && actor.role !== "owner") ||
        doc.members.some((m) => m.box === member.box) ||
        doc.members.length >= 256
      )
        throw new Error("Member cannot be added.");
      doc.members.push(member);
      description = "Enrolled " + member.name + " · " + member.role + " · " + member.team;
    } else description = "Removed " + old!.name;
    if (old) for (const r of doc.rooms) if (r.keys.includes(key)) r.closed = true;
  }
  audit(doc, actor.name, description);
}

type Network = { send: (id: string, method: string, params: unknown) => Promise<unknown> };
export class RoomAuthority {
  private recent = new Map<string, number>();
  constructor(
    private store: RoomStore,
    private net?: Network,
  ) {}
  // Runs on the designated hub. All mutations are synchronous until the
  // encrypted, version-checked directory has been atomically replaced.
  handle(raw: unknown) {
    const { signature, ...body } = request.parse(raw);
    const { caller, authority, nonce, action, time } = body;
    if (authority !== this.store.identity.key || Math.abs(Date.now() - time) > 30000)
      throw new Error("Stale directory request.");
    verifyRoom(caller.key, body, signature);
    for (const [key, until] of this.recent) if (until < Date.now()) this.recent.delete(key);
    if (this.recent.has(nonce)) throw new Error("Duplicate directory request.");
    this.recent.set(nonce, time + 30000);
    const owns = (d: OrgDocument) =>
      d.members.find((m) => m.key === caller.key && m.box === caller.box);
    if (action.kind === "register" || action.kind === "renew") {
      const c = action.kind === "register" ? verifyCharter(action.enrollment) : undefined;
      const doc = this.store.directory(
        action.kind === "renew" ? action.id : (c?.organization?.id ?? ""),
      );
      if (
        c &&
        (c.organization?.authority !== authority ||
          c.members[0].key !== caller.key ||
          c.members[0].box !== caller.box)
      )
        throw new Error("Room owner required.");
      const room = action.kind === "renew" ? action.room : c!.id;
      let entry = doc.rooms.find((r) => r.id === room);
      if (c) {
        authorize(doc, c);
        if (entry && entry.digest !== hash(c)) throw new Error("Room changed.");
        if (!entry) {
          doc.rooms = doc.rooms.filter((r) => r.expires > Date.now());
          if (
            doc.rooms.filter((r) => !r.closed).length >= doc.policy.maxRooms ||
            doc.rooms.length >= 500
          )
            throw new Error("Organization room limit reached.");
          entry = {
            id: room,
            name: c.name,
            expires: c.expires,
            keys: c.members.map((m) => m.key),
            digest: hash(c),
            closed: false,
          };
          doc.rooms.push(entry);
          audit(doc, owns(doc)!.name, "Registered room " + c.name);
          this.store.saveDirectory(doc);
        }
      }
      if (!entry || !entry.keys.includes(caller.key)) throw new Error("No room membership.");
      if (action.kind === "renew" && action.retire && !entry.closed) {
        if (caller.key !== entry.keys[0] || !owns(doc)) throw new Error("Room owner required.");
        entry.closed = true;
        audit(doc, owns(doc)!.name, "Stopped room " + entry.name);
        this.store.saveDirectory(doc);
      }
      const token: Omit<OrgPermit, "signature"> = {
        organization: { id: doc.id, authority },
        room,
        digest: entry.digest,
        issued: Date.now(),
        revision: doc.revision,
        state: entry.closed || entry.expires <= Date.now() ? "closed" : doc.state,
        approval: doc.policy.approval,
        cloud: doc.policy.cloud,
      };
      return { ...token, signature: this.store.sign(token) };
    }
    if (action.kind === "create") {
      const doc: OrgDocument = {
        id: nonce,
        name: action.name,
        authority,
        revision: 0,
        rooms: [],
        state: "active",
        policy: defaultOrgPolicy,
        audit: [],
        members: [{ ...caller, name: action.owner, role: "owner", team: action.team }],
      };
      if (this.store.directories().some((d) => d.id === doc.id))
        throw new Error("Already created.");
      audit(doc, action.owner, "Created organization");
      this.store.saveDirectory(doc);
    }
    if (action.kind === "update") {
      const doc = this.store.directory(action.id);
      const actor = owns(doc);
      if (!actor) throw new Error("Unknown member.");
      update(doc, actor, action);
      this.store.saveDirectory(doc);
    }
    const organizations = this.store.directories().filter((d) => {
      const m = owns(d);
      return m && rank[m.role] >= rank.admin;
    });
    const result = { self: caller.key, authority, organizations };
    return { result, signature: this.store.sign({ nonce, result }) };
  }
  private async invoke(device: string, authority: string, action: Action) {
    const body = {
      caller: this.store.identity,
      nonce: randomUUID(),
      authority,
      action,
      time: Date.now(),
    };
    const signed = { ...body, signature: this.store.sign(body) };
    const raw =
      device === LOCAL_MANAGED_DEVICE_ID
        ? this.handle(signed)
        : await this.net?.send(device, ROOM.authority, signed);
    return { raw, nonce: body.nonce };
  }
  async local(input: unknown) {
    const { device, authority, operation } = orgLocal.parse(input);
    const current =
      device === LOCAL_MANAGED_DEVICE_ID
        ? this.store.identity
        : identity.parse(await this.net?.send(device, ROOM.identity, {}));
    if (operation.kind !== "list" && authority !== current.key)
      throw new Error("Directory host changed.");
    const { raw, nonce } = await this.invoke(device, current.key, operation);
    const { result, signature } = z
      .object({ result: directoryView, signature: z.string().max(128) })
      .parse(raw);
    verifyRoom(current.key, { nonce, result }, signature);
    if (result.authority !== current.key || result.self !== this.store.identity.key)
      throw new Error("Unexpected directory response.");
    return result;
  }
  async register(device: string, c: Charter) {
    const { raw } = await this.invoke(device, c.organization!.authority, {
      kind: "register",
      enrollment: { charter: c, signature: this.store.sign(c) },
    });
    const token = checkPermit(c, raw);
    if (token.state !== "active" || token.issued + permitDuration < Date.now())
      throw new Error("Organization unavailable.");
    return token;
  }
  async renew(device: string, c: Charter, retire = false) {
    const { raw } = await this.invoke(device, c.organization!.authority, {
      kind: "renew",
      id: c.organization!.id,
      room: c.id,
      retire: retire ? true : undefined,
    });
    return checkPermit(c, raw);
  }
}
