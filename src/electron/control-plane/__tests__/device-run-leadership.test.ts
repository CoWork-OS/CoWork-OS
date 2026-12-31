import { randomUUID, createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  DEVICE_RUN as rpc,
  DEVICE_RUN_COORDINATOR as local,
  runProgress,
} from "../../../shared/device-run";
import { RoomBucket } from "../room-bucket";
import { newKeys, RoomStore } from "../room-store";
import { RecoveryKit } from "../device-run-recovery-kit";
import { DeviceRunCoordinator } from "../device-run-coordinator";
import { DeviceRunCloud } from "../device-run-cloud";

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "run-lease-"));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

async function setup(provider: "gs" | "s3" = "s3", multi = false) {
  const ref = { runId: randomUUID() };
  const ids = [randomUUID(), randomUUID()];
  const profiles = ["owner", "standby", "other"].map(
    (name) => new RoomStore(path.join(root, name), newKeys),
  );
  const workerIdentities = multi
    ? [0, 1].map((i) => new RoomStore(path.join(root, "worker-" + i), newKeys).identity)
    : profiles.slice(0, 2).map((p) => p.identity);
  const files = {
    capsule: path.join(root, "media", "kit.cwrun"),
    unlock: path.join(root, "safe", "kit.cwunlock"),
  };
  for (const file of Object.values(files)) fs.mkdirSync(path.dirname(file));
  const members = ["one", "two"].map((deviceId) => ({
    deviceId,
    workspaceId: randomUUID(),
    prompt: "Confidential assignment " + deviceId,
    executionMode: "execute",
  }));
  const objects = new Map<string, { data: Buffer; version: number }>();
  const control = {
    time: 0,
    consent: true,
    cancel: false,
    unavailable: false,
    offline: "two",
    lost: false,
    retained: false,
    deny: false,
    wrong: false,
    accepts: 0,
    receipts: [] as string[],
  };
  const transport = async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const key = path.posix.basename(decodeURIComponent(u.searchParams.get("name") ?? u.pathname));
    const prior = objects.get(key);
    if (control.unavailable) throw new Error("Offline");
    if (init.body) {
      const headers = new Headers(init.headers);
      const condition =
        provider === "gs"
          ? u.searchParams.get("ifGenerationMatch")
          : (headers.get("if-match") ?? (headers.get("if-none-match") === "*" ? "0" : null));
      const expected = prior
        ? provider === "gs"
          ? String(prior.version)
          : '"' + prior.version + '"'
        : "0";
      if (condition !== expected || control.deny) return new Response(null, { status: 412 });
      objects.set(key, {
        data: Buffer.from(init.body as Uint8Array),
        version: (prior?.version ?? 0) + 1,
      });
      if (control.lost) {
        control.lost = false;
        throw new Error("Lost acknowledgement");
      }
      return new Response(null, { status: 200 });
    }
    if (!prior) return new Response(null, { status: 404 });
    return new Response(new Uint8Array(prior.data), {
      headers: { etag: '"' + prior.version + '"', "x-goog-generation": String(prior.version) },
    });
  };
  const bucket = new RoomBucket(
    {
      provider,
      bucket: "test-bucket",
      prefix: "test/runs",
      region: provider === "gs" ? undefined : "eu-west-1",
    },
    transport,
    async (_url, _method, h) => h,
  );
  const bytes = Buffer.from("protected report");
  const file = {
    name: "report.bin",
    hash: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.length,
  };
  const served: string[] = [];
  function desktop(n: number, dir = String(n)) {
    profiles[n] ??= new RoomStore(path.join(root, dir), newKeys);
    const home = path.join(root, dir);
    fs.mkdirSync(home, { recursive: true });
    vi.stubEnv("COWORK_USER_DATA_DIR", home);
    const names = n === 0 ? ["one", "two"] : ["paired-A", "paired-B"];
    const send = async (device: string, method: string, raw: unknown) => {
      served.push(dir + ":" + device + ":" + method);
      const i = names.indexOf(device);
      if (i < 0 || members[i].deviceId === control.offline) throw new Error("Unexpected route");
      const p = raw as {
        decision?: { action: string };
        chunk?: { data: string };
        transfer?: { prompt: string };
      };
      const taskId = ids[i];
      if (method === rpc.pulse) {
        if (p.decision?.action === "retain") {
          control.retained = true;
          return {};
        }
        return {
          taskId,
          status: "executing",
          pin: i === 1,
          retained: i === 1,
          transfer:
            i === 0
              ? {
                  source: 1,
                  sourceTaskId: ids[0],
                  prompt: members[0].prompt,
                  summary: "Private progress",
                  executionMode: "execute",
                }
              : undefined,
        };
      }
      if (method === rpc.accept) {
        if (p.transfer?.prompt !== members[0].prompt) throw new Error("Lost assignment");
        control.accepts++;
        return { taskId: randomUUID() };
      }
      if (method === rpc.get)
        return {
          ...ref,
          taskId,
          workspaceId: members[i].workspaceId,
          status: "executing",
          title: "Test",
          revision: 1,
          approvals: [],
          inputs: [],
          reviewOnHost: false,
        };
      if (method === rpc.exchange)
        return {
          taskId,
          status: "executing",
          eligible: false,
          files: [],
          revisions: i === 0 ? [file] : [],
          folders: [],
          skipped: false,
        };
      if (method === rpc.describeFile) return [file.hash];
      if (method === rpc.readChunk)
        return { offset: 0, hash: file.hash, data: bytes.toString("base64") };
      if (method === rpc.receiveChunk) {
        if (p.chunk) control.receipts.push(Buffer.from(p.chunk.data, "base64").toString());
        return p.chunk ? { offset: bytes.length, complete: true } : { offset: 0, complete: false };
      }
      throw new Error("Unexpected call");
    };
    return new DeviceRunCoordinator(
      send,
      profiles[n],
      new DeviceRunCloud(() => bucket, profiles[n]),
      {
        profile: profiles[n],
        destination: () => bucket,
        monotonic: () => control.time,
        ids: () => names.filter((_, i) => members[i].deviceId !== control.offline),
        identify: async (name) =>
          control.wrong ? profiles[2].identity : workerIdentities[names.indexOf(name)],
      },
      new RecoveryKit({
        confirm: async () => control.consent,
        pick: async () => (control.cancel ? undefined : files),
      }),
    );
  }
  const main = desktop(0);
  const standby = desktop(1);
  const status = (c: DeviceRunCoordinator) => runProgress.parse(c.command(local.inspect, ref));
  const options = {
    ...ref,
    members,
    migrate: true,
    failover: true,
    sync: true,
    incremental: true,
    folders: true,
    chunked: true,
    bucket: bucket.label,
    coordinationBucket: bucket.label,
    standby: multi
      ? profiles.slice(1).map((profile) => profile.identity.box)
      : profiles[1].identity.box,
  };
  await main.command(local.watch, options);
  const ticket = status(main).continuity!.ticket;
  const recovery = { ticket, bucket: bucket.label };
  return {
    main,
    files,
    standby,
    ref,
    control,
    status,
    objects,
    recovery,
    desktop,
    served,
    profiles,
    options,
  };
}

it.each(["gs", "s3"] as const)(
  "recovers encrypted files and pending work on %s after the primary profile is gone",
  async (provider) => {
    const { main, standby, status, control, ref, recovery, objects, served } =
      await setup(provider);
    await main.pulse(ref.runId);
    await main.tick(ref.runId);
    expect(status(main).cloud).toMatchObject({ saved: 1, pending: 1 });
    for (const { data } of objects.values())
      for (const text of [
        "report.bin",
        "protected report",
        "Confidential assignment",
        "Private progress",
        ref.runId,
      ])
        expect(data.includes(text)).toBe(false);
    main.close();
    fs.rmSync(path.join(root, "0"), { recursive: true });
    control.offline = "one";
    await standby.command(local.enroll, recovery);
    expect(status(standby).continuity?.role).toBe("standby");
    await standby.tick(ref.runId);
    control.time = 59999;
    await standby.heartbeat(ref.runId);
    expect(status(standby).continuity?.role).toBe("standby");
    control.time = 60001;
    await standby.heartbeat(ref.runId);
    expect(status(standby).continuity).toMatchObject({ role: "leader", term: 2 });
    await standby.tick(ref.runId);
    expect(control.receipts).toEqual(["protected report"]);
    expect(status(standby).cloud?.pending).toBe(0);
    expect(served).toContain("1:paired-B:" + rpc.receiveChunk);
    await standby.pulse(ref.runId);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 61000);
    try {
      control.time += 61000;
      await standby.heartbeat(ref.runId);
      control.time += 61000;
      await standby.heartbeat(ref.runId);
      await standby.pulse(ref.runId);
      expect(control.accepts).toBe(1);
      expect(status(standby).moves).toMatchObject([
        { from: 1, to: 2, offline: true, confirmed: true },
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  },
);

it("keeps a healthy leader, fences expired dispatch and elects just one contender on a paused run", async () => {
  const { main, standby, ref, recovery, control, desktop, status, served } = await setup();
  await standby.command(local.enroll, recovery);
  await main.command(local.pause, ref);
  for (let n = 0; n < 6; n++) {
    control.time += 15000;
    await main.heartbeat(ref.runId);
    await standby.heartbeat(ref.runId);
    expect(status(standby)).toMatchObject({ state: "paused", continuity: { role: "standby" } });
  }
  const contender = desktop(1, "clone");
  await contender.command(local.enroll, recovery);
  control.time += 61000;
  await Promise.all([standby.heartbeat(ref.runId), contender.heartbeat(ref.runId)]);
  const owners = [standby, contender].filter((c) => status(c).continuity?.role === "leader");
  expect(owners).toHaveLength(1);
  expect(status(owners[0]).state).toBe("paused");
  await expect(main.command(local.resume, ref)).rejects.toThrow();
  await main.pulse(ref.runId);
  expect(served).toHaveLength(0);
  await main.heartbeat(ref.runId);
  expect(status(main).continuity?.role).toBe("standby");
  await owners[0].command(local.resume, ref);
  await owners[0].command(local.stop, ref);
  await main.heartbeat(ref.runId);
  expect(status(main)).toMatchObject({ state: "stopped", continuity: { role: "ended" } });
});

it("rejects foreign profiles, a changed bucket, modified records and rollback", async () => {
  const { main, standby, ref, recovery, desktop, objects, control, status } = await setup();
  await expect(desktop(2).command(local.enroll, recovery)).rejects.toThrow();
  await expect(
    standby.command(local.enroll, { ...recovery, bucket: "gs://test-bucket/other" }),
  ).rejects.toThrow();
  const original = objects.get(recovery.ticket + ".blob")!;
  await main.command(local.pause, ref);
  await standby.command(local.enroll, recovery);
  objects.set(recovery.ticket + ".blob", original);
  control.time += 61000;
  await standby.heartbeat(ref.runId);
  expect(status(standby).continuity?.role).toBe("unavailable");
  const raw = JSON.parse(original.data.toString());
  raw.encrypted = "AA" + raw.encrypted.slice(4);
  original.data = Buffer.from(JSON.stringify(raw));
  await expect(desktop(1, "fresh").command(local.enroll, recovery)).rejects.toThrow();
});

it("fails closed on a denied write and observes a lost successful write before attempting recovery", async () => {
  const { main, standby, ref, recovery, status, control } = await setup();
  await standby.command(local.enroll, recovery);
  control.lost = true;
  await expect(main.command(local.pause, ref)).rejects.toThrow();
  expect(status(main).continuity?.role).toBe("unavailable");
  await standby.heartbeat(ref.runId);
  expect(status(standby).state).toBe("paused");
  control.deny = true;
  control.time += 61000;
  await standby.heartbeat(ref.runId);
  expect(status(standby).continuity?.role).toBe("unavailable");
});

it("reports verified standby reachability without extending the leader's ownership", async () => {
  const { main, standby, status, ref, recovery, control } = await setup();
  control.offline = "";
  await standby.command(local.enroll, recovery);
  await main.heartbeat(ref.runId);
  await vi.waitFor(() => expect(status(main).continuity?.standbyWorkers).toBe(2));
  for (let n = 0; n < 4; n++) {
    control.time += 12000;
    await main.heartbeat(ref.runId);
  }
  expect(status(main).continuity?.standbyWorkers).toBeUndefined();
  control.wrong = true;
  await main.tick(ref.runId);
  expect(control.receipts).toHaveLength(0);
});

it("requires a writable destination, rejects self enrollment and permanently closes a forgotten run", async () => {
  const { main, standby, ref, recovery, options, profiles, control, desktop } = await setup();
  await expect(
    main.command(local.watch, {
      ...options,
      runId: randomUUID(),
      standby: profiles[0].identity.box,
    }),
  ).rejects.toThrow();
  control.deny = true;
  await expect(standby.command(local.enroll, recovery)).rejects.toThrow();
  control.deny = false;
  await standby.command(local.enroll, recovery);
  await main.command(local.forget, ref);
  await standby.heartbeat(ref.runId);
  expect(standby.command(local.catalog, {})).toEqual([]);
  await expect(desktop(1, "fresh").command(local.enroll, recovery)).rejects.toThrow();
});

it("disconnects a standby locally and recovers again without changing the leader", async () => {
  const { main, standby, ref, recovery, status, desktop } = await setup();
  await standby.command(local.enroll, recovery);
  expect(() => main.command(local.withdraw, ref)).toThrow();
  expect(standby.command(local.withdraw, ref)).toEqual({ removed: true });
  expect(standby.command(local.catalog, {})).toEqual([]);
  const restarted = desktop(1);
  expect(restarted.command(local.catalog, {})).toEqual([]);
  await restarted.command(local.enroll, recovery);
  expect(status(restarted).continuity?.term).toBe(1);
  expect(status(main).continuity?.role).toBe("leader");
});

it("respects a durable reservation and never migrates its worker on a later takeover", async () => {
  const { main, standby, ref, recovery, control, status } = await setup();
  // This fixture's second worker reports an existing reservation.
  control.offline = "";
  await main.heartbeat(ref.runId);
  await main.pulse(ref.runId);
  expect(status(main).recovery?.[1]).toBe("Reserved on original device");
  await standby.command(local.enroll, recovery);
  main.close();
  control.offline = "two";
  control.time += 61000;
  await standby.heartbeat(ref.runId);
  expect(status(standby).continuity?.role).toBe("leader");
  await standby.pulse(ref.runId);
  expect(status(standby).recovery?.[1]).toBe("Offline · no safe checkpoint");
  expect(status(standby).moves).toHaveLength(0);
  expect(control.accepts).toBe(0);
});

it.each(["gs", "s3"] as const)(
  "elects one of two distinct standbys and fails over again on %s",
  async (provider) => {
    const { main, standby, ref, control, desktop, recovery, status, profiles, options } =
      await setup(provider, true);
    const second = desktop(2);
    expect(() =>
      main.command(local.watch, {
        ...options,
        runId: randomUUID(),
        standby: [profiles[1].identity.box, profiles[1].identity.box],
      }),
    ).toThrow();
    await Promise.all([
      standby.command(local.enroll, recovery),
      second.command(local.enroll, recovery),
    ]);
    await main.heartbeat(ref.runId);
    await vi.waitFor(() =>
      expect(status(main).continuity?.standbys).toEqual([
        { slot: 2, workers: 1 },
        { slot: 3, workers: 1 },
      ]),
    );
    await main.command(local.pause, ref);
    for (const desktop of [standby, second]) await desktop.heartbeat(ref.runId);
    main.close();
    control.time += 60001;
    await Promise.all([standby.heartbeat(ref.runId), second.heartbeat(ref.runId)]);
    const owners = [standby, second].filter((c) => status(c).continuity?.role === "leader");
    expect(owners).toHaveLength(1);
    const winner = owners[0],
      follower = winner === second ? standby : second;
    expect(status(winner)).toMatchObject({ state: "paused", continuity: { term: 2 } });
    await winner.command(local.resume, ref);
    await follower.heartbeat(ref.runId);
    expect(status(follower)).toMatchObject({
      state: "active",
      continuity: { role: "standby", term: 2 },
    });
    winner.close();
    control.time += 60001;
    await follower.heartbeat(ref.runId);
    expect(status(follower).continuity).toMatchObject({ role: "leader", term: 3 });
    const returning = desktop(0);
    await returning.heartbeat(ref.runId);
    expect(status(returning).continuity).toMatchObject({ role: "standby", term: 3 });
  },
);

it.each(["gs", "s3"] as const)(
  "restores a run after losing every coordinator profile on %s and survives another restart",
  async (provider) => {
    const { main, standby, ref, control, desktop, recovery, status, profiles, files, objects } =
      await setup(provider, true);
    const other = desktop(2);
    await standby.command(local.enroll, recovery);
    await other.command(local.enroll, recovery);
    expect(await main.command(local.exportKit, ref)).toEqual({ verified: true });
    expect(await standby.command(local.verifyKit, ref)).toEqual({ verified: true });
    await main.pulse(ref.runId);
    await main.tick(ref.runId);
    expect(status(main).cloud?.pending).toBe(1);
    for (const [i, c] of [main, standby, other].entries()) {
      c.close();
      fs.rmSync(path.join(root, String(i)), { recursive: true });
    }
    profiles.splice(0);
    const fresh = desktop(3);
    const input = { bucket: recovery.bucket };
    await expect(fresh.command(local.enroll, recovery)).rejects.toThrow();
    control.offline = "one";
    expect(await fresh.command(local.importKit, input)).toEqual(ref);
    expect(status(fresh).continuity).toMatchObject({ role: "standby", term: 1 });
    fresh.close();
    const data = fs.readFileSync(path.join(root, "3", "device-run-coordination.json"), "utf8");
    const [{ localRecovery }] = JSON.parse(data);
    expect(localRecovery).toHaveLength(344);
    const replacement = desktop(3);
    expect(JSON.stringify(status(replacement))).not.toContain(localRecovery);
    for (const file of Object.values(files)) fs.unlinkSync(file);

    await replacement.heartbeat(ref.runId);
    control.time += 59999;
    await replacement.heartbeat(ref.runId);
    expect(status(replacement).continuity?.role).toBe("standby");
    control.time += 2;
    await replacement.heartbeat(ref.runId);
    expect(status(replacement).continuity).toMatchObject({ role: "leader", term: 2 });
    await replacement.tick(ref.runId);
    expect(control.receipts).toEqual(["protected report"]);
    expect(status(replacement).cloud?.pending).toBe(0);
    const blob = JSON.parse(objects.get(recovery.ticket + ".blob")!.data.toString());
    const vault = profiles[3].unwrapRunKey(
      [localRecovery],
      "cowork/replacement/v1/" + recovery.ticket,
    );
    expect(
      vault.readRecovery("coordination:" + recovery.ticket, blob.encrypted),
    ).not.toHaveProperty("run.localRecovery");
  },
);

it("requires both unmodified parts, authenticated metadata, a current checkpoint and native consent", async () => {
  const { main, ref, control, desktop, recovery, files, objects, status } = await setup();
  const fresh = desktop(2);
  const input = { bucket: recovery.bucket };
  control.consent = false;
  expect(await main.command(local.exportKit, ref)).toEqual({ cancelled: true });
  expect(fs.existsSync(files.unlock)).toBe(false);
  control.consent = true;
  const old = objects.get(recovery.ticket + ".blob")!;
  await main.command(local.pause, ref);
  await main.command(local.exportKit, ref);
  const unlock = fs.readFileSync(files.unlock);
  const capsule = fs.readFileSync(files.capsule, "utf8");
  await expect(main.command(local.exportKit, ref)).rejects.toThrow();
  expect(fs.readFileSync(files.unlock)).toEqual(unlock);
  await expect(fresh.command(local.importKit, { ...input, files })).rejects.toThrow();
  await expect(
    fresh.command(local.importKit, { bucket: "gs://test-bucket/other" }),
  ).rejects.toThrow();
  fs.unlinkSync(files.unlock);
  await expect(fresh.command(local.importKit, input)).rejects.toThrow();
  const wrong = Buffer.from(unlock);
  wrong[wrong.length - 1] ^= 1;
  fs.writeFileSync(files.unlock, wrong);
  await expect(fresh.command(local.importKit, input)).rejects.toThrow();
  fs.writeFileSync(files.unlock, unlock);
  fs.writeFileSync(files.capsule, JSON.stringify({ ...JSON.parse(capsule), revision: 1 }));
  await expect(fresh.command(local.importKit, input)).rejects.toThrow();
  fs.writeFileSync(files.capsule, capsule);
  const current = objects.get(recovery.ticket + ".blob")!;
  objects.set(recovery.ticket + ".blob", old);
  await expect(fresh.command(local.importKit, input)).rejects.toThrow();
  objects.set(recovery.ticket + ".blob", current);
  control.consent = false;
  expect(await fresh.command(local.importKit, input)).toEqual({ cancelled: true });
  control.consent = true;
  expect(fresh.command(local.catalog, {})).toEqual([]);
  await fresh.command(local.importKit, input);
  for (let n = 0; n < 6; n++) {
    control.time += 15000;
    await main.heartbeat(ref.runId);
    await fresh.heartbeat(ref.runId);
  }
  expect(status(fresh).continuity).toMatchObject({ role: "standby", term: 1 });
  await main.command(local.forget, ref);
  await expect(desktop(2, "new").command(local.importKit, input)).rejects.toThrow();
});

it("refuses kit storage in the profile, in one folder or through linked files", async () => {
  const { main, files, ref, control } = await setup();
  const original = files.unlock;
  control.cancel = true;
  expect(await main.command(local.exportKit, ref)).toEqual({ cancelled: true });
  control.cancel = false;
  files.unlock = path.join(root, "0", "unlock");
  await expect(main.command(local.exportKit, ref)).rejects.toThrow();
  files.unlock = path.join(path.dirname(files.capsule), "unlock");
  await expect(main.command(local.exportKit, ref)).rejects.toThrow();
  files.unlock = original;
  await main.command(local.exportKit, ref);
  const link = path.join(root, "linked");
  fs.linkSync(original, link);
  await expect(main.command(local.verifyKit, ref)).rejects.toThrow();
  fs.unlinkSync(link);
  expect(await main.command(local.verifyKit, ref)).toEqual({ verified: true });
});

it("tracks independently recovered standbys and expires only the silent one", async () => {
  const { main, desktop, recovery, ref, control, status } = await setup();
  const a = desktop(2),
    b = desktop(3);
  const input = { bucket: recovery.bucket };
  await main.command(local.exportKit, ref);
  await Promise.all([a.command(local.importKit, input), b.command(local.importKit, input)]);
  const active = () => status(main).continuity!.standbys!.filter((s) => s.recovered);
  await main.heartbeat(ref.runId);
  await vi.waitFor(() => expect(active()).toHaveLength(2));
  expect(new Set(active().map((s) => s.recovered)).size).toBe(2);
  a.close();
  for (let i = 0; i < 4; i++) {
    control.time += 15000;
    await main.heartbeat(ref.runId);
    await b.heartbeat(ref.runId);
  }
  await vi.waitFor(() => expect(active()).toHaveLength(1));
  main.close();
  control.time += 60001;
  await b.heartbeat(ref.runId);
  expect(status(b).continuity).toMatchObject({ role: "leader", term: 2 });
});

it("gives a standby paired with workers the first opportunity to take over", async () => {
  const { main, standby, desktop, recovery, ref, control, status } = await setup("gs", true);
  const isolated = desktop(2);
  await standby.command(local.enroll, recovery);
  await isolated.command(local.enroll, recovery);
  main.close();
  control.time += 60001;
  control.wrong = true;
  await isolated.heartbeat(ref.runId);
  expect(status(isolated).continuity?.role).toBe("standby");
  control.wrong = false;
  await standby.heartbeat(ref.runId);
  expect(status(standby).continuity?.role).toBe("leader");
});

it("enrolls eight independent standbys and keeps a single leader through successive losses", async () => {
  const { main, desktop, profiles, options, control } = await setup();
  const candidates = Array.from({ length: 8 }, (_, i) => desktop(i + 1));
  const standby = profiles.slice(1).map((profile) => profile.identity.box);
  const ref = { runId: randomUUID() };
  expect(() =>
    main.command(local.watch, {
      ...options,
      ...ref,
      standby: [...standby, profiles[0].identity.box],
    }),
  ).toThrow();
  await main.command(local.watch, { ...options, ...ref, standby });
  const meta = (c: DeviceRunCoordinator) =>
    runProgress.parse(c.command(local.inspect, ref)).continuity!;
  const input = { ticket: meta(main).ticket, bucket: options.bucket };
  await Promise.all(candidates.map((c) => c.command(local.enroll, input)));
  await main.heartbeat(ref.runId);
  await vi.waitFor(() =>
    expect(meta(main).standbys?.filter((s) => s.workers === 1)).toHaveLength(8),
  );
  main.close();
  for (let term = 2; term <= 9; term++) {
    control.time += 60001;
    await Promise.all(candidates.map((c) => c.heartbeat(ref.runId)));
    const owners = candidates.filter((c) => meta(c).role === "leader");
    expect(owners).toHaveLength(1);
    expect(meta(owners[0]).term).toBe(term);
    owners[0].close();
    candidates.splice(candidates.indexOf(owners[0]), 1);
    await Promise.all(candidates.map((c) => c.heartbeat(ref.runId)));
    for (const c of candidates) expect(meta(c)).toMatchObject({ role: "standby", term });
  }
}, 20000);

it("repairs an unreadable local profile envelope from the kit without taking the active lease", async () => {
  const { main, ref, control, profiles, desktop, status, recovery } = await setup();
  await main.command(local.exportKit, ref);
  const first = desktop(2);
  const input = { bucket: recovery.bucket };
  await first.command(local.importKit, input);
  first.close();
  profiles[2] = new RoomStore(path.join(root, "replacement"), newKeys);
  const fresh = desktop(2);
  await fresh.heartbeat(ref.runId);
  expect(status(fresh).continuity?.role).toBe("unavailable");
  await fresh.command(local.importKit, input);
  control.time += 15000;
  await main.heartbeat(ref.runId);
  await fresh.heartbeat(ref.runId);
  expect(status(fresh).continuity).toMatchObject({ role: "standby", term: 1 });
});

it("waits for a fresh observation after all coordinators lose bucket access", async () => {
  const { main, standby, ref, control, desktop, recovery, status, served } = await setup(
    "gs",
    true,
  );
  const second = desktop(2);
  const all = [main, standby, second];
  await Promise.all([
    standby.command(local.enroll, recovery),
    second.command(local.enroll, recovery),
  ]);
  const heartbeat = () => Promise.all(all.map((c) => c.heartbeat(ref.runId)));
  control.unavailable = true;
  control.time += 15000;
  await heartbeat();
  for (const c of all) {
    expect(status(c).continuity?.role).toBe("unavailable");
    await c.tick(ref.runId);
    await c.pulse(ref.runId);
  }
  expect(served).toEqual([]);
  control.time += 180000;
  control.unavailable = false;
  await heartbeat();
  control.time += 59999;
  await heartbeat();
  for (const c of all) expect(status(c).continuity?.role).toBe("standby");
  control.time += 2;
  await heartbeat();
  const owners = all.filter((c) => status(c).continuity?.role === "leader");
  expect(owners).toHaveLength(1);
  expect(status(owners[0]).continuity?.term).toBe(2);
});

it("keeps a stopped run inactive after kit import and permits an explicit restore on the replacement", async () => {
  const { main, ref, control, desktop, recovery, status } = await setup();
  // An explicit restore must have a previously verified recipient task.
  control.offline = "";
  await main.tick(ref.runId);
  expect(control.receipts).toEqual(["protected report"]);
  control.receipts.length = 0;
  await main.command(local.exportKit, ref);
  await main.command(local.stop, ref);
  main.close();
  const replacement = desktop(2);
  control.offline = "one";
  await replacement.command(local.importKit, { bucket: recovery.bucket });
  control.time += 600000;
  await replacement.heartbeat(ref.runId);
  await replacement.tick(ref.runId);
  expect(status(replacement)).toMatchObject({ state: "stopped", continuity: { role: "ended" } });
  expect(control.receipts).toHaveLength(0);
  await replacement.command(local.restore, ref);
  await replacement.tick(ref.runId);
  expect(control.receipts).toEqual(["protected report"]);
  expect(control.accepts).toBe(0);
});

it("reconciles a removed checkpoint on a desktop that already saw the run stop", async () => {
  const { main, standby, desktop, ref, recovery, control } = await setup("s3", true);
  const second = desktop(2);
  for (const candidate of [standby, second]) await candidate.command(local.enroll, recovery);
  await main.command(local.stop, ref);
  for (const candidate of [standby, second]) await candidate.heartbeat(ref.runId);
  await main.command(local.forget, ref);
  control.time += 60001;
  await standby.heartbeat(ref.runId);
  expect(standby.command(local.catalog, {})).toEqual([]);
  expect(await second.command(local.forget, ref)).toEqual({ removed: true });
  expect(second.command(local.catalog, {})).toEqual([]);
});

it("resumes a restore after the initiating coordinator exits, even on a previously ended standby", async () => {
  const { main, standby, ref, control, status, recovery } = await setup();
  control.offline = "";
  await main.tick(ref.runId);
  control.receipts.length = 0;
  await standby.command(local.enroll, recovery);
  await main.command(local.stop, ref);
  await standby.heartbeat(ref.runId);
  expect(status(standby).continuity?.role).toBe("ended");
  await main.command(local.restore, ref);
  main.close();
  control.offline = "one";
  // A transient refusal while re-registering must not permanently cache
  // the old stopped state against the newer restore checkpoint.
  control.deny = true;
  control.time += 60001;
  await standby.heartbeat(ref.runId);
  expect(status(standby).continuity?.role).toBe("ended");
  control.deny = false;
  control.time += 60001;
  await standby.heartbeat(ref.runId);
  expect(status(standby)).toMatchObject({
    state: "active",
    cloud: { restoring: true },
    continuity: { role: "standby" },
  });
  control.time += 60001;
  await standby.heartbeat(ref.runId);
  await standby.tick(ref.runId);
  expect(control.receipts).toEqual(["protected report"]);
  expect(status(standby)).toMatchObject({
    state: "finished",
    cloud: { restoring: false },
    continuity: { role: "ended" },
  });
});
