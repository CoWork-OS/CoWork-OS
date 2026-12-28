import { RoomAuthority } from "./room-organization";
import { RoomCloud } from "./room-cloud";
import { checkPermit, permitDuration, permittedDirectory } from "./room-permit";
import { checkRoomDomain } from "./room-domain";
import { hookStatus, setHook, publishHook } from "./room-webhook";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import { z } from "zod";
import type Database from "better-sqlite3";
import type { AgentDaemon } from "../agent/daemon";
import { serviceStatements } from "../database/service-statements";
import { LOCAL_MANAGED_DEVICE_ID } from "../../shared/types";
import {
  ROOM,
  createRoom,
  identity,
  roomId,
  request,
  command,
  charter,
  latest,
  ownership,
  exchange,
  type Presence,
} from "../../shared/team-room";
import { createLogger } from "../utils/logger";
import type { ControlPlaneServer } from "./server";
import { RoomLog, verifyCharter, enrollment as enrollmentSchema } from "./room-log";
import { RoomStore, verifyRoom } from "./room-store";
import { RoomExecutor, checkout, type ReadTaskUsage, type RoomHost } from "./room-executor";
import { rooms, bindRooms } from "./room-bridge";

const log = createLogger("TeamRooms");
type Transport = {
  ids: () => string[];
  send: (id: string, method: string, params: unknown) => Promise<unknown>;
};
export class RoomService {
  private cache = new Map<string, RoomLog>();
  private timer?: ReturnType<typeof setInterval>;
  private syncing = new Set<string>();
  private active = false;
  private authority: RoomAuthority;
  private renewals = new Map<string, number>();
  private recovering = new Map<string, number>();
  private executor: RoomExecutor;
  constructor(
    private host: RoomHost,
    private store: RoomStore,
    usage: ReadTaskUsage,
    private model: () => string,
    private net?: Transport,
    private load: () => number = () => 0,
    private cloud = RoomCloud.configured(),
  ) {
    this.authority = new RoomAuthority(store, net);
    this.executor = new RoomExecutor(host, usage);
  }
  start() {
    if (this.active) return;
    this.active = true;
    this.timer = setInterval(
      () => void this.tick().catch(() => log.warn("Room refresh unavailable.")),
      4000,
    );
    this.timer.unref();
  }
  close() {
    this.active = false;
    clearInterval(this.timer);
  }
  room(id: string) {
    roomId.parse(id);
    let room = this.cache.get(id);
    if (!room) {
      room = new RoomLog(this.store.readRoom(id), this.store);
      if (room.c.organization) checkPermit(room.c, room.record.permit);
      if (room.me.key !== this.store.identity.key) throw new Error("Room identity changed.");
      this.cache.set(id, room);
    }
    return room;
  }
  // An unavailable file on one profile must not block other room lookups.
  private tryRoom(id: string) {
    try {
      return this.room(id);
    } catch {
      return undefined;
    }
  }
  private live(room: RoomLog): Presence {
    const running = room
      .jobs()
      .filter(
        (j) => j.data.target === room.me.slot && latest(room.events, j.id)?.stage === "running",
      ).length;
    const live = {
      slot: room.me.slot,
      at: Date.now(),
      freeGiB: Math.round((os.freemem() / 1024 ** 3) * 10) / 10,
      cores: os.availableParallelism(),
      model: this.model().slice(0, 180),
      busy: Math.max(this.load(), running),
    };
    room.online.set(room.me.slot, live);
    return live;
  }
  private install(input: unknown, links: string[] = [], authorityDevice?: string) {
    const c = verifyCharter(input);
    if (!permittedDirectory(c.organization))
      throw new Error("This device requires a managed room.");
    const permit = c.organization
      ? checkPermit(c, enrollmentSchema.parse(input).permit)
      : undefined;
    const me = c.members.find(
      (m) => m.key === this.store.identity.key && m.box === this.store.identity.box,
    );
    const workspace = me && this.host.getWorkspaceById(me.workspaceId);
    if (!me || !workspace || workspace.isTemp)
      throw new Error("Unknown room workspace or identity.");
    if (this.store.list().includes(c.id)) {
      if (JSON.stringify(this.room(c.id).c) !== JSON.stringify(c))
        throw new Error("Room membership changed.");
      if (permit) this.room(c.id).acceptPermit(permit);
      return { id: c.id };
    }
    if (permit && (permit.state !== "active" || permit.issued + permitDuration <= Date.now()))
      throw new Error("No active organization approval.");
    const room = new RoomLog(
      {
        charter: c,
        permit,
        authorityDevice,
        slot: me.slot,
        events: [],
        scheduled: [],
        enabled: true,
        links,
      },
      this.store,
    );
    this.store.save(room.record);
    this.cache.set(c.id, room);
    return { id: c.id };
  }
  private async create(raw: unknown) {
    const {
      name,
      hours,
      delegate,
      external,
      moderate,
      readersOnly,
      members,
      replace,
      organization,
    } = createRoom.parse(raw);
    const previous = replace ? this.room(replace) : undefined;
    if (previous && previous.me.role !== "owner")
      throw new Error("Only the owner can replace a room.");
    if (!this.net || members[0].deviceId !== LOCAL_MANAGED_DEVICE_ID)
      throw new Error("Include this device as owner.");
    const profiles = await Promise.all(
      members.map(async ({ deviceId, ...p }, i) => ({
        ...p,
        slot: i + 1,
        ...(i === 0
          ? this.store.identity
          : identity.parse(await this.net!.send(deviceId, ROOM.identity, {}))),
      })),
    );
    const c = charter.parse({
      id: randomUUID(),
      organization: organization
        ? { authority: organization.authority, id: organization.id }
        : undefined,
      name,
      delegate,
      external,
      moderate,
      readersOnly,
      members: profiles,
      expires: Date.now() + hours * 3600000,
    });
    if (!permittedDirectory(organization)) throw new Error("Managed room required.");
    const permit = organization ? await this.authority.register(organization.device, c) : undefined;
    const enrollment = { charter: c, signature: this.store.sign(c), permit };
    const result = this.install(
      enrollment,
      members.map((m) => m.deviceId),
      organization?.device,
    );
    if (previous && !previous.stopped && !previous.expired) {
      previous.apply({ kind: "stop" }, "person");
      void this.executor.tick(previous).catch(() => log.warn("Previous room stop pending."));
      void this.connect(previous);
    }
    await Promise.allSettled(
      members.slice(1).map((m) => this.net!.send(m.deviceId, ROOM.install, enrollment)),
    );
    await this.connect(this.room(c.id));
    return result;
  }
  private async connect(room: RoomLog) {
    if (!this.net || this.syncing.has(room.c.id)) return;
    this.syncing.add(room.c.id);
    try {
      // Peer names and local device ids can differ between desktops. Only a
      // pinned identity can receive a replica. Any paired desktop can relay it.
      await Promise.allSettled(
        this.net.ids().map(async (device) => {
          const nonce = randomUUID();
          const signed = z
            .object({ key: identity.shape.key, box: identity.shape.box, proof: z.string() })
            .parse(await this.net!.send(device, ROOM.identity, { nonce }));
          const peer = { key: signed.key, box: signed.box };
          verifyRoom(peer.key, { nonce, ...peer }, signed.proof);
          if (room.c.organization?.authority === peer.key && !room.record.authorityDevice)
            room.record.authorityDevice = device;
          const m = room.c.members.find((p) => p.key === peer.key && p.box === peer.box);
          if (!m || m.slot === room.me.slot) return;
          if (room.me.role === "owner" && !room.seen.has(m.slot)) {
            await this.net!.send(device, ROOM.install, {
              charter: room.c,
              signature: this.store.sign(room.c),
              permit: room.record.permit,
            });
          }
          const packet = room.packet(this.live(room), room.seen.get(m.slot) ?? []);
          const reply = await this.net!.send(device, ROOM.exchange, packet);
          room.merge(reply, m.slot);
        }),
      );
    } finally {
      this.syncing.delete(room.c.id);
    }
  }
  private async refreshPermit(room: RoomLog) {
    const ref = room.c.organization;
    if (
      !ref ||
      room.expired ||
      room.management?.state === "closed" ||
      (this.renewals.get(room.c.id) ?? 0) > Date.now()
    )
      return;
    const device =
      ref.authority === this.store.identity.key
        ? LOCAL_MANAGED_DEVICE_ID
        : room.record.authorityDevice;
    if (!device) return;
    this.renewals.set(room.c.id, Date.now() + 15000);
    try {
      room.acceptPermit(
        await this.authority.renew(device, room.c, room.me.role === "owner" && room.stopped),
      );
    } catch {
      // Keep using the last signed policy only until its local grace period ends.
      this.renewals.delete(room.c.id);
    }
  }
  async tick() {
    for (const id of this.store.list()) {
      if (!this.active) return;
      try {
        const room = this.room(id);
        await this.refreshPermit(room);
        if (!room.expired) await this.connect(room);
        if (!this.active) return;
        if (!room.stopped && !room.expired) room.flush();
        void this.cloud.sync(room);
        if (room.record.hook)
          void publishHook(room).catch(() => log.warn("Room webhook delivery pending."));
        await this.executor.tick(room);
      } catch {
        if (
          !this.cache.has(id) &&
          this.cloud.bucket &&
          (this.recovering.get(id) ?? 0) <= Date.now()
        ) {
          this.recovering.set(id, Date.now() + 60000);
          void this.store
            .recoverFiles(id, this.cloud.bucket)
            .catch(() => log.warn("Cloud file recovery pending."));
        }
        log.warn("Could not reconcile a team room. Retrying.");
      }
    }
  }
  // Socket access is deliberately limited to signed replication and enrollment.
  // Local writes derive their issuer from the host, never from a remote parameter.
  remote(method: string, raw: unknown) {
    if (method === ROOM.authority) return this.authority.handle(raw);
    if (method === ROOM.identity) {
      const { nonce } = z.object({ nonce: roomId.optional() }).strict().parse(raw);
      const identity = this.store.identity;
      return nonce ? { ...identity, proof: this.store.sign({ nonce, ...identity }) } : identity;
    }
    if (method === ROOM.install) return this.install(raw);
    if (method !== ROOM.exchange) throw new Error("Unsupported room request.");
    const packet = exchange.parse(raw);
    const room = this.room(packet.id);
    const cursor = room.merge(packet);
    return room.packet(this.live(room), cursor);
  }
  async local(method: string, raw: unknown) {
    if (method === ROOM.directory) {
      const result = await this.authority.local(raw);
      for (const room of this.cache.values())
        if (room.c.organization?.authority === result.authority) {
          this.renewals.delete(room.c.id);
          await this.refreshPermit(room);
        }
      return result;
    }
    if (method === ROOM.identify) {
      const { device } = z
        .object({ device: z.string().min(1).max(256) })
        .strict()
        .parse(raw);
      if (device === LOCAL_MANAGED_DEVICE_ID) return this.store.identity;
      const nonce = randomUUID();
      const { proof, ...peer } = identity
        .extend({ proof: z.string().max(128) })
        .parse(await this.net?.send(device, ROOM.identity, { nonce }));
      verifyRoom(peer.key, { nonce, ...peer }, proof);
      return peer;
    }
    if (method === ROOM.create) return this.create(raw);
    if (method === ROOM.list) {
      z.object({}).strict().parse(raw);
      return this.store.list().map((id) => {
        const r = this.tryRoom(id);
        if (!r)
          return {
            id,
            name: "Unavailable room · " + id.slice(0, 8),
            unavailable: true,
            stopped: false,
            unread: 0,
          };
        return {
          id,
          name: r.c.name,
          slot: r.me.slot,
          org: r.me.org,
          expires: r.c.expires,
          stopped: r.stopped || r.expired,
          unread: r.record.subscribed === false ? 0 : r.unread(),
        };
      });
    }
    if (method === ROOM.stopOrg || method === ROOM.pauseOrg) {
      const { org, paused } = z
        .object({ org: z.string().min(1).max(64), paused: z.boolean().optional() })
        .strict()
        .parse(raw);
      let count = 0;
      for (const id of this.store.list()) {
        const room = this.tryRoom(id);
        if (
          !room ||
          room.c.organization ||
          room.me.org !== org ||
          room.me.role !== "owner" ||
          room.stopped ||
          room.expired
        )
          continue;
        room.apply(
          method === ROOM.pauseOrg
            ? { kind: "pause", paused: z.boolean().parse(paused) }
            : { kind: "stop" },
          "person",
        );
        count++;
        void this.executor.tick(room).catch(() => log.warn("Room stop pending."));
        void this.connect(room);
      }
      return { count };
    }
    if (method !== ROOM.command) throw new Error("Unsupported room operation.");
    const { id, command: cmd } = request.parse(raw);
    const room = this.room(id);
    this.live(room);
    const git =
      cmd.kind === "assign" && cmd.branch
        ? await checkout(this.host, room.me.workspaceId)
        : undefined;
    if (cmd.kind === "read")
      return {
        ...room.view(cmd.query, cmd.thread),
        links: room.record.links,
        canMirror: !!process.env.COWORK_ROOM_BLOB_DIR,
        bucket: this.cloud.status(room),
        mirror: room.mirror,
        domainChecks: [...room.domainChecks.values()].filter((c) => Date.now() - c.time < 300000),
        hook: hookStatus(room),
      };
    if (cmd.kind === "cloud") return this.cloud.command(room, cmd.action);
    if (cmd.kind === "mirror") {
      if (!process.env.COWORK_ROOM_BLOB_DIR) throw new Error("No storage configured.");
      try {
        const count = await this.store.mirror(room.record);
        room.mirror = { count, time: Date.now() };
        return room.mirror;
      } catch {
        throw new Error(
          "Could not verify the backup. Check the mounted folder and file permissions.",
        );
      }
    }
    if (cmd.kind === "checkDomain") {
      if (room.stopped || room.expired) throw new Error("Room closed.");
      const result = await checkRoomDomain(room.member(cmd.slot));
      room.domainChecks.set(cmd.slot, result);
      return result;
    }
    if (cmd.kind === "hook") return setHook(room, cmd.enabled);
    const result = room.apply(cmd, "person", git);
    if (cmd.kind === "stop") {
      await this.executor.tick(room);
      this.renewals.delete(room.c.id);
      await this.refreshPermit(room);
      void this.connect(room);
    }
    return result;
  }
  private async waitForPost(
    room: RoomLog,
    cmd: Extract<ReturnType<typeof command.parse>, { kind: "wait" }>,
    external: boolean,
    taskId?: string,
  ) {
    const until = Date.now() + cmd.timeout;
    const start = cmd.after
      ? room.events.findIndex((e) => e.id === cmd.after) + 1
      : room.events.length;
    if (
      cmd.after &&
      (!start ||
        !room
          .view(undefined, undefined, external ? "external" : "agent")
          .events.some((e) => e.id === cmd.after && e.data.kind === "message"))
    )
      throw new Error("Unknown cursor.");
    for (;;) {
      if (room.stopped || room.expired || room.paused || (external && !room.externalEnabled))
        throw new Error("Room unavailable.");
      if (taskId) this.binding(taskId);
      const ids = new Set(room.events.slice(start).map((e) => e.id));
      const messages = room
        .view(cmd.query, undefined, external ? "external" : "agent")
        .events.filter((e) => ids.has(e.id) && e.data.kind === "message")
        .slice(0, 40)
        .map(({ id, from, time, data }) => ({ id, from, time, data }));
      if (messages.length || Date.now() >= until) return { messages, timedOut: !messages.length };
      await delay(Math.min(250, until - Date.now()));
    }
  }
  external(raw: unknown) {
    const { id, command: cmd } = request.parse(raw);
    const room = this.room(id);
    if (!room.externalEnabled || room.expired || room.stopped || room.paused)
      throw new Error("External room access disabled.");
    if (cmd.kind === "wait") return this.waitForPost(room, cmd, true);
    if (cmd.kind === "receiptQuery") {
      const item = room.byId(cmd.message);
      if (item?.origin === "external" && item.data.kind === "message" && !item.data.target)
        return {
          status: "published",
          received: new Set(
            room.events
              .filter((e) => e.data.kind === "receipt" && e.data.message === cmd.message)
              .map((e) => e.from),
          ).size,
        };
      return {
        status: room.record.held?.some((e) => e.id === cmd.message)
          ? "pending"
          : room.record.rejected?.includes(cmd.message)
            ? "rejected"
            : "unknown",
      };
    }
    if (cmd.kind === "read") {
      const { events } = room.view(cmd.query, cmd.thread, "external");
      return {
        messages: events.slice(-100).map(({ id, from, time, data }) => ({ id, from, time, data })),
      };
    }
    if (cmd.kind !== "message" || cmd.target || cmd.at)
      throw new Error("Only room broadcasts are enabled.");
    if (room.c.readersOnly) throw new Error("External access is read-only.");
    if (room.c.moderate) return room.hold(cmd);
    return room.apply(cmd, "external");
  }
  // Agent and credential access both use the locally admitted task receipt.
  private binding(taskId: string) {
    for (const id of this.store.list()) {
      const room = this.tryRoom(id);
      if (!room || room.stopped || room.expired || room.paused) continue;
      for (const job of room.jobs()) {
        if (job.data.target !== room.me.slot) continue;
        const state = latest(room.events, job.id);
        if (state?.task === taskId && state.stage === "running") return { room, job };
      }
    }
    throw new Error("No running team assignment.");
  }
  async beforeTool(taskId: string, read: boolean, signal?: AbortSignal) {
    for (let i = 0; i < 120; i++) {
      const { room, job } = this.binding(taskId);
      if (room.paused) throw new Error("The owner paused this room.");
      if (job.data.deadline && job.data.deadline <= Date.now())
        throw new Error("Assignment expired.");
      if (read || !job.data.standby || ownership(room.events, job.id)?.target === room.me.slot)
        return;
      if (
        !room.events.some(
          (e) => e.from === room.me.slot && e.data.kind === "reserve" && e.data.job === job.id,
        )
      )
        room.append({ kind: "reserve", job: job.id }, "system");
      await delay(250, undefined, { signal });
    }
    throw new Error("Waiting for the backup to confirm ownership. No action was taken.");
  }
  agent(taskId: string, raw: unknown) {
    const { room, job } = this.binding(taskId);
    const cmd = command.parse(raw);
    if (cmd.kind === "wait") return this.waitForPost(room, cmd, false, taskId);
    if (job.data.mode === "plan" && !["read", "checkpoint", "result"].includes(cmd.kind))
      throw new Error("Plan tasks can only read the room and submit their own progress or result.");
    if (cmd.kind === "read") {
      const { events, online } = room.view(cmd.query, cmd.thread, "agent");
      return {
        members: room.c.members.map(({ slot, name, skills, gpu, role }) => ({
          slot,
          name,
          skills,
          gpu,
          role,
        })),
        online,
        slot: room.me.slot,
        assignment: job.id,
        events: events.slice(-40).map(({ id, from, data }) => ({ id, from, data })),
        credentials: this.grants(room, job.id),
      };
    }
    if (
      job.data.standby &&
      cmd.kind !== "checkpoint" &&
      ownership(room.events, job.id)?.target !== room.me.slot
    )
      throw new Error("Assignment ownership pending.");
    if ((cmd.kind === "checkpoint" || cmd.kind === "result") && cmd.job !== job.id)
      throw new Error("Wrong task.");
    if (!["message", "checkpoint", "result", "assign", "document"].includes(cmd.kind))
      throw new Error("Unavailable room action.");
    return room.apply(cmd, "agent");
  }
  private grants(room: RoomLog, job: string) {
    return room.events.flatMap((e) =>
      e.from === 1 &&
      e.data.kind === "grant" &&
      e.data.job === job &&
      e.data.expires > Date.now() &&
      !room.events.some((r) => r.from === 1 && r.data.kind === "revoke" && r.data.grant === e.id)
        ? [{ credentialId: "room:" + e.id, host: e.data.host, expires: e.data.expires }]
        : [],
    );
  }
  credential(taskId: string, id: string, url: string) {
    const { room, job } = this.binding(taskId);
    const grant = this.grants(room, job.id).find((g) => g.credentialId === id);
    const dest = new URL(url);
    if (
      !grant ||
      dest.protocol !== "https:" ||
      dest.host !== grant.host ||
      dest.username ||
      dest.password
    )
      throw new Error("Unavailable delegated credential.");
    const entry = room.byId(id.slice(5))?.data;
    if (entry?.kind !== "grant") throw new Error("Invalid delegation.");
    const value = this.store
      .decrypt(entry.cipher, JSON.stringify([room.c.id, job.id, grant.host, grant.expires]))
      .toString("utf8");
    if (!value || /[\r\n]/.test(value)) throw new Error("Invalid delegation.");
    return value;
  }
}
export function startRooms(
  db: Database.Database,
  host: RoomHost & Pick<AgentDaemon, "getQueueStatus">,
  net?: Transport,
) {
  let model = "",
    at = 0;
  bindRooms(
    new RoomService(
      host,
      new RoomStore(),
      (id) => serviceStatements(db).unit("usageTelemetry_taskUsage", [id]),
      () => {
        if (Date.now() - at > 30000) {
          at = Date.now();
          void import("../agent/llm/provider-factory")
            .then(({ LLMProviderFactory }) => {
              model = LLMProviderFactory.getSelectedModel() || "";
            })
            .catch(() => {
              model = "";
            });
        }
        return model;
      },
      net,
      () => {
        const { runningCount, queuedCount } = host.getQueueStatus();
        return runningCount + queuedCount;
      },
    ),
  );
}
export function registerRoomMethods(
  server: Pick<ControlPlaneServer, "registerMethod">,
  scope: (client: unknown, s: "admin") => void,
) {
  for (const name of [ROOM.identity, ROOM.install, ROOM.exchange, ROOM.external, ROOM.authority])
    server.registerMethod(name, async (client, params) => {
      scope(client, "admin");
      return name === ROOM.external ? rooms().external(params) : rooms().remote(name, params);
    });
}
