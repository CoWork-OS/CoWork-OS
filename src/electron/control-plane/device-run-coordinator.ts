import { DeviceRunCloud, revisionKey, type CloudRevision } from "./device-run-cloud";
import { RecoveryKit } from "./device-run-recovery-kit";
import { RoomStore } from "./room-store";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  DEVICE_RUN as rpc,
  DEVICE_RUN_COORDINATOR as local,
  deviceRunSnapshot,
  chunkReceipt,
  fileChunk,
  RUN_CHUNK_BYTES,
  runLimits,
  chunkHashes,
  RUN_TREE_LIMIT,
  type FileRevision,
  type FileChunk,
  type FolderRevision,
  enrollment,
  exchange,
  handoff,
  runProgress,
  watchRun,
} from "../../shared/device-run";
import { isTerminalTaskStatus } from "../../shared/task-status";
import { getUserDataDir } from "../utils/user-data-dir";
import { checkFolder } from "./device-run-folders";
import { decodePart } from "./device-run-chunks";
import { checkBatch, contentHash } from "./device-run-files";
import { record, type Run } from "./device-run-record";
import {
  RunLeadership,
  CoordinatorProfiles,
  type CoordinatorNetwork,
} from "./device-run-leadership";
type Peers = (z.infer<typeof exchange> | undefined)[];
type Request = (i: number, method: string, params: object) => Promise<unknown>;
type Revision = FileRevision | FolderRevision;
function recipients(run: Run, source: number) {
  return run.members.map((_, j) => j).filter((j) => j !== source);
}
type Transport = (deviceId: string, method: string, params: unknown) => Promise<unknown>;
const acknowledged = z.object({ received: z.literal(true) });

export class DeviceOfflineError extends Error {}

// The main process owns one background loop per opted-in run. Persist references,
// plus encrypted recovery instructions only for opted-in failover.
export class DeviceRunCoordinator {
  private readonly file = path.join(getUserDataDir(), "device-run-coordination.json");
  private runs: Run[] = [];
  private working = new Set<string>();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private unavailable = false;
  private polling = new Set<string>();
  private leaders = new Map<string, RunLeadership>();
  private refreshing = new Set<string>();
  private changing = new Set<string>();
  private endedCheck = new WeakMap<Run, number>();
  private profiles?: CoordinatorProfiles;
  constructor(
    private send: Transport,
    private vault: Pick<RoomStore, "sealRecovery" | "readRecovery"> = new RoomStore(),
    private cloud = new DeviceRunCloud(),
    network?: CoordinatorNetwork,
    private kit = new RecoveryKit(),
  ) {
    if (network) this.profiles = new CoordinatorProfiles(network);
    try {
      if (fs.existsSync(this.file))
        this.runs = z.array(record).parse(JSON.parse(fs.readFileSync(this.file, "utf8")));
      // Only a live receiver can report a durable byte offset.
      for (const run of this.runs) {
        delete run.transfer;
        if (run.continuity) run.continuity.role = "unavailable";
      }
    } catch {
      this.unavailable = true;
    }
  }

  start() {
    this.timer = setInterval(() => {
      for (const run of this.runs) {
        if (run.continuity) {
          void this.heartbeat(run.runId).catch(() => {});
          if (!this.owns(run)) continue;
        }
        if (run.failover && (run.state === "active" || run.state === "paused"))
          void this.pulse(run.runId).catch(() => {
            run.notice = "Recovery status unavailable. Check storage and connected devices.";
          });
        if (run.state === "active") void this.tick(run.runId);
      }
    }, 5000);
    this.timer.unref();
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    for (const leader of this.leaders.values()) leader.fence();
  }

  private save() {
    const temp = this.file + "." + randomUUID();
    fs.writeFileSync(temp, JSON.stringify(this.runs), { mode: 0o600, flag: "wx", flush: true });
    try {
      fs.renameSync(temp, this.file);
    } catch (error) {
      fs.unlinkSync(temp);
      throw error;
    }
  }

  private owns(run: Run) {
    return (
      !this.closed &&
      (!run.continuity ||
        (this.runs.includes(run) &&
          run.continuity.role === "leader" &&
          !!this.leaders.get(run.runId)?.valid))
    );
  }
  private async dispatch(
    run: Run,
    i: number,
    method: string,
    params: unknown,
    allowed: () => boolean,
  ) {
    const { deviceId, hostKey } = run.members[i];
    if (run.continuity) {
      if (deviceId.startsWith("unmapped:")) throw new DeviceOfflineError("Host unavailable.");
      if (!hostKey || (await this.profiles?.hostKey(deviceId)) !== hostKey)
        throw new Error("Worker identity changed.");
      if (!allowed() || !this.owns(run) || run.members[i].deviceId !== deviceId)
        throw new Error("Coordinator changed.");
    }
    return this.send(deviceId, method, params);
  }
  private secrets(run: Run) {
    return run.continuity ? this.leaders.get(run.runId)!.vault : this.vault;
  }
  private async checkpoint(run: Run, remove = false) {
    if (run.continuity) {
      if (!this.owns(run)) throw new Error("Coordinator unavailable.");
      await this.leaders.get(run.runId)!.commit(run, remove);
      if (!this.owns(run)) throw new Error("Coordinator changed.");
    }
    this.save();
  }
  private install(run: Run, leader: RunLeadership) {
    if (this.closed) throw new Error("Coordinator stopped.");
    const original = [...this.runs];
    const index = this.runs.findIndex((item) => item.runId === run.runId);
    if (index >= 0) this.runs[index] = run;
    else this.runs.unshift(run);
    const previous = this.leaders.get(run.runId);
    this.leaders.set(run.runId, leader);
    try {
      this.save();
    } catch (error) {
      this.runs = original;
      if (previous) this.leaders.set(run.runId, previous);
      else this.leaders.delete(run.runId);
      leader.fence();
      throw error;
    }
  }
  private async protect(run: Run, standby: string | string[], bucket: string) {
    if (!this.profiles) throw new Error("Recovery unavailable.");
    const leader = await RunLeadership.create(this.profiles, run, standby, bucket);
    if (this.runs.some((r) => r.runId === run.runId)) throw new Error("Duplicate run.");
    this.install(run, leader);
    return { ready: true };
  }
  private async enroll(raw: unknown) {
    const { ticket, bucket } = enrollment.parse(raw);
    if (!this.profiles || this.runs.some((run) => run.continuity?.ticket === ticket))
      throw new Error("Recovery unavailable.");
    const leader = new RunLeadership(this.profiles, bucket, ticket);
    const run = await leader.follow();
    if (!run || this.runs.some((r) => r.runId === run.runId))
      throw new Error("Run removed or already registered.");
    await leader.announce(run);
    if (this.runs.some((r) => r.runId === run.runId)) throw new Error("Already registered.");
    this.install(run, leader);
    return { runId: run.runId };
  }
  private kitBusy = false;
  private async manageKit(action: "export" | "import" | "verify", raw: unknown) {
    if (!this.profiles || this.kitBusy) throw new Error("Coordinator recovery unavailable.");
    this.kitBusy = true;
    try {
      const dialogs = this.kit.dialogs;
      let expected: Run | undefined;
      let bucket: string;
      if (action === "import") {
        bucket = enrollment.pick({ bucket: true }).strict().parse(raw).bucket;
      } else {
        const { runId } = z.object({ runId: z.string().uuid() }).strict().parse(raw);
        expected = this.runs.find((r) => r.runId === runId);
        if (!expected?.continuity) throw new Error();
        bucket = expected.continuity.bucket;
        if (action === "export" && !(await dialogs.confirm(action, bucket, runId)))
          return { cancelled: true };
      }
      this.profiles.bucket(bucket);
      const files = await dialogs.pick(action);
      if (!files) return { cancelled: true };
      if (this.closed) throw new Error();
      if (action === "export" && expected?.continuity) {
        const active = this.runs.find((r) => r.runId === expected?.runId);
        const leader = this.leaders.get(expected.runId);
        if (
          !leader ||
          !active?.continuity ||
          active.continuity.ticket !== expected.continuity.ticket ||
          active.continuity.role === "unavailable"
        )
          throw new Error();
        await this.kit.save(
          files,
          {
            runId: active.runId,
            ticket: leader.ticket,
            bucket,
            revision: active.continuity.revision,
          },
          leader.vault,
        );
      }
      const { meta, vault } = await this.kit.load(files);
      if (
        meta.bucket !== bucket ||
        (expected && (expected.runId !== meta.runId || expected.continuity?.ticket !== meta.ticket))
      )
        throw new Error();
      const existing = this.runs.find((r) => r.runId === meta.runId);
      if (action === "import") {
        if (
          existing &&
          (existing.continuity?.ticket !== meta.ticket ||
            existing.continuity.role !== "unavailable")
        )
          throw new Error();
        if (!(await dialogs.confirm(action, bucket, meta.runId))) return { cancelled: true };
      }
      if (this.closed) throw new Error();
      const leader = new RunLeadership(this.profiles, bucket, meta.ticket);
      const run = await leader.recover(
        vault,
        meta.runId,
        Math.max(meta.revision, existing?.continuity?.revision ?? 0),
      );
      if (action !== "import") return { verified: true };
      // Recovery only registers a follower. Even a newly unlocked desktop
      // must observe the full quiet period and win the provider's write.
      await leader.announce(run);
      if (
        this.runs.find((r) => r.runId === meta.runId) !== existing ||
        this.refreshing.has(meta.runId) ||
        this.changing.has(meta.runId) ||
        this.polling.has(meta.runId) ||
        this.working.has(meta.runId) ||
        (existing && existing.continuity?.role !== "unavailable")
      )
        throw new Error();
      this.install(run, leader);
      return { runId: run.runId };
    } catch {
      // Never forward filesystem, key parsing or native picker details to IPC.
      throw new Error("Coordinator kit unavailable. Check the files, run and original bucket.");
    } finally {
      this.kitBusy = false;
    }
  }
  async heartbeat(runId: string) {
    const run = this.runs.find((r) => r.runId === runId);
    if (
      !run?.continuity ||
      this.closed ||
      !this.profiles ||
      this.refreshing.has(runId) ||
      this.changing.has(runId)
    )
      return;
    const meta = run.continuity;
    // A different coordinator can explicitly restore or remove a finished
    // run. Check for that transition without renewing a lease or polling workers.
    if (meta.role === "ended") {
      const now = this.profiles.now();
      if (now < (this.endedCheck.get(run) ?? 0)) return;
      this.endedCheck.set(run, now + 60000);
    }
    this.refreshing.add(runId);
    try {
      if (this.owns(run)) {
        const leader = this.leaders.get(runId)!;
        if (run.state === "paused" && Date.now() >= run.expires) {
          run.state = "stopped";
          run.notice = "The background coordination limit expired.";
          await this.checkpoint(run);
          if (run.failover) this.detach(run);
          meta.role = "ended";
          return;
        }
        if (leader.due) await this.checkpoint(run);
        if (this.owns(run)) {
          // A slow presence check must never stall renewal or worker recovery.
          void leader.checkStandby().catch(() => {});
          await this.profiles.routes(run);
        }
        return;
      }
      if (this.polling.has(runId) || this.working.has(runId)) return;
      const leader =
        this.leaders.get(runId) ?? new RunLeadership(this.profiles, meta.bucket, meta.ticket);
      const next = await leader.follow(run);
      if (!next) {
        this.dropRegistration(run);
        return;
      }
      if (next === run) return;
      if (next.continuity?.role === "ended") this.endedCheck.set(next, this.profiles.now() + 60000);
      await leader.announce(next);
      this.install(next, leader);
    } catch {
      if (meta.role !== "ended") meta.role = "unavailable";
      this.leaders.get(runId)?.fence();
    } finally {
      this.refreshing.delete(runId);
    }
  }
  private dropRegistration(run: Run) {
    const original = this.runs;
    this.runs = original.filter((r) => r !== run);
    try {
      this.save();
    } catch (error) {
      this.runs = original;
      throw error;
    }
    this.leaders.get(run.runId)?.fence();
    this.leaders.delete(run.runId);
  }
  private async control(run: Run, method: string, raw: unknown) {
    const id = run.runId;
    if (this.changing.has(id) || (this.refreshing.has(id) && !this.owns(run)))
      throw new Error("Coordinator busy.");
    this.changing.add(id);
    try {
      if (!this.owns(run)) {
        if (
          !this.profiles ||
          !run.continuity ||
          !["finished", "stopped"].includes(run.state) ||
          (method !== local.restore && method !== local.forget)
        )
          throw new Error("Use the active coordinator.");
        const leader = new RunLeadership(
          this.profiles,
          run.continuity.bucket,
          run.continuity.ticket,
        );
        const ended = await leader.follow(run, true);
        if (!ended) {
          this.dropRegistration(run);
          if (method === local.forget) return { removed: true };
          throw new Error("Run removed.");
        }
        if (!leader.valid) throw new Error("Coordinator changed.");
        this.install(ended, leader);
        run = ended;
      }
      const remove = method === local.forget;
      const response = this.localCommand(remove ? local.stop : method, raw);
      await this.checkpoint(run, remove);
      if (method === local.stop || remove) {
        if (run.failover) this.detach(run);
        run.continuity!.role = "ended";
      }
      if (remove) {
        this.dropRegistration(run);
        return { removed: true };
      }
      return method === local.stop ? runProgress.parse(run) : response;
    } finally {
      this.changing.delete(id);
    }
  }
  command(method: string, raw: unknown) {
    if (this.closed || this.unavailable) throw new Error("Run coordination unavailable.");
    if (method === local.exportKit) return this.manageKit("export", raw);
    if (method === local.importKit) return this.manageKit("import", raw);
    if (method === local.verifyKit) return this.manageKit("verify", raw);
    if (method === local.enroll) return this.enroll(raw);
    if (method === local.recoveryKey || method === local.catalog) {
      z.object({}).strict().parse(raw);
      if (method === local.recoveryKey) return { box: this.profiles?.profile.identity.box };
      return this.runs
        .filter((r) => r.continuity)
        .map((r) => ({
          runId: r.runId,
          startedAt: r.continuity!.startedAt,
          watching: ["unavailable", "standby"].includes(r.continuity!.role),
          options: {
            sync: r.sync,
            migrate: r.migrate,
            chunked: r.chunked,
            folders: r.folders,
            incremental: r.incremental,
            failover: r.failover,
          },
          members: r.members.map(({ deviceId, workspaceId }) => ({ deviceId, workspaceId })),
        }));
    }
    if (method !== local.bucket && method !== local.watch) {
      const { runId } = z.object({ runId: z.string().uuid() }).strict().parse(raw);
      const run = this.runs.find((r) => r.runId === runId);
      if (method === local.withdraw) {
        if (
          !run?.continuity ||
          this.owns(run) ||
          this.refreshing.has(runId) ||
          this.working.has(runId) ||
          this.polling.has(runId) ||
          this.changing.has(runId) ||
          !["unavailable", "standby"].includes(run.continuity.role)
        )
          throw new Error("Cannot disconnect this coordinator.");
        this.dropRegistration(run);
        return { removed: true };
      }
      if (run?.continuity) {
        if (method === local.inspect) {
          const status = runProgress.parse(run);
          if (status.continuity?.role === "leader" && !this.owns(run))
            status.continuity.role = "unavailable";
          if (status.continuity?.role === "leader") {
            const standbys = this.leaders.get(runId)!.standbys(status.continuity.term);
            status.continuity.standbys = standbys;
            const connected = standbys.flatMap((s) => (s.workers === undefined ? [] : [s.workers]));
            status.continuity.standbyWorkers = connected.length
              ? Math.max(...connected)
              : undefined;
          }
          return status;
        }
        return this.control(run, method, raw);
      }
    }
    return this.localCommand(method, raw);
  }
  private localCommand(method: string, raw: unknown) {
    if (method === local.bucket) {
      z.object({}).strict().parse(raw);
      return { label: this.cloud.label() ?? null };
    }
    const { runId } = z.object({ runId: z.string().uuid() }).parse(raw);
    const existing = this.runs.find((r) => r.runId === runId);
    if (method === local.watch) {
      const {
        members,
        migrate,
        sync,
        chunked,
        folders,
        incremental,
        failover,
        hours,
        bucket,
        standby,
        coordinationBucket,
      } = watchRun.parse(raw);
      if (
        existing ||
        !!standby !== !!coordinationBucket ||
        (standby && bucket && bucket !== coordinationBucket) ||
        (!sync && !migrate) ||
        (failover && !migrate) ||
        (bucket && (!incremental || bucket !== this.cloud.label())) ||
        (incremental && !(sync && chunked && folders)) ||
        new Set(members.map((m) => m.deviceId)).size !== members.length
      )
        throw new Error("Invalid device run.");
      const run: Run = {
        runId,
        migrate,
        failover,
        sync,
        chunked,
        folders,
        incremental,
        ...(bucket
          ? {
              cloud: {
                label: bucket,
                uploaded: 0,
                downloaded: 0,
                reused: 0,
                saved: 0,
                pending: 0,
                restoring: false,
              },
            }
          : {}),
        ...(incremental ? { sentBytes: 0, reusedBytes: 0 } : {}),
        hours,
        expires: Date.now() + hours * 3600000,
        state: "active",
        delivered: 0,
        notice: "",
        moves: [],
        members: members.map(({ prompt, ...ref }) => ({
          ...ref,
          promptHash: contentHash(prompt),
          known: [],
        })),
      };
      if (standby && coordinationBucket) return this.protect(run, standby, coordinationBucket);
      this.runs.push(run);
      try {
        this.save();
      } catch (error) {
        this.runs.pop();
        throw error;
      }
      return { ready: true };
    }
    if (!existing && method === local.forget) return { removed: true };
    if (!existing) throw new Error("Unknown device run.");
    if (existing.state === "paused" && Date.now() >= existing.expires && method !== local.forget) {
      existing.state = "stopped";
      existing.notice = `Background coordination ended after ${existing.hours ?? 24} hours.`;
      this.save();
      if (existing.failover && !existing.continuity) this.detach(existing);
      return runProgress.parse(existing);
    }
    if (method === local.restore) {
      z.object({ runId: z.string().uuid() }).strict().parse(raw);
      if (
        !existing.cloud?.saved ||
        existing.cloud.label !== this.cloud.label() ||
        this.working.has(runId) ||
        !["finished", "stopped"].includes(existing.state)
      )
        throw new Error("Cannot restore this run.");
      const previous = structuredClone(existing);
      existing.state = "active";
      existing.cloud.restoring = true;
      existing.cloud.pending = existing.cloud.saved;
      existing.expires = Date.now() + 24 * 3600000;
      existing.hours = 24;
      existing.notice = "";
      for (const [i, member] of existing.members.entries()) {
        for (const ref of member.archives ?? [])
          ref.waiting = ref.saved ? recipients(existing, i) : [];
      }
      try {
        this.save();
      } catch (error) {
        Object.assign(existing, previous);
        throw error;
      }
    }
    if (method === local.pause || method === local.resume) {
      const pause = method === local.pause;
      if (existing.state !== (pause ? "active" : "paused") || Date.now() >= existing.expires)
        throw new Error("Run is no longer available.");
      const previous = { ...existing };
      existing.state = pause ? "paused" : "active";
      delete existing.transfer;
      try {
        this.save();
      } catch (error) {
        Object.assign(existing, previous);
        throw error;
      }
    }
    if (method === local.stop || method === local.forget) {
      const previous = { ...existing };
      existing.state = "stopped";
      delete existing.transfer;
      existing.notice = existing.moves.some((m) => !m.confirmed)
        ? "A migration was pending. Check both devices before restarting the task."
        : "";
      if (method === local.forget) this.runs = this.runs.filter((r) => r !== existing);
      try {
        this.save();
      } catch (error) {
        Object.assign(existing, previous);
        if (method === local.forget) this.runs.push(existing);
        throw error;
      }
      if (existing.failover && !existing.continuity) this.detach(existing);
    }
    return runProgress.parse(existing);
  }

  private detach(run: Run) {
    if (run.cloud?.restoring) return;
    run.members.forEach((m, i) => {
      if (
        m.deviceId.startsWith("unmapped:") ||
        !m.taskId ||
        run.moves.some((x) => x.from === i + 1)
      )
        return;
      void this.send(m.deviceId, rpc.pulse, {
        runId: run.runId,
        workspaceId: m.workspaceId,
        slot: i + 1,
        decision: { taskId: m.taskId, action: "retain" },
      }).catch(() => {});
    });
  }

  // This loop is independent of file I/O. A slow disk or rejected file
  // manifest is never evidence that a worker is offline.
  async pulse(runId: string) {
    const run = this.runs.find((r) => r.runId === runId);
    if (
      !run?.failover ||
      !this.owns(run) ||
      run.cloud?.restoring ||
      this.polling.has(runId) ||
      this.closed
    )
      return;
    const valid = () =>
      this.owns(run) &&
      !run.cloud?.restoring &&
      (run.state === "active" || run.state === "paused") &&
      Date.now() < run.expires;
    if (!valid()) return;
    this.polling.add(runId);
    const before = JSON.stringify(run);
    const call = (i: number, decision?: "retain" | "retire") => {
      const member = run.members[i];
      if (!valid()) throw new Error("Coordinator changed.");
      return this.dispatch(
        run,
        i,
        rpc.pulse,
        {
          runId,
          workspaceId: member.workspaceId,
          slot: i + 1,
          ...(decision ? { decision: { taskId: member.taskId, action: decision } } : {}),
        },
        valid,
      );
    };
    const labels = run.members.map(() => "Connecting");
    try {
      const online = await Promise.all(
        run.members.map(async (m, i) => {
          const slot = i + 1;
          const move = run.moves.find((x) => x.from === slot);
          if (move?.offline) {
            labels[i] = "Moved after disconnect";
            if (!m.retired && move.confirmed)
              m.retired = z
                .object({ retired: z.literal(true) })
                .safeParse(await call(i, "retire").catch(() => undefined)).success;
            return;
          }
          let raw;
          try {
            raw = await call(i);
          } catch (error) {
            if (!valid()) return;
            if (!(error instanceof DeviceOfflineError)) {
              labels[i] = "Cannot verify assignment";
              delete m.missingSince;
              delete m.sealed;
              return;
            }
            labels[i] = m.sealed
              ? "Offline · waiting for recovery"
              : "Offline · no safe checkpoint";
            if (m.sealed && valid()) m.missingSince ??= Date.now();
            return;
          }
          if (!valid()) return;
          delete m.missingSince;
          const peer = z
            .object({
              taskId: z.string().uuid(),
              status: deviceRunSnapshot.shape.status,
              pin: z.boolean(),
              retained: z.boolean().optional(),
              transfer: handoff.optional(),
            })
            .safeParse(raw);
          if (!peer.success || (m.taskId && peer.data.taskId !== m.taskId)) {
            labels[i] = "Waiting for a matching assignment";
            delete m.sealed;
            return;
          }
          const { taskId, status, pin, transfer } = peer.data;
          m.taskId = taskId;
          if (move || run.moves.some((x) => x.from === slot)) {
            labels[i] = "Migration in progress";
            return;
          }
          const context = runId + ":" + taskId;
          if (
            m.protected ||
            pin ||
            !transfer ||
            transfer.source !== slot ||
            transfer.sourceTaskId !== taskId ||
            transfer.executionMode !== m.executionMode ||
            contentHash(transfer.prompt) !== m.promptHash
          ) {
            // Reserve this host durably BEFORE sending permission. Never turn
            // failover back on for an assignment after a possibly lost grant.
            if (!m.protected) {
              m.protected = true;
              delete m.sealed;
            }
            labels[i] = isTerminalTaskStatus(status) ? "Finished" : "Reserved on original device";
            if (!isTerminalTaskStatus(status) && !peer.data.retained) {
              await this.checkpoint(run);
              await call(i, "retain").catch(() => {});
            }
          } else {
            if (
              !m.sealed ||
              JSON.stringify(this.secrets(run).readRecovery(context, m.sealed)) !==
                JSON.stringify(transfer)
            )
              m.sealed = this.secrets(run).sealRecovery(context, transfer);
            labels[i] = "Ready for offline failover";
          }
          return { taskId, status, i };
        }),
      );
      if (!valid()) return;
      run.recovery = labels;
      for (const [i, m] of run.members.entries()) {
        if (!valid() || run.state !== "active") break;
        let move = run.moves.find((x) => x.from === i + 1);
        if (
          !m.taskId ||
          m.protected ||
          !m.sealed ||
          (!move && (!m.missingSince || Date.now() - m.missingSince < 60000))
        )
          continue;
        if (move && !move.offline) continue;
        const dest = online
          .filter(
            (x) =>
              x &&
              x.i !== i &&
              (!move || x.i === move.to - 1) &&
              !["failed", "cancelled", "interrupted"].includes(x.status),
          )
          .sort((a, b) => Number(b?.status === "completed") - Number(a?.status === "completed"))[0];
        if (!dest) {
          labels[i] = "Waiting for a recovery device";
          continue;
        }
        const target = run.members[dest.i];
        const transfer = handoff.parse(
          this.secrets(run).readRecovery(runId + ":" + m.taskId, m.sealed),
        );
        if (!move) {
          move = { from: i + 1, to: dest.i + 1, offline: true, runId: m.taskId, confirmed: false };
          run.moves.push(move);
        }
        if (move.confirmed) continue;
        await this.checkpoint(run);
        if (!valid() || run.state !== "active") return;
        try {
          const reply = await this.dispatch(
            run,
            dest.i,
            rpc.accept,
            {
              runId,
              workspaceId: target.workspaceId,
              taskId: dest.taskId,
              transfer,
            },
            () => valid() && run.state === "active",
          );
          z.object({ taskId: z.string().uuid() }).parse(reply);
          move.confirmed = true;
          delete m.sealed;
          labels[i] = "Moved after disconnect";
        } catch {
          labels[i] = "Confirming the same recovery device";
        }
      }
      if (valid() && before !== JSON.stringify(run)) await this.checkpoint(run);
    } finally {
      this.polling.delete(runId);
    }
  }

  private async prepareArchive(
    run: Run,
    i: number,
    id: string,
    source: Revision | undefined,
    peers: Peers,
    request: Request,
  ) {
    const member = run.members[i];
    let ref = member.archives?.find((a) => a.key === id);
    if (!run.cloud) throw new Error("Missing destination.");
    if (!member.taskId) throw new Error("Missing source identity.");
    const check = () => {
      if (
        !this.owns(run) ||
        run.state !== "active" ||
        Date.now() >= run.expires ||
        this.cloud.label() !== run.cloud?.label
      )
        throw new Error("Cloud sync paused or destination changed.");
    };
    check();
    const store = this.cloud.connect(
      run.cloud,
      run.runId,
      member.taskId,
      check,
      (method, params) => request(i, method, { taskId: member.taskId, ...params }),
      run.continuity ? this.leaders.get(run.runId)!.vault : undefined,
    );
    const list = (member.archives ??= []);
    const nameHash = ref?.nameHash ?? contentHash(source!.name);
    const prior =
      !ref?.saved && list.findLast((a) => a.saved && a.nameHash === nameHash && a.key !== id);
    if (ref?.saved && !ref.waiting.some((j) => peers[j])) throw new Error("No recipients.");
    const archive = await store.openRevision(
      id,
      source,
      prior ? prior.key : undefined,
      !!peers[i] && !run.moves.some((x) => x.offline && x.from === i + 1),
    );
    check();
    if (!ref) {
      ref = {
        key: id,
        nameHash,
        through: 0,
        saved: false,
        waiting: recipients(run, i),
      };
      list.push(ref);
      run.cloud.pending++;
      await this.checkpoint(run);
    }
    if (!ref.saved) {
      await archive.upload(
        ref,
        () => this.save(),
        (p) => {
          run.transfer = p;
        },
      );
      check();
      ref.saved = true;
      run.cloud.saved++;
      await this.checkpoint(run);
    }
    return { archive, ref };
  }

  private async deliverRevision(
    run: Run,
    i: number,
    file: Revision,
    peers: Peers,
    request: Request,
    notices: Set<string>,
    archive?: CloudRevision,
    ref?: NonNullable<Run["members"][number]["archives"]>[number],
  ) {
    const waiting = ref?.waiting ?? recipients(run, i);
    const member = run.members[i];
    const key = contentHash(file.name);
    const bases = member.bases?.find((b) => b.key === key)?.hashes ?? peers.map(() => null);
    const relay = (entry: FileRevision, progress: (bytes: number) => void, index = 0) =>
      relayRevision(
        i,
        entry,
        peers,
        request,
        progress,
        bases,
        run,
        notices,
        waiting,
        archive?.reader(index),
      );
    const rememberDelivery = (delivered: boolean[]) => {
      if (!run.incremental) return;
      for (const j of waiting) if (delivered[j]) bases[j] = file.hash;
      if (ref) ref.waiting = waiting.filter((j) => !delivered[j]);
      member.bases = [
        ...(member.bases ?? []).filter((b) => b.key !== key),
        { key, hashes: bases },
      ].slice(-256);
    };
    if ("entries" in file) {
      const ready = peers.map(Boolean);
      for (const [index, { parent, ...entry }] of file.entries.entries()) {
        if (run.state !== "active" || this.closed) throw new Error("Paused");
        const sent = await relay(
          { ...entry, tree: { parent, hash: file.hash } },
          (bytes) => {
            run.transfer = {
              bytes,
              total: entry.size,
              index: index + 1,
              count: file.entries.length,
            };
          },
          index,
        );
        sent.forEach((ok, j) => {
          if (!ok) ready[j] = false;
        });
      }
      const delivered = await Promise.all(
        peers.map(async (target, j) => {
          if (!waiting.includes(j)) return true;
          if (!target || !ready[j]) return false;
          try {
            acknowledged.parse(
              await request(j, rpc.publishFolder, {
                taskId: target.taskId,
                source: i + 1,
                manifest: file,
              }),
            );
            return true;
          } catch {
            return false;
          }
        }),
      );
      rememberDelivery(delivered);
      if (!delivered.every(Boolean)) throw new Error("Folder delivery incomplete.");
    } else {
      const sent = await relay(file, (bytes) => {
        run.transfer = { bytes, total: file.size };
      });
      rememberDelivery(sent);
      if (!sent.every(Boolean)) throw new Error("File delivery incomplete.");
    }
  }

  async tick(runId: string) {
    const run = this.runs.find((r) => r.runId === runId);
    if (!run || !this.owns(run) || run.state !== "active" || this.working.has(runId) || this.closed)
      return;
    this.working.add(runId);
    const before = JSON.stringify(run);
    const active = () => this.owns(run) && run.state === "active";
    const request = (index: number, method: string, params: object, id = runId) => {
      if (!active() || Date.now() >= run.expires) throw new Error("Stopped");
      if (
        run.cloud &&
        (method === rpc.receiveChunk || method === rpc.publishFolder) &&
        this.cloud.label() !== run.cloud.label
      )
        throw new Error("Bucket changed.");
      const { workspaceId } = run.members[index];
      return this.dispatch(
        run,
        index,
        method,
        { runId: id, workspaceId, ...params },
        () => active() && Date.now() < run.expires,
      );
    };
    try {
      if (Date.now() >= run.expires) {
        run.state = "stopped";
        if (run.continuity) await this.checkpoint(run);
        if (run.failover) this.detach(run);
        run.notice = `Background coordination ended after ${run.hours ?? 24} hours.`;
        return;
      }
      const restoring = run.cloud?.restoring;
      const peers = await Promise.all(
        run.members.map(async (member, i) => {
          try {
            if (restoring) {
              // Restore only to original assignments. Do not scan fresh outboxes,
              // migrate tasks, or require the original sender to be connected.
              const current = deviceRunSnapshot.parse(await request(i, rpc.get, {}));
              if (
                !member.taskId ||
                current.taskId !== member.taskId ||
                current.runId !== runId ||
                current.workspaceId !== member.workspaceId
              )
                return;
              return exchange.parse({
                taskId: member.taskId,
                status: current.status,
                files: [],
                eligible: false,
                skipped: false,
              });
            }
            const peer = exchange.parse(
              await request(i, rpc.exchange, {
                slot: i + 1,
                known: member.archives
                  ? member.archives.filter((a) => a.saved && !a.waiting.length).map((a) => a.key)
                  : member.known,
              }),
            );
            if (member.taskId && peer.taskId !== member.taskId) return;
            member.taskId = peer.taskId;
            checkBatch(peer.files);
            if (run.sync && run.chunked && (!peer.revisions || peer.files.length)) return;
            if (!run.chunked && peer.revisions?.length) return;
            if (!!peer.folders !== !!run.folders || (run.folders && !run.chunked)) return;
            const limits = runLimits(!!run.folders, !!run.incremental);
            const files = peer.revisions ?? [],
              trees = peer.folders ?? [];
            if (
              files.length + trees.length > 16 ||
              files.some((f) => f.tree || f.size > limits.file)
            )
              return;
            let bytes = files.reduce((sum, f) => sum + f.size, 0),
              entries = files.length;
            for (const tree of trees) {
              checkFolder(tree);
              if (tree.entries.some((e) => e.size > limits.file)) return;
              entries += tree.directories.length + tree.entries.length;
              bytes += tree.entries.reduce((sum, f) => sum + f.size, 0);
            }
            if (entries > RUN_TREE_LIMIT || bytes > limits.total) return;
            return peer;
          } catch {
            return undefined;
          }
        }),
      );
      if (!active()) return;
      const notices = new Set<string>();
      let finished = restoring || peers.every((p) => p && isTerminalTaskStatus(p.status));
      if (!restoring && peers.includes(undefined))
        notices.add("Waiting for a device to reconnect or confirm its task.");
      // A receiver can lose its inbox while disconnected. Revalidate only
      // that receiver on its return. Never redeliver to the sender.
      if (run.cloud && !restoring) {
        for (const [j, target] of peers.entries()) {
          if (target || !run.members[j].taskId) continue;
          for (const [i, member] of run.members.entries()) {
            if (i === j) continue;
            for (const ref of member.archives ?? []) {
              if (!ref.saved || ref.waiting.includes(j)) continue;
              if (!ref.waiting.length) run.cloud.pending++;
              ref.waiting.push(j);
            }
          }
        }
      }
      const ready = peers
        .map((peer, i) => ({ peer, i }))
        .filter(
          ({ peer }) =>
            peer &&
            !peer.eligible &&
            !["failed", "cancelled", "interrupted", "queued"].includes(peer.status),
        );
      const ordered = ready.sort(
        (a, b) => Number(b.peer?.status === "completed") - Number(a.peer?.status === "completed"),
      );
      for (const [i, peer] of peers.entries()) {
        if (!active()) return;
        const member = run.members[i];
        let synced = true;
        const live = peer && !restoring && !run.moves.some((x) => x.offline && x.from === i + 1);
        if (run.sync && (live || run.cloud)) {
          if (live && peer.skipped)
            notices.add("Some outbox items were blocked or exceeded the sharing limits.");
          if (run.chunked) {
            const revisions = live ? [...(peer.revisions ?? []), ...(peer.folders ?? [])] : [];
            const queue = new Map<string, Revision | undefined>();
            for (const ref of member.archives ?? []) {
              if (ref.waiting.length) queue.set(ref.key, undefined);
            }
            for (const file of revisions) {
              const key = revisionKey(file);
              if (queue.has(key) || !member.known.includes(key)) queue.set(key, file);
            }
            for (const [id, source] of queue) {
              if (!active()) return;
              const ref = member.archives?.find((a) => a.key === id);
              if (ref && !ref.saved && run.cloud && live && !source && !peer.skipped) {
                // A local edit superseded an incomplete upload. Never combine
                // chunks from different snapshots or block the new revision.
                member.archives = member.archives?.filter((a) => a.key !== id);
                run.cloud.pending--;
                notices.add("An unfinished upload was removed or changed in the outbox.");
                continue;
              }
              if (!ref && (member.archives ?? member.known).length >= 256) {
                notices.add("This agent reached the 256 revision limit.");
                synced = false;
                break;
              }
              try {
                const prepared = run.cloud
                  ? await this.prepareArchive(run, i, id, source, peers, request)
                  : undefined;
                const file = prepared?.archive.revision ?? source;
                if (!file) throw new Error("Missing revision.");
                await this.deliverRevision(
                  run,
                  i,
                  file,
                  peers,
                  request,
                  notices,
                  prepared?.archive,
                  prepared?.ref,
                );
                if (!member.known.includes(id)) {
                  member.known.push(id);
                  run.delivered++;
                }
                if (run.cloud && prepared) {
                  run.cloud.pending--;
                  this.save();
                }
              } catch {
                finished = false;
                synced = false;
                notices.add(
                  run.cloud
                    ? "Cloud sync pending. Check the original bucket, device connections, disk space and edited inbox files. Retrying automatically."
                    : "File delivery pending. Retrying from the last received chunk. Check connections, disk space and edited inbox files.",
                );
              } finally {
                delete run.transfer;
              }
            }
          } else if (peer?.files.length) {
            if (member.known.length + peer.files.length > 256) {
              notices.add("This agent reached the 256 revision limit.");
              synced = false;
            } else {
              const results = await Promise.all(
                peers.map(async (target, j) => {
                  if (i === j) return true;
                  if (!target) return false;
                  try {
                    acknowledged.parse(
                      await request(j, rpc.deliver, {
                        taskId: target.taskId,
                        source: i + 1,
                        files: peer.files,
                      }),
                    );
                    return true;
                  } catch {
                    return false;
                  }
                }),
              );
              synced = results.every(Boolean);
              if (synced) {
                member.known.push(...peer.files.map((f) => contentHash(f.name + "/" + f.hash)));
                run.delivered += peer.files.length;
              } else {
                notices.add(
                  "File delivery pending. Check connections, permissions and edited inbox files.",
                );
                finished = false;
              }
            }
          }
        }
        if (!peer || restoring || !run.migrate) continue;
        let move = run.moves.find((m) => m.from === i + 1);
        if (move?.offline && (!move.confirmed || !member.retired)) {
          finished = false;
          continue;
        }
        if (!move && peer.eligible) {
          const target = ordered.find(({ i: j }) => j !== i);
          if (!target || !synced) {
            notices.add("Waiting for a destination or pending files.");
            finished = false;
            continue;
          }
          move = { from: i + 1, to: target.i + 1, runId: peer.taskId, confirmed: false };
          run.moves.push(move);
        }
        if (!move) continue;
        const j = move.to - 1;
        const destination = peers[j];
        if (!destination || !synced) {
          finished = false;
          continue;
        }
        try {
          const current = await request(j, rpc.get, {}, move.runId);
          if (z.object({ found: z.literal(false) }).safeParse(current).success) {
            if (move.confirmed || move.offline) throw new Error("Successor unavailable");
            // Persist the selected host before releasing anything. A timeout must
            // never result in the assignment being sent to a different peer.
            await this.checkpoint(run);
            const release = await request(i, rpc.release, {
              taskId: peer.taskId,
              targetTaskId: destination.taskId,
              promptHash: member.promptHash,
              executionMode: member.executionMode,
            });
            if (z.object({ held: z.literal(true) }).safeParse(release).success) {
              run.moves = run.moves.filter((m) => m !== move);
              notices.add(
                "Task stayed on its device. Check progress or prior actions before retrying.",
              );
              continue;
            }
            const transfer = z.object({ transfer: handoff }).parse(release).transfer;
            if (
              transfer.sourceTaskId !== peer.taskId ||
              transfer.source !== i + 1 ||
              transfer.executionMode !== member.executionMode ||
              contentHash(transfer.prompt) !== member.promptHash
            )
              throw new Error("Assignment changed.");
            z.object({ taskId: z.string().uuid() }).parse(
              await request(j, rpc.accept, { taskId: destination.taskId, transfer }),
            );
            finished = false;
          } else {
            const successor = deviceRunSnapshot.parse(current);
            if (
              successor.runId !== move.runId ||
              successor.workspaceId !== run.members[j].workspaceId
            )
              throw new Error("Unexpected successor.");
            if (!isTerminalTaskStatus(successor.status)) finished = false;
          }
          move.confirmed = true;
        } catch {
          finished = false;
          notices.add("Migration pending. Reconnecting to the same destination.");
        }
      }
      if (active()) {
        run.notice = [...notices].join(" ");
        if (finished) {
          run.state = "finished";
          if (run.cloud?.restoring) {
            run.cloud.restoring = false;
            run.notice = "Cloud restore complete.";
          }
        }
      }
    } catch {
      if (active()) run.notice = "Coordination unavailable. Retrying…";
    } finally {
      this.working.delete(runId);
      if (this.owns(run) && before !== JSON.stringify(run)) {
        try {
          await this.checkpoint(run);
          if (run.continuity && (run.state === "finished" || run.state === "stopped"))
            run.continuity.role = "ended";
        } catch {
          run.notice = "Could not save device run progress.";
        }
      }
    }
  }
}

// Read each chunk once, even with multiple recipients. A slow or offline
// recipient can catch up from its own offset on the next background pass.
async function relayRevision(
  index: number,
  file: FileRevision,
  peers: Peers,
  request: Request,
  progress: (bytes: number) => void,
  bases: (string | null)[],
  run: Run,
  notices: Set<string>,
  waiting: number[],
  archive?: { parts: string[]; read(file: FileRevision, offset: number): Promise<FileChunk> },
) {
  const source = peers[index]!;
  const root = file.tree?.hash ?? file.hash;
  const needsPlan = (j: number) => run.incremental && peers[j] && bases[j] && bases[j] !== root;
  const parts =
    archive?.parts ??
    (file.size && peers.some((_, j) => needsPlan(j))
      ? chunkHashes.parse(await request(index, rpc.describeFile, { taskId: source.taskId, file }))
      : undefined);
  if (parts && parts.length !== Math.ceil(file.size / RUN_CHUNK_BYTES))
    throw new Error("Invalid chunk index.");

  function receipt(raw: unknown, j: number, next?: number) {
    const { offset, complete, reused = 0, lowSpace } = chunkReceipt.parse(raw);
    if (lowSpace) {
      notices.add(`Free up space on agent ${j + 1}’s device to resume file sync.`);
      return -1;
    }
    if (
      offset > file.size ||
      complete !== (offset === file.size) ||
      (!complete && offset % RUN_CHUNK_BYTES !== 0) ||
      (reused &&
        (!parts || !needsPlan(j)) &&
        !(run.incremental && next === undefined && complete && reused === file.size)) ||
      reused > offset ||
      (reused > 0 && (offset - reused) % RUN_CHUNK_BYTES !== 0) ||
      (next !== undefined && offset !== next + reused)
    )
      return -1;
    if (reused) run.reusedBytes = (run.reusedBytes ?? 0) + reused;
    return offset;
  }
  const offsets = await Promise.all(
    peers.map(async (target, j) => {
      if (!waiting.includes(j)) return file.size;
      if (!target) return -1;
      try {
        return receipt(
          await request(j, rpc.receiveChunk, {
            taskId: target.taskId,
            source: index + 1,
            file,
            ...(parts && needsPlan(j) ? { reuse: { basis: bases[j], parts } } : {}),
          }),
          j,
        );
      } catch {
        return -1;
      }
    }),
  );
  while (true) {
    const offset = Math.min(...offsets.filter((n) => n >= 0));
    if (offset === file.size) break;
    progress(offset);
    const chunk = archive
      ? await archive.read(file, offset)
      : fileChunk.parse(
          await request(index, rpc.readChunk, { taskId: source.taskId, file, offset }),
        );
    if (chunk.offset !== offset || (parts && parts[offset / RUN_CHUNK_BYTES] !== chunk.hash))
      throw new Error("Unexpected file offset.");
    const next = offset + decodePart(file, chunk).length;
    await Promise.all(
      offsets.map(async (position, j) => {
        if (position !== offset) return;
        try {
          const result = await request(j, rpc.receiveChunk, {
            taskId: peers[j]!.taskId,
            source: index + 1,
            file,
            chunk,
          });
          offsets[j] = receipt(result, j, next);
          if (run.incremental && offsets[j] !== -1)
            run.sentBytes = (run.sentBytes ?? 0) + (next - offset);
        } catch {
          offsets[j] = -1;
        }
      }),
    );
  }
  return offsets.map((position) => position === file.size);
}
