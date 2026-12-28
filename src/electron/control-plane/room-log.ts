import { checkPermit, permitDuration, permittedDirectory } from "./room-permit";
import { permit, type OrgPermit } from "../../shared/room-organization";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  charter,
  command,
  event,
  eventData,
  exchange,
  latest,
  effectiveJob,
  ownership,
  approvalFor,
  validOutput,
  roomId,
  type Job,
  type Command,
  type Data,
  type RoomEvent,
  type Presence,
  type RoomView,
  type Exchange,
} from "../../shared/team-room";
import { containsSecret } from "../memory/sensitive-content";
import { RoomStore, verifyRoom, type RecordState } from "./room-store";

export const enrollment = z
  .object({ charter, signature: event.shape.signature, permit: permit.optional() })
  .strict();
const atEnd = new Set(["completed", "failed", "cancelled", "expired", "blocked"]);
const staleMs = 30_000;

export function verifyCharter(raw: unknown) {
  const payload = enrollment.parse(raw);
  const c = payload.charter;
  if (
    c.members[0].role !== "owner" ||
    c.members.some((m, i) => m.slot !== i + 1 || (i > 0 && m.role === "owner")) ||
    new Set(c.members.map((m) => m.key)).size !== c.members.length ||
    new Set(c.members.map((m) => m.box)).size !== c.members.length ||
    c.expires > Date.now() + 30 * 86400000 ||
    c.expires <= Date.now()
  )
    throw new Error("Invalid room membership.");
  verifyRoom(c.members[0].key, c, payload.signature);
  return c;
}

export class RoomLog {
  online = new Map<number, Presence>();
  mirror?: { time: number; count: number };
  domainChecks = new Map<number, { slot: number; matched: boolean; time: number }>();
  // Acknowledgements for replication and the liveness cache are deliberately
  // disposable. Only the receiver's persisted event sequence permits skipping.
  seen = new Map<number, number[]>();
  constructor(
    readonly record: RecordState,
    readonly store: RoomStore,
  ) {}
  get c() {
    return this.record.charter;
  }
  get me() {
    return this.member(this.record.slot);
  }
  get events() {
    return this.record.events;
  }
  get externalEnabled() {
    const row = this.events.filter((e) => e.from === 1 && e.data.kind === "access").at(-1)?.data;
    return this.c.external && (row?.kind !== "access" || row.enabled);
  }
  get management(): RoomView["management"] {
    if (!permittedDirectory(this.c.organization))
      return { state: "offline", approval: true, cloud: false, revision: 0 };
    if (!this.c.organization) return;
    const token = this.record.permit;
    const state =
      token?.state === "closed"
        ? "closed"
        : !token || token.issued + permitDuration <= Date.now()
          ? "offline"
          : token.state;
    return {
      state,
      approval: token?.approval ?? true,
      cloud: !!token?.cloud && state === "active",
      revision: token?.revision ?? 0,
    };
  }
  acceptPermit(token: OrgPermit) {
    const checked = checkPermit(this.c, token),
      prev = this.record.permit;
    if (
      prev &&
      (prev.state === "closed" ||
        prev.revision > checked.revision ||
        (prev.revision === checked.revision && prev.issued >= checked.issued))
    )
      return;
    if (
      prev?.state === "active" &&
      checked.state === "active" &&
      prev.revision === checked.revision &&
      checked.issued - prev.issued < 15000
    )
      return;
    this.store.save({ ...this.record, permit: checked });
    this.record.permit = checked;
  }
  get paused() {
    if (this.management && this.management.state !== "active") return true;
    const d = this.events.filter((e) => e.from === 1 && e.data.kind === "pause").at(-1)?.data;
    return d?.kind === "pause" && d.paused;
  }
  get stopped() {
    return this.management?.state === "closed" || this.events.some((e) => e.data.kind === "stop");
  }
  get expired() {
    return this.c.expires <= Date.now();
  }
  member(slot: number) {
    const m = this.c.members[slot - 1];
    if (!m || m.slot !== slot) throw new Error("Unknown room member.");
    return m;
  }
  byId(id: string) {
    return this.events.find((e) => e.id === id);
  }
  job(id: string) {
    const item = this.byId(id);
    if (item?.data.kind !== "assign") throw new Error("Unknown assignment.");
    return effectiveJob(this.events, id, item.data);
  }
  jobs() {
    return this.events
      .filter((e): e is RoomEvent & { data: Job } => e.data.kind === "assign")
      .map((e) => ({ ...e, data: effectiveJob(this.events, e.id, e.data) }));
  }
  cursor() {
    const cursor = this.c.members.map(() => 0);
    for (const e of this.events) cursor[e.from - 1] = e.seq;
    return cursor;
  }
  private commit(events: RoomEvent[], scheduled = this.record.scheduled) {
    const next = { ...this.record, events, scheduled };
    this.store.save(next);
    Object.assign(this.record, next);
  }
  private validate(e: RoomEvent) {
    const sender = this.member(e.from);
    const d = e.data;
    const person = e.origin === "person";
    const operator = sender.role === "owner" || sender.role === "dispatcher";
    if (
      e.room !== this.c.id ||
      e.time > this.c.expires ||
      (e.origin === "external" &&
        (!this.c.external ||
          this.c.readersOnly ||
          (this.c.moderate && sender.role !== "owner") ||
          d.kind !== "message" ||
          !!d.target))
    )
      throw new Error("Outside room scope.");
    if (d.kind === "receipt") {
      if (e.origin !== "system") throw new Error("Unexpected receipt.");
      return;
    }
    if (sender.role === "observer") throw new Error("Read-only member.");
    if ("target" in d && d.target) this.member(d.target);
    if (d.kind === "attachment") {
      const data = Buffer.from(d.text, "base64"),
        ext = d.name.split(".").pop()?.toLowerCase();
      const valid =
        ext === "pdf"
          ? data.subarray(0, 5).toString() === "%PDF-"
          : ext === "png"
            ? data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
            : ext === "webp"
              ? data.subarray(0, 4).toString() === "RIFF" &&
                data.subarray(8, 12).toString() === "WEBP"
              : data[0] === 255 && data[1] === 216 && data[2] === 255;
      if (
        !person ||
        !valid ||
        data.toString("base64") !== d.text ||
        containsSecret(data.toString("latin1"))
      )
        throw new Error("Unsupported attachment.");
    }
    if (d.kind === "assign") {
      if (
        this.member(d.target).role === "observer" ||
        (d.standby &&
          (d.standby === d.target || d.commit || this.member(d.standby).role === "observer")) ||
        !(
          (operator && person) ||
          (e.origin === "agent" && this.c.delegate && operator && d.mode === "plan" && !d.commit)
        )
      )
        throw new Error("Assignment not permitted.");
    }
    if (
      (d.kind === "access" ||
        d.kind === "pause" ||
        d.kind === "decision" ||
        d.kind === "stop" ||
        d.kind === "grant" ||
        d.kind === "revoke") &&
      (!person || sender.role !== "owner")
    )
      throw new Error("Only the room owner can do this.");
    if (["reserve", "allocate", "progress"].includes(d.kind) && e.origin !== "system")
      throw new Error("Only a worker can report execution.");
    if (d.kind === "pin" && (!person || !operator)) throw new Error("Dispatcher required.");
    if (d.kind === "document" && !person && e.origin !== "agent")
      throw new Error("Document editing is unavailable.");
  }
  append(
    data: Data,
    origin: RoomEvent["origin"],
    id = randomUUID() as string,
    scheduled = this.record.scheduled,
  ) {
    const finalReceipt = origin === "system" && data.kind === "progress" && atEnd.has(data.stage);
    if ((this.stopped || this.expired) && !finalReceipt) throw new Error("Room is closed.");
    if (this.byId(id)) throw new Error("Duplicate room event.");
    const body = {
      id,
      room: this.c.id,
      from: this.me.slot,
      seq: this.cursor()[this.me.slot - 1] + 1,
      time: Math.min(Date.now(), this.c.expires),
      origin,
      data: eventData.parse(data),
    };
    const signed = event.parse({ ...body, signature: this.store.sign(body) });
    this.validate(signed);
    this.commit([...this.events, signed], scheduled);
    return id;
  }
  packet(live: Presence, cursor: number[]): Exchange {
    const events: RoomEvent[] = [];
    let size = 0;
    for (const e of this.events) {
      if (this.management && this.management.state !== "active") break;
      if (e.seq <= (cursor[e.from - 1] ?? 0)) continue;
      size += Buffer.byteLength(JSON.stringify(e));
      if (size > 600000 || events.length >= 64) break;
      events.push(e);
    }
    const body = { id: this.c.id, cursor: this.cursor(), events, live, permit: this.record.permit };
    return { ...body, proof: this.store.sign(body) };
  }
  merge(raw: unknown, expected?: number) {
    const { proof, ...packet } = exchange.parse(raw);
    const { live, events, cursor, id } = packet;
    if (
      id !== this.c.id ||
      live.slot === this.me.slot ||
      (expected && live.slot !== expected) ||
      Math.abs(Date.now() - live.at) > staleMs ||
      cursor.length !== this.c.members.length
    )
      throw new Error("Stale or unexpected peer.");
    verifyRoom(this.member(live.slot).key, packet, proof);
    if (packet.permit) this.acceptPermit(packet.permit);
    if (this.management && this.management.state !== "active") return cursor;
    const have = this.cursor();
    const next = [...this.events];
    for (const e of events) {
      const { signature, ...body } = e;
      verifyRoom(this.member(e.from).key, body, signature);
      this.validate(e);
      if (e.seq <= have[e.from - 1]) {
        if (!next.some((x) => x.from === e.from && x.seq === e.seq && x.signature === signature))
          throw new Error("Conflicting journal history.");
        continue;
      }
      if (
        e.from === this.me.slot ||
        e.seq !== have[e.from - 1] + 1 ||
        next.some((x) => x.id === e.id)
      )
        throw new Error("Out-of-order room entry.");
      have[e.from - 1]++;
      next.push(e);
    }
    if (next.length !== this.events.length) this.commit(next);
    this.online.set(live.slot, live);
    this.seen.set(live.slot, cursor);
    return cursor;
  }
  // An author fixes a single destination before advertising the assignment.
  // Replaying the same event on any other host never creates a second worker.
  choose(input: Extract<Command, { kind: "assign" }>) {
    const ranked = this.c.members.flatMap((m) => {
      if (
        m.role === "observer" ||
        m.slot === input.standby ||
        (input.target && input.target !== m.slot) ||
        (input.gpu && !m.gpu) ||
        (input.skill && !m.skills.some((s) => s.toLowerCase() === input.skill?.toLowerCase()))
      )
        return [];
      const live = this.online.get(m.slot);
      if (!live || Date.now() - live.at > staleMs)
        return input.target && !input.model && !input.memory ? [{ slot: m.slot, score: -1 }] : [];
      if (live.freeGiB < (input.memory ?? 0) || (input.model && live.model !== input.model))
        return [];
      const waiting = this.jobs().filter(
        (j) => j.data.target === m.slot && !atEnd.has(latest(this.events, j.id)?.stage ?? ""),
      ).length;
      return [
        {
          slot: m.slot,
          score: (live.cores + Math.min(64, live.freeGiB) / 4) / (1 + live.busy + waiting),
        },
      ];
    });
    const target = ranked.sort((a, b) => b.score - a.score || a.slot - b.slot)[0]?.slot;
    if (!target) throw new Error("No available device matches these requirements.");
    return target;
  }
  private message(
    input: Extract<Command, { kind: "message" }>,
    origin: RoomEvent["origin"],
    id: string,
    due = false,
  ) {
    const { target, text, reply, at } = input;
    if (reply) {
      const parent = this.byId(reply);
      if (!parent || parent.data.kind !== "message") throw new Error("Unknown thread.");
      if (
        parent.data.target &&
        (parent.from === this.me.slot
          ? parent.data.target
          : parent.data.target === this.me.slot
            ? parent.from
            : 0) !== target
      )
        throw new Error("Keep private replies in their thread.");
    }
    if (target) this.member(target);
    if (at && at > Date.now()) {
      if (
        origin !== "person" ||
        at >= this.c.expires ||
        this.me.role === "observer" ||
        this.record.scheduled.length >= 100
      )
        throw new Error("Cannot schedule this message.");
      this.commit(this.events, [...this.record.scheduled, { id, at, text, reply, target, origin }]);
      return id;
    }
    const content = target ? this.store.direct(text, this.member(target), this.c.id + id) : text;
    return this.append(
      { kind: "message", text: content, target, reply },
      origin,
      id,
      due ? this.record.scheduled.filter((s) => s.id !== id) : this.record.scheduled,
    );
  }
  hold(input: Extract<Command, { kind: "message" }>) {
    if (this.me.role !== "owner" || !input.key || containsSecret(input.text))
      throw new Error("Send a public update with a retry key to the room owner.");
    const id = input.key;
    if (this.byId(id)) return this.apply(input, "external");
    const held = this.record.held ?? [];
    const previous = held.find((e) => e.id === id);
    if (previous) {
      if (previous.text !== input.text || previous.reply !== input.reply)
        throw new Error("Request ID conflict.");
      return { id, status: "pending" };
    }
    if (this.record.rejected?.includes(id)) return { id, status: "rejected" };
    if (held.length >= 100 || this.record.scheduled.some((e) => e.id === id))
      throw new Error("Cannot queue this post.");
    if (input.reply) {
      const parent = this.byId(input.reply)?.data;
      if (parent?.kind !== "message" || parent.target) throw new Error("Unknown thread.");
    }
    const next = { ...this.record, held: [...held, { id, text: input.text, reply: input.reply }] };
    this.store.save(next);
    Object.assign(this.record, next);
    return { id, status: "pending" };
  }
  private firstSeen = new Map<string, number>();
  arbitrate() {
    for (const e of this.events) {
      const job = e.data;
      if (job.kind !== "assign" || job.standby !== this.me.slot || ownership(this.events, e.id))
        continue;
      if ((job.approval || this.management?.approval) && approvalFor(this.events, e.id) !== true)
        continue;
      if (!this.firstSeen.has(e.id)) this.firstSeen.set(e.id, Date.now());
      const keep = this.events.some(
        (x) =>
          x.from === job.target &&
          "job" in x.data &&
          x.data.job === e.id &&
          (x.data.kind === "reserve" ||
            (x.data.kind === "progress" && (atEnd.has(x.data.stage) || x.data.waiting))),
      );
      if (keep) {
        this.append({ kind: "allocate", job: e.id, target: job.target }, "system");
        continue;
      }
      const last = Math.max(this.firstSeen.get(e.id)!, this.online.get(job.target)?.at ?? 0);
      if (Date.now() - last < 60000 || (job.deadline && job.deadline <= Date.now())) continue;
      const resume = this.events
        .filter(
          (x) =>
            x.from === job.target &&
            x.data.kind === "checkpoint" &&
            x.data.job === e.id &&
            x.origin !== "system",
        )
        .at(-1)?.id;
      this.append({ kind: "allocate", job: e.id, target: this.me.slot, resume }, "system");
    }
  }
  flush() {
    if (this.paused) return;
    this.arbitrate();
    for (const s of this.record.scheduled)
      if (s.at <= Date.now())
        this.message(
          { kind: "message", text: s.text, reply: s.reply, target: s.target },
          s.origin,
          s.id,
          true,
        );
    for (const e of this.events) {
      if (
        e.data.kind === "message" &&
        e.from !== this.me.slot &&
        (!e.data.target || e.data.target === this.me.slot) &&
        !this.events.some(
          (x) => x.from === this.me.slot && x.data.kind === "receipt" && x.data.message === e.id,
        )
      )
        this.append({ kind: "receipt", message: e.id }, "system");
    }
  }
  apply(raw: unknown, origin: RoomEvent["origin"], git?: { branch: string; commit: string }) {
    const input = command.parse(raw);
    if (input.kind === "assign" && this.management?.approval) input.approval = true;
    if (input.kind === "read") return this.view(input.query, input.thread, origin);
    if (
      input.kind === "cloud" ||
      input.kind === "mirror" ||
      input.kind === "checkDomain" ||
      input.kind === "hook" ||
      input.kind === "wait" ||
      input.kind === "receiptQuery"
    )
      throw new Error("Use a message client.");
    if (input.kind === "moderate") {
      const entry = this.record.held?.find((e) => e.id === input.message);
      if (!entry || origin !== "person" || this.me.role !== "owner" || this.stopped || this.expired)
        throw new Error("No pending post.");
      if (input.allow) {
        if (!this.externalEnabled) throw new Error("External access is closed.");
        this.apply(
          { kind: "message", text: entry.text, reply: entry.reply, key: entry.id },
          "external",
        );
      }
      const next = {
        ...this.record,
        held: this.record.held?.filter((e) => e.id !== entry.id),
        rejected: input.allow
          ? this.record.rejected
          : [...(this.record.rejected ?? []), entry.id].slice(-1000),
      };
      this.store.save(next);
      Object.assign(this.record, next);
      return { updated: true };
    }
    if (input.kind === "mark" && origin === "person") {
      const next = {
        ...this.record,
        readThrough: this.events.length,
        subscribed: input.subscribe ?? this.record.subscribed,
      };
      this.store.save(next);
      Object.assign(this.record, next);
      return { updated: true };
    }
    if (input.kind === "unschedule" && origin === "person") {
      const keep = this.record.scheduled.filter((s) => s.id !== input.message);
      if (keep.length === this.record.scheduled.length)
        throw new Error("Post has already been sent or cancelled.");
      this.commit(this.events, keep);
      return { cancelled: true };
    }
    if (input.kind === "mark" || input.kind === "unschedule")
      throw new Error("Local operation only.");
    if (this.paused && !["pause", "stop", "revoke", "access"].includes(input.kind))
      throw new Error("Room paused.");
    if (
      input.kind === "decision" &&
      (!(this.job(input.job).approval || this.management?.approval) ||
        approvalFor(this.events, input.job) !== undefined)
    )
      throw new Error("No pending approval.");
    if (this.stopped || this.expired || !this.record.enabled) throw new Error("Room is closed.");
    if ("text" in input && input.kind !== "attachment" && containsSecret(input.text))
      throw new Error("Remove sensitive content before sharing.");
    const id = "key" in input && input.key ? roomId.parse(input.key) : randomUUID();
    const prior = this.byId(id);
    if (prior || this.record.scheduled.some((s) => s.id === id)) {
      const scheduled = this.record.scheduled.find((s) => s.id === id);
      let same = false;
      if (scheduled && input.kind === "message")
        same =
          scheduled.origin === origin &&
          scheduled.text === input.text &&
          scheduled.at === input.at &&
          scheduled.target === input.target &&
          scheduled.reply === input.reply;
      if (prior?.origin === origin && prior.from === this.me.slot) {
        const d = prior.data;
        if (d.kind === "message" && input.kind === "message") {
          const text = d.target ? this.store.reveal(d.text, true, this.c.id + id) : d.text;
          same = text === input.text && d.target === input.target && d.reply === input.reply;
        }
        if (d.kind === "assign" && input.kind === "assign") {
          const { key: _key, branch, ...rest } = input;
          const parsed = eventData.parse({
            ...rest,
            target: input.target ?? d.target,
            ...(branch ? { commit: d.commit, branch: d.branch } : {}),
          });
          same = !!branch === !!d.commit && JSON.stringify(parsed) === JSON.stringify(d);
        }
      }
      if (!same) throw new Error("Request ID conflict.");
      return { id, replayed: true };
    }
    if (input.kind === "message") return { id: this.message(input, origin, id) };
    if (input.kind === "assign") {
      if (input.deadline && (input.deadline <= Date.now() || input.deadline > this.c.expires))
        throw new Error("Invalid assignment deadline.");
      for (const parent of input.after) this.job(parent);
      if (
        input.checkpoint &&
        (this.byId(input.checkpoint)?.data.kind !== "checkpoint" ||
          this.jobs().some((j) => j.data.checkpoint === input.checkpoint))
      )
        throw new Error("Unknown or already assigned checkpoint.");
      if (
        this.jobs().length >= 256 ||
        (origin === "agent" && this.jobs().filter((j) => j.origin === "agent").length >= 16)
      )
        throw new Error("Assignment limit reached.");
      const { key: _key, branch, ...rest } = input;
      if (branch && !git) throw new Error("No clean checkout.");
      const target = this.choose(input);
      if (input.standby) {
        if (branch || target === input.standby || origin !== "person")
          throw new Error("Choose a separate backup for a task without a Git worktree.");
        this.choose({ ...input, standby: undefined, target: input.standby });
      }
      return { id: this.append({ ...rest, target, ...git }, origin, id) };
    }
    if (input.kind === "checkpoint" || input.kind === "result") {
      const job = this.job(input.job);
      if (job.target !== this.me.slot || atEnd.has(latest(this.events, input.job)?.stage ?? ""))
        throw new Error("Not an active local assignment.");
      if (input.kind === "result" && !validOutput(job, input.text))
        throw new Error("Missing required string fields.");
    }
    if (input.kind === "grant") {
      if (this.job(input.job).standby)
        throw new Error("Delegate credentials only to fixed assignments.");
      if (atEnd.has(latest(this.events, input.job)?.stage ?? ""))
        throw new Error("Assignment closed.");
      if (
        input.expires <= Date.now() ||
        input.expires > Math.min(this.c.expires, Date.now() + 86400000)
      )
        throw new Error("Invalid grant expiry.");
    }
    if (input.kind === "document") {
      const parents = new Set(
        this.events
          .filter((e) => e.data.kind === "document" && e.data.name === input.name)
          .map((e) => e.id),
      );
      if (input.parents.some((p) => !parents.has(p))) throw new Error("Unknown document version.");
    }
    return { id: this.append(input, origin, id) };
  }
  unread() {
    return this.events
      .slice(this.record.readThrough ?? 0)
      .filter(
        (e) =>
          e.from !== this.me.slot &&
          e.data.kind === "message" &&
          (!e.data.target || e.data.target === this.me.slot),
      ).length;
  }
  view(query = "", thread?: string, origin: RoomEvent["origin"] = "person"): RoomView {
    const external = origin === "external";
    const events: RoomEvent[] = [];
    const within = new Set(thread ? [thread] : []);
    for (const e of this.events) {
      let d = e.data;
      // Only a named worker can report a result. Also enforce this on reads
      // since another author's job can arrive after the progress record.
      if (d.kind === "progress" || d.kind === "result" || d.kind === "checkpoint") {
        const job = this.byId(d.job)?.data;
        if (
          job?.kind !== "assign" ||
          (job.target !== e.from && effectiveJob(this.events, d.job, job).target !== e.from)
        )
          continue;
      }
      if (origin !== "person" && d.kind === "attachment") continue;
      if (external && (d.kind !== "message" || d.target)) continue;
      if (d.kind === "message" && d.target) {
        if (d.target !== this.me.slot && e.from !== this.me.slot) continue;
        try {
          d = { ...d, text: this.store.reveal(d.text, e.from === this.me.slot, this.c.id + e.id) };
        } catch {
          continue;
        }
      }
      if (d.kind === "grant") d = { ...d, cipher: "sealed" };
      if (thread && !within.has(e.id)) {
        if (d.kind !== "message" || !d.reply || !within.has(d.reply)) continue;
        within.add(e.id);
      }
      if (query && !JSON.stringify(d).toLowerCase().includes(query.toLowerCase())) continue;
      events.push({ ...e, data: d });
    }
    return {
      charter: this.c,
      slot: this.me.slot,
      online: [...this.online.values()].filter((p) => Date.now() - p.at < staleMs),
      events,
      stopped: this.stopped || this.expired,
      externalEnabled: this.externalEnabled,
      held: origin === "person" && this.me.role === "owner" ? this.record.held : undefined,
      pending: this.record.scheduled.length,
      paused: this.paused,
      management: this.management,
      ...(origin === "person"
        ? {
            subscribed: this.record.subscribed ?? true,
            unread: this.unread(),
            scheduled: this.record.scheduled.map(({ id, at, text }) => ({ id, at, text })),
          }
        : {}),
    };
  }
}
