import type { GpuMachine, GpuMachineInput } from "../../../../shared/gpu-machines";
import type { StudioCloudId, StudioJob, StudioShot } from "../../../../shared/studio";
import type { FilmPort, StoredJob, StoredRental, StoredTurn, StudioStore } from "../../contracts";
import type { RunKeygen } from "../machine-key";
import type { ProviderKeyStore } from "../provider-keys";
import { budgetVersion, MONTH_LIMIT_KEY } from "../policy";
import { MachineActivity } from "../../machines/machine-activity";
import { RentalService, type LeftThere, type RentalServiceDeps } from "../rental-service";
import * as fs from "fs/promises";

export const T0 = new Date(2026, 11, 10, 12, 0, 0).getTime();
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

/** A well-formed public key that belongs to nobody; `seed` makes it differ. */
export function fakePublicKey(seed: number): string {
  const type = Buffer.from("ssh-ed25519");
  const blob = Buffer.concat([
    Buffer.from([0, 0, 0, type.length]),
    type,
    Buffer.from([0, 0, 0, 32]),
    Buffer.alloc(32, seed),
  ]);
  return `ssh-ed25519 ${blob.toString("base64")}`;
}

/** Stands in for ssh-keygen: writes files like it and derives the public key from the private. */
export function fakeKeygen(): RunKeygen & { made: number } {
  const run = async (args: readonly string[]) => {
    const file = args[args.length - 1];
    if (args.includes("-y")) {
      const seed = Number(/seed (\d+)/.exec(await fs.readFile(file, "utf8"))?.[1]);
      return `${fakePublicKey(seed)} comment\n`;
    }
    keygen.made += 1;
    await fs.writeFile(file, `PRIVATE\nseed ${keygen.made}\nEND\n`);
    await fs.writeFile(`${file}.pub`, `${fakePublicKey(keygen.made)} cowork-studio\n`);
    return "";
  };
  const keygen = Object.assign(run, { made: 0 });
  return keygen;
}

/** The part of the Studio's store that rentals use; two services can share one. */
export class FakeStore {
  rentals = new Map<string, StoredRental>();
  values = new Map<string, string>();
  jobs: StoredJob[] = [];
  turns: StoredTurn[] = [];
  shots: Array<Partial<StudioShot>> = [];
  /** Makes the list of rentals unreadable. */
  broken = false;
  /** Called before each write of a rental, for crashes and races. */
  beforeWrite: ((what: "insert" | "put", rental: StoredRental) => void | Promise<void>) | null =
    null;

  readonly api = {
    listRentals: async () => {
      if (this.broken) throw new Error("database is locked");
      return [...this.rentals.values()].map((rental) => structuredClone(rental));
    },
    getRental: async (id: string) => structuredClone(this.rentals.get(id) ?? null),
    insertRental: async (rental: StoredRental) => {
      await this.beforeWrite?.("insert", rental);
      if (this.rentals.has(rental.id)) throw new Error("exists");
      this.rentals.set(rental.id, structuredClone(rental));
    },
    putRental: async (rental: StoredRental, expectedBudget?: string) => {
      await this.beforeWrite?.("put", rental);
      if (
        expectedBudget !== undefined &&
        budgetVersion([...this.rentals.values()], this.values.get(MONTH_LIMIT_KEY) ?? null) !==
          expectedBudget
      ) {
        throw new Error("The monthly budget changed in another window.");
      }
      this.rentals.set(rental.id, structuredClone(rental));
    },
    getValue: async (key: string) => this.values.get(key) ?? null,
    setValue: async (key: string, value: string | null) => {
      if (value === null) this.values.delete(key);
      else this.values.set(key, value);
    },
    listJobs: async (filter: { machineId?: string }) =>
      this.jobs.filter((job) => !filter.machineId || job.machineId === filter.machineId),
    openTurns: async () => this.turns,
    listShots: async () => this.shots,
  } as unknown as StudioStore;

  only(): StoredRental {
    if (this.rentals.size !== 1) throw new Error(`expected one rental, found ${this.rentals.size}`);
    return [...this.rentals.values()][0];
  }
}

export class FakeSettings {
  machines: GpuMachine[] = [];
  private count = 0;

  list = () => this.machines.slice();
  get = (id: string) => this.machines.find((machine) => machine.id === id);
  remove = (id: string) => {
    this.machines = this.machines.filter((machine) => machine.id !== id);
  };
  trustHostKey = (id: string, hostKey: string) => {
    this.machines = this.machines.map((one) => (one.id === id ? { ...one, hostKey } : one));
  };
  restoreRental = (input: GpuMachineInput & { id: string }): GpuMachine => {
    if (this.get(input.id)) throw new Error("Machine already in the list");
    this.machines.push(input);
    return input;
  };
  save = (input: GpuMachineInput): GpuMachine => {
    const existing = input.id ? this.get(input.id) : undefined;
    const next: GpuMachine = { ...input, id: existing?.id ?? `m${++this.count}` };
    if (existing?.hostKey && existing.host === next.host && existing.port === next.port) {
      next.hostKey = existing.hostKey;
    }
    this.machines = [...this.machines.filter((one) => one.id !== next.id), next];
    return next;
  };
}

export class MemoryKeys implements ProviderKeyStore {
  constructor(readonly keys: Partial<Record<StudioCloudId, string>>) {}
  get(cloud: StudioCloudId) {
    return this.keys[cloud];
  }
  set(cloud: StudioCloudId, key: string) {
    this.keys[cloud] = key;
  }
  remove(cloud: StudioCloudId) {
    delete this.keys[cloud];
  }
}

export interface SentRequest {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: Any;
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

/** Lambda as its API description shows it, with switches for everything that can go wrong. */
export class FakeLambda {
  requests: SentRequest[] = [];
  keys: Array<{ id: string; name: string; public_key: string }> = [];
  instances: Any[] = [];
  /** Exists, but the list and the single question don't show it yet. */
  hidden = new Set<string>();
  cents = 436;
  regions = [{ name: "us-south-1", description: "Dallas, Texas" }];
  disks: Any[] = [];
  /** What happens to the next launch: it is carried out or not, and answered or not. */
  launch: "ok" | "lost" | "sold_out" | "hang" = "ok";
  release: () => void = () => undefined;
  down = false;
  terminateFails = false;
  /** Machines go away at once when terminated. */
  constructor(private readonly now: () => number) {}

  count(path: string): number {
    return this.requests.filter((request) => request.url.pathname.endsWith(path)).length;
  }

  start(input: { name: string; tags: Any[]; type?: string }): Any {
    const instance = {
      id: `i-${this.instances.length + 1}`,
      name: input.name,
      status: "booting",
      ssh_key_names: ["cowork-studio"],
      file_system_names: [],
      region: { name: "us-south-1", description: "Dallas, Texas" },
      instance_type: this.type(),
      first_healthy: null,
      actions: {},
      tags: input.tags,
    };
    this.instances.push(instance);
    return instance;
  }

  boot(index = 0, host = "198.51.100.2"): void {
    Object.assign(this.instances[index], {
      status: "active",
      ip: host,
      first_healthy: new Date(this.now()).toISOString(),
    });
  }

  private type() {
    return {
      name: "gpu_4x_a6000",
      description: "4x RTX A6000 (48 GB)",
      gpu_description: "RTX A6000 (48 GB)",
      price_cents_per_hour: this.cents,
      specs: { vcpus: 56, memory_gib: 400, storage_gib: 1024, gpus: 4 },
      architecture: "x86_64",
    };
  }

  handle = async (request: SentRequest): Promise<Response> => {
    this.requests.push(request);
    if (this.down) throw new TypeError("fetch failed");
    const route = `${request.method} ${request.url.pathname.replace("/api/v1", "")}`;
    const missing = () =>
      json({ error: { code: "global/object-does-not-exist", message: "x", suggestion: "y" } }, 404);
    if (route === "GET /ssh-keys") return json({ data: this.keys });
    if (route === "GET /file-systems") return json({ data: this.disks });
    if (route === "POST /ssh-keys") {
      this.keys.push({ id: `k${this.keys.length}`, ...request.body });
      return json({ data: this.keys.at(-1) });
    }
    if (route === "GET /instance-types") {
      return json({
        data: {
          gpu_4x_a6000: {
            instance_type: this.type(),
            regions_with_capacity_available: this.regions,
          },
        },
      });
    }
    if (route === "GET /instances") {
      return json({
        data: this.instances.filter((one) => !this.hidden.has(one.id)),
        page_token: null,
      });
    }
    if (route === "POST /instance-operations/launch") {
      if (this.launch === "sold_out") {
        return json(
          { error: { code: "instance-operations/launch/insufficient-capacity", message: "x" } },
          400,
        );
      }
      const instance = this.start(request.body);
      if (this.launch === "lost") throw new TypeError("socket hang up");
      if (this.launch === "hang") {
        await new Promise<void>((resolve) => {
          this.release = resolve;
        });
      }
      return json({ data: { instance_ids: [instance.id] } });
    }
    if (route === "POST /instance-operations/terminate") {
      if (this.terminateFails) return json({ error: { code: "global/internal-error" } }, 500);
      const [id] = request.body.instance_ids;
      if (!this.instances.some((one) => one.id === id)) return missing();
      this.instances = this.instances.filter((one) => one.id !== id);
      return json({ data: { terminated_instances: [] } });
    }
    if (route.startsWith("GET /instances/")) {
      const id = route.split("/").at(-1) ?? "";
      const instance = this.instances.find((one) => one.id === id);
      return instance && !this.hidden.has(id) ? json({ data: instance }) : missing();
    }
    throw new Error(`unexpected request ${route}`);
  };
}

export function asFetch(handle: (request: SentRequest) => Promise<Response>) {
  return async (url: string, init: RequestInit): Promise<Response> =>
    handle({
      method: init.method ?? "GET",
      url: new URL(url),
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(init.body as string) : undefined,
    });
}

export function doneJob(machineId: string, change: Partial<StoredJob> = {}): StoredJob {
  return {
    id: "job-1",
    filmId: "film-1",
    shotId: null,
    seatId: null,
    machineId,
    remoteJobId: "r-1",
    name: "render s3",
    command: "true",
    gpus: [],
    upload: [],
    sendCode: false,
    frames: { remoteDir: "s3", start: 1, end: 10 },
    state: "finished",
    startedAt: T0 + 20 * MINUTE,
    endedAt: T0 + 30 * MINUTE,
    limitSeconds: 3600,
    sync: { state: "verified", same: 10, total: 10, conflicts: [] },
    bringBack: true,
    ...change,
  };
}

export interface World {
  activity: MachineActivity;
  now: number;
  store: FakeStore;
  settings: FakeSettings;
  lambda: FakeLambda;
  keys: MemoryKeys;
  reachable: "yes" | "no" | "needs_trust";
  /** What a new connection finds: still booting, done, or an error for no answer. */
  booted: () => boolean;
  unfinished: { running: StudioJob[]; unsaved: StudioJob[] };
  busyAt: number | undefined;
  /** When the machine was last read as resting. */
  idleAt: () => number | undefined;
  left: LeftThere[];
  active: Array<{ id: string; name: string }>;
  progress: Awaited<ReturnType<FilmPort["progress"]>>;
  /** Machines whose jobs were closed. */
  ended: string[];
  /** One CoWork window on the shared database. */
  window: (change?: Partial<RentalServiceDeps>) => RentalService;
}

export function makeWorld(dataDir: string): World {
  const world: World = {
    activity: new MachineActivity(),
    now: T0,
    store: new FakeStore(),
    settings: new FakeSettings(),
    lambda: new FakeLambda(() => world.now),
    keys: new MemoryKeys({ lambda: "test-key-lambda" }),
    reachable: "yes",
    booted: () => true,
    unfinished: { running: [], unsaved: [] },
    busyAt: undefined,
    idleAt: () => world.now,
    left: [],
    active: [],
    progress: [],
    ended: [],
    window: (change) =>
      new RentalService({
        activity: world.activity,
        store: world.store.api,
        publish: () => undefined,
        now: () => world.now,
        dataDir,
        workspace: async () => null,
        fetch: asFetch(world.lambda.handle),
        settings: world.settings,
        unfinishedOn: async () => world.unfinished,
        lastBusyAt: () => world.busyAt,
        idleAt: () => world.idleAt(),
        leftOn: async () => ({ files: world.left }),
        activeOn: async () => world.active,
        progress: async () => world.progress,
        machineEnded: async (machineId) => void world.ended.push(machineId),
        checkMachine: async () => world.reachable,
        hasBooted: async () => world.booted(),
        keyStore: world.keys,
        runKeygen: fakeKeygen(),
        pause: async () => undefined,
        ...change,
      }),
  };
  return world;
}

export const rentInput = {
  offerId: "lambda/gpu_4x_a6000/us-south-1",
  name: "Render box",
  hours: 5,
  capUsd: 25,
  endWhenDone: false,
  shownHourlyUsd: 4.36,
};
