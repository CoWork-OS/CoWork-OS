import { z } from "zod";
import { createHash } from "node:crypto";
import { type Run, record } from "./device-run-record";
import { configuredBucket, type RoomBucket } from "./room-bucket";
import { RoomStore, type RunVault } from "./room-store";
import { RunPresence } from "./device-run-presence";
import { MAX_STANDBYS } from "../../shared/device-run";
import { identity } from "../../shared/team-room";

export type CoordinatorNetwork = {
  ids: () => string[];
  identify: (id: string) => Promise<unknown>;
  profile?: RoomStore;
  destination?: () => RoomBucket | undefined;
  monotonic?: () => number;
};

const envelope = z
  .object({
    wrapped: z
      .array(z.string().length(344))
      .min(2)
      .max(MAX_STANDBYS + 1),
    encrypted: z.string(),
  })
  .strict();
const fingerprint = (s: string) => createHash("sha256").update(s).digest("hex");
const context = (bucket: string) => "cowork/coordination/v1/" + bucket;
const ticketFor = (bucket: string, wrapped: string[]) =>
  fingerprint(JSON.stringify([context(bucket), wrapped]));
const stateKey = (ticket: string) => "coordination:" + ticket;
const checkpoint = z
  .object({ run: record.omit({ localRecovery: true }).strict(), removed: z.boolean() })
  .strict();

export class CoordinatorProfiles {
  readonly profile: RoomStore;
  readonly now: () => number;
  private cached?: RoomBucket;
  constructor(private network: CoordinatorNetwork) {
    this.profile = network.profile ?? new RoomStore();
    this.now = network.monotonic ?? (() => performance.now());
  }
  bucket(label: string) {
    const value = (this.network.destination ?? configuredBucket)();
    if (!value || value.label !== label) throw new Error("Check the original coordination bucket.");
    if (this.cached?.label !== label) this.cached = value;
    return this.cached;
  }
  async hostKey(id: string) {
    const host = identity.parse(await this.network.identify(id));
    return fingerprint(JSON.stringify([host.key, host.box]));
  }
  async bind(run: Run) {
    const keys = await Promise.all(run.members.map((m) => this.hostKey(m.deviceId)));
    if (new Set(keys).size !== keys.length) throw new Error("Each worker needs its own profile.");
    run.members.forEach((m, i) => {
      m.hostKey = keys[i];
    });
  }
  // Managed-device IDs belong to one desktop. Only signed identity probes
  // from that desktop's existing admin pairings can restore the routes.
  async routes(run: Run) {
    const routes = new Map<string, string>();
    await Promise.all(
      this.network.ids().map(async (id) => {
        try {
          routes.set(await this.hostKey(id), id);
        } catch {
          /* Leave unverified hosts disconnected. */
        }
      }),
    );
    for (const [i, m] of run.members.entries()) {
      if (!m.hostKey) throw new Error("Missing host identity.");
      m.deviceId = routes.get(m.hostKey) ?? "unmapped:" + i;
    }
  }
}

// A leader stops dispatching after 35 seconds without a confirmed write.
// A follower must observe one unchanged bucket version for a full minute.
// No clock synchronization is required. Fresh processes always start as
// followers, even on a desktop that was previously in charge.
export class RunLeadership {
  private version?: string;
  private observed = 0;
  private renewed = -Infinity;
  private wall = -Infinity;
  private tail = Promise.resolve();
  private lost = false;
  private removed = false;
  private wrapped: string[] = [];
  private key?: RunVault;
  private readVersion = 0;
  private slot = 1;
  private receipts?: RunPresence;
  private get presence() {
    return (this.receipts ??= new RunPresence(
      this.vault,
      this.ticket,
      this.slot,
      this.wrapped.length,
      this.profiles.profile.identity.box,
      this.profiles.now,
    ));
  }
  async announce(run: Run) {
    await this.presence.announce(this.profiles.bucket(this.label), run);
  }
  async checkStandby() {
    await this.presence.check(this.profiles.bucket(this.label));
  }
  standbys(term: number) {
    return this.presence.report(term);
  }
  private get recoveryContext() {
    return "cowork/replacement/v1/" + this.ticket;
  }
  async recover(vault: RunVault, runId: string, minRevision: number) {
    this.key = vault;
    this.slot = 0;
    this.readVersion = minRevision;
    const run = await this.follow();
    if (!run || run.runId !== runId) throw new Error("Recovery unavailable.");
    return run;
  }
  constructor(
    private profiles: CoordinatorProfiles,
    readonly label: string,
    readonly ticket: string,
  ) {}
  static async create(
    profiles: CoordinatorProfiles,
    run: Run,
    box: string | string[],
    label: string,
  ) {
    await profiles.bind(run);
    const { wrapped, vault } = profiles.profile.wrapRunKey(box, context(label));
    const ticket = ticketFor(label, wrapped);
    const leader = new RunLeadership(profiles, label, ticket);
    leader.key = vault;
    leader.wrapped = wrapped;
    run.continuity = {
      ticket,
      bucket: label,
      revision: 0,
      term: 1,
      startedAt: Date.now(),
      role: "leader",
    };
    await leader.write(run, true);
    return leader;
  }
  get vault() {
    if (!this.key) throw new Error("Missing coordinator key.");
    return this.key;
  }
  get valid() {
    return (
      !this.lost &&
      this.profiles.now() - this.renewed < 35000 &&
      Date.now() >= this.wall &&
      Date.now() - this.wall < 35000
    );
  }
  get due() {
    return this.profiles.now() - this.renewed >= 10000;
  }
  fence() {
    this.lost = true;
    this.renewed = -Infinity;
  }
  async follow(previous?: Run, claimEnded = false) {
    await this.tail;
    const remote = await this.profiles.bucket(this.label).checkpoint(this.ticket);
    if (!remote) throw new Error("Missing coordination record.");
    // Only skip a version already installed locally. A failed check-in
    // can leave the in-memory bucket version ahead of the last saved run.
    if (
      previous?.continuity?.role === "ended" &&
      !claimEnded &&
      !this.lost &&
      previous.continuity.revision === this.readVersion &&
      remote.version === this.version
    )
      return previous;
    const { wrapped, encrypted } = envelope.parse(JSON.parse(remote.data.toString("utf8")));
    if (ticketFor(this.label, wrapped) !== this.ticket)
      throw new Error("Recovery ticket mismatch.");
    this.wrapped = wrapped;
    if (!this.key) {
      if (previous?.localRecovery) {
        this.key = this.profiles.profile.unwrapRunKey(
          [previous.localRecovery],
          this.recoveryContext,
        );
        this.slot = 0;
      } else {
        const { vault, slot } = this.profiles.profile.unwrapRunSlot(wrapped, context(this.label));
        this.key = vault;
        this.slot = slot + 1;
      }
    }
    const { run, removed }: { run: Run; removed: boolean } = checkpoint.parse(
      this.vault.readRecovery(stateKey(this.ticket), encrypted),
    );
    const meta = run.continuity;
    if (
      !meta ||
      meta.ticket !== this.ticket ||
      meta.bucket !== this.label ||
      (run.cloud && run.cloud.label !== this.label) ||
      (previous && run.runId !== previous.runId) ||
      meta.revision < Math.max(this.readVersion, previous?.continuity?.revision ?? 0) ||
      run.members.some((m) => !m.hostKey) ||
      new Set(run.members.map((m) => m.hostKey)).size !== run.members.length
    )
      throw new Error("Invalid coordinator checkpoint.");
    if (removed) return;
    if (this.slot === 0)
      run.localRecovery =
        previous?.localRecovery ??
        this.vault.wrapFor(this.profiles.profile.identity.box, this.recoveryContext);
    this.readVersion = meta.revision;
    if (remote.version !== this.version || this.lost || Number.isFinite(this.renewed)) {
      this.version = remote.version;
      this.observed = this.profiles.now();
    }
    this.renewed = -Infinity;
    this.lost = false;
    delete run.transfer;
    const ended = run.state === "stopped" || run.state === "finished";
    meta.role = ended ? "ended" : "standby";
    await this.profiles.routes(run);
    // Give connected contenders a head start. A fresh enrollment or
    // read-only kit check must never claim, even after a slow identity probe.
    const wait = run.members.every((m) => m.deviceId.startsWith("unmapped:")) ? 90000 : 60000;
    if (
      previous &&
      ((!ended && this.profiles.now() - this.observed >= wait) || (ended && claimEnded))
    ) {
      meta.term++;
      meta.role = "leader";
      await this.write(run, true);
    }
    return run;
  }
  commit(run: Run, removed = false) {
    const writing = this.tail.then(() => this.write(run, false, removed));
    this.tail = writing.catch(() => {
      this.fence();
    });
    return writing;
  }
  private async write(run: Run, claim = false, removed = false) {
    if (this.removed || (!claim && !this.valid)) throw new Error("Coordinator lease expired.");
    const start = this.profiles.now(),
      wall = Date.now();
    const meta = run.continuity!;
    const revision = meta.revision + 1;
    const copy = {
      ...run,
      continuity: { ...meta, revision },
      members: run.members.map((m, i) => ({ ...m, deviceId: "unmapped:" + i })),
    };
    delete copy.localRecovery;
    const encrypted = this.vault.sealRecovery(stateKey(this.ticket), { run: copy, removed });
    const body = Buffer.from(JSON.stringify({ wrapped: this.wrapped, encrypted }));
    const version = await this.profiles
      .bucket(this.label)
      .replaceCheckpoint(this.ticket, body, this.version);
    if (this.lost) throw new Error("Leadership changed.");
    this.removed = removed;
    this.version = version;
    this.readVersion = meta.revision = revision;
    this.renewed = start;
    this.wall = wall;
    if (!this.valid) throw new Error("Coordinator renewal timed out.");
  }
}
