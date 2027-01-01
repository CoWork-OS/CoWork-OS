/**
 * Runpod's API v2 (logs/studio/apis/runpod2.json). Containers with public SSH port, billed by
 * the second. At the agreed time a pod is only stopped: its volume stays, and costs money until
 * the pod is deleted. Only Runpod's own data centers are offered, not the community's computers.
 */
import { z } from "zod";
import type { StudioOffer } from "../../../../shared/studio";
import {
  hasRayTracing,
  offerId,
  offerParts,
  plainText,
  ProviderHttp,
  timeOf,
  type ProviderDeps,
} from "./http";
import { machineTitle } from "./lambda";
import {
  ProviderError,
  type CloudProvider,
  type CloudSshKey,
  type InstancePhase,
  type LaunchRequest,
  type ProviderInstance,
} from "./types";

const LAUNCH_TIMEOUT_MS = 60_000;
/** Runpod's own image: its start script installs PUBLIC_KEY and starts sshd. */
const IMAGE = "runpod/pytorch:1.0.2-cu1281-torch280-ubuntu2404";
/** The driver that comes with it (575) is the oldest one Blender's OptiX works with. */
const MIN_CUDA = "12.9";
const COUNTS = [1, 2, 4, 8];
const VOLUME_PATH = "/workspace";
const VOLUME_GB = 100;
const CONTAINER_GB = 60;
const HOURS_PER_MONTH = 730;
/** USD per GB and month from the API's own example, for when the price list can't be read. */
const DISK_PRICES = { container: 0.1, running: 0.1, stopped: 0.2 };
const PAGE = 200;
const MAX_PAGES = 20;

const stock = z.enum(["NONE", "LOW", "MEDIUM", "HIGH"]);

const gpusAnswer = z.object({
  gpus: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      manufacturer: z.string(),
      memory: z.number(),
      secure: z.boolean(),
      price: z.object({ secure: z.number().nullish() }),
      maxCount: z.object({ secure: z.number().nullish() }),
      minVcpuCount: z.number().nullish(),
      minRam: z.number().nullish(),
      availability: stock.nullish(),
    }),
  ),
});

const centersAnswer = z.object({
  dataCenters: z.array(
    z.object({
      podDiskPrice: z.object({
        containerDiskPerGbMonth: z.number(),
        volumeDiskRunningPerGbMonth: z.number(),
        volumeDiskStoppedPerGbMonth: z.number(),
      }),
    }),
  ),
});

const pod = z.object({
  id: z.string().min(1),
  name: z.string(),
  status: z.string(),
  cost: z.number().nullish(),
  gpu: z.object({ id: z.string(), count: z.number().nullish() }).nullish(),
  dataCenterId: z.string().nullish(),
  ssh: z
    .object({
      direct: z
        .object({ host: z.string(), port: z.number().int(), username: z.string() })
        .nullish(),
    })
    .nullish(),
  createdAt: z.string().nullish(),
  stopAt: z.string().nullish(),
});

const PHASES: Record<string, InstancePhase> = {
  PROVISIONING: "pending",
  STARTING: "pending",
  RUNNING: "active",
  EXITED: "stopped",
  ERROR: "broken",
  TERMINATED: "gone",
};

export class RunpodProvider implements CloudProvider {
  readonly cloud = "runpod" as const;
  readonly endsItself = true;
  readonly capsSpend = false;
  readonly pinsHostKey = false;
  /** Everything else is wiped when the pod stops. */
  readonly baseFolder = VOLUME_PATH;
  private disks = DISK_PRICES;
  private readonly http: ProviderHttp;

  constructor(deps: ProviderDeps) {
    this.http = new ProviderHttp({
      ...deps,
      cloud: "runpod",
      origin: "https://api.runpod.io",
      authorize: (key) => ({ Authorization: `Bearer ${key}` }),
      explain: explainError,
    });
  }

  get stoppedHourlyUsd(): number {
    return round((VOLUME_GB * this.disks.stopped) / HOURS_PER_MONTH);
  }

  private get disksHourlyUsd(): number {
    const month = CONTAINER_GB * this.disks.container + VOLUME_GB * this.disks.running;
    return month / HOURS_PER_MONTH;
  }

  async verify(signal?: AbortSignal): Promise<void> {
    await this.http.call({ method: "GET", path: "/v2/pods", query: { limit: "1" }, signal });
  }

  async offers(signal?: AbortSignal): Promise<StudioOffer[]> {
    // Stock and price are quoted for one number of cards at a time.
    const [, ...answers] = await Promise.all([
      this.readDiskPrices(signal),
      ...COUNTS.map((count) =>
        this.http.call({
          method: "GET",
          path: "/v2/catalog/gpus",
          query: {
            include: "AVAILABILITY",
            product: "POD",
            count: String(count),
            cloud: "SECURE",
            minCudaVersion: MIN_CUDA,
          },
          signal,
        }),
      ),
    ]);
    return answers.flatMap((answer, index) => {
      const count = COUNTS[index];
      return this.read(gpusAnswer, answer)
        .gpus.filter(
          (gpu) =>
            gpu.manufacturer === "NVIDIA" &&
            gpu.secure &&
            (gpu.price.secure ?? 0) > 0 &&
            count <= (gpu.maxCount.secure ?? 0),
        )
        .map((gpu): StudioOffer => {
          const model = plainText(gpu.name);
          return {
            id: offerId(this.cloud, gpu.id, String(count)),
            cloud: this.cloud,
            title: machineTitle(count, model),
            gpuModel: model,
            gpuCount: count,
            vramGb: gpu.memory,
            rayTracing: hasRayTracing(`${gpu.id} ${gpu.name}`),
            vcpus: gpu.minVcpuCount ?? undefined,
            memoryGb: gpu.minRam ?? undefined,
            diskGb: VOLUME_GB,
            region: "",
            regionLabel: "Runpod chooses",
            hourlyUsd: round((gpu.price.secure ?? 0) * count + this.disksHourlyUsd),
            available: (gpu.availability ?? "NONE") !== "NONE",
            container: true,
          };
        });
    });
  }

  /** The key goes into each pod; the account's own list of keys is left alone. */
  async prepareKey(publicKey: string): Promise<string> {
    return publicKey.trim();
  }

  /** Every pod is given its key when it is made, so there is nothing to look up. */
  async findKey(publicKey: string): Promise<CloudSshKey | null> {
    return { id: publicKey.trim() };
  }

  async launch(request: LaunchRequest): Promise<{ instanceId: string }> {
    const [gpu, count] = offerParts(this.cloud, request.offerId, 2);
    const answer = z.object({ id: z.string().min(1) }).safeParse(
      await this.http.call({
        method: "POST",
        path: "/v2/pods",
        timeoutMs: LAUNCH_TIMEOUT_MS,
        headers: { "Idempotency-Key": request.tag },
        body: {
          name: request.name,
          image: IMAGE,
          cloud: "SECURE",
          gpu: { id: gpu, count: Number(count), minCudaVersion: MIN_CUDA },
          disk: CONTAINER_GB,
          mounts: { persistent: { size: VOLUME_GB, path: VOLUME_PATH } },
          ports: ["22/tcp"],
          env: {
            PUBLIC_KEY: request.sshKey,
            // Without "graphics" the container gets no OptiX.
            NVIDIA_DRIVER_CAPABILITIES: "all",
          },
          startSsh: true,
          stopAt: new Date(request.endsAt).toISOString(),
        },
      }),
    );
    if (!answer.success) throw this.http.unreadable();
    return { instanceId: answer.data.id };
  }

  async list(signal?: AbortSignal): Promise<ProviderInstance[]> {
    const found: ProviderInstance[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const answer = this.read(
        z.object({
          pods: z.array(pod),
          pagination: z.object({ nextCursor: z.string().nullish(), hasNextPage: z.boolean() }),
        }),
        await this.http.call({
          method: "GET",
          path: "/v2/pods",
          query: { limit: String(PAGE), ...(cursor ? { cursor } : {}) },
          signal,
        }),
      );
      found.push(...answer.pods.map((raw) => this.toInstance(raw)));
      if (!answer.pagination.hasNextPage) return found;
      cursor = answer.pagination.nextCursor ?? undefined;
      if (!cursor) break;
    }
    throw this.http.unreadable();
  }

  async get(instanceId: string, signal?: AbortSignal): Promise<ProviderInstance | null> {
    try {
      return this.toInstance(
        this.read(pod, await this.http.call({ method: "GET", path: podPath(instanceId), signal })),
      );
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "not_found") return null;
      throw error;
    }
  }

  async terminate(instanceId: string): Promise<void> {
    await this.http.call({ method: "DELETE", path: podPath(instanceId) });
  }

  async setEnd(instanceId: string, plan: { endsAt: number }): Promise<void> {
    await this.http.call({
      method: "PATCH",
      path: podPath(instanceId),
      body: { stopAt: new Date(plan.endsAt).toISOString() },
    });
  }

  /** The same in every data center. A failure keeps the last known prices. */
  private async readDiskPrices(signal?: AbortSignal): Promise<void> {
    try {
      const answer = centersAnswer.safeParse(
        await this.http.call({ method: "GET", path: "/v2/catalog/datacenters", signal }),
      );
      const price = answer.success ? answer.data.dataCenters[0]?.podDiskPrice : undefined;
      if (!price) return;
      this.disks = {
        container: price.containerDiskPerGbMonth,
        running: price.volumeDiskRunningPerGbMonth,
        stopped: price.volumeDiskStoppedPerGbMonth,
      };
    } catch {
      // The cards' prices decide; the offer itself fails when those can't be read.
    }
  }

  private toInstance(raw: z.infer<typeof pod>): ProviderInstance {
    const phase = PHASES[raw.status] ?? "unclear";
    const direct = raw.ssh?.direct;
    const createdAt = timeOf(raw.createdAt);
    return {
      id: raw.id,
      name: raw.name,
      labels: [],
      phase,
      detail: phase === "broken" ? "Runpod reports that this machine has failed." : undefined,
      // The address can still be there after the pod stopped.
      address:
        direct && phase === "active"
          ? { host: direct.host, port: direct.port, user: direct.username }
          : undefined,
      // `cost` is the compute rate alone, and stays the same while the pod is stopped.
      hourlyUsd: raw.cost ? round(raw.cost + this.disksHourlyUsd) : undefined,
      title: raw.gpu
        ? machineTitle(raw.gpu.count ?? 1, plainText(raw.gpu.id.replace(/^NVIDIA /, "")))
        : undefined,
      region: raw.dataCenterId ?? undefined,
      createdAt,
      billedFrom: createdAt,
      endsAt: timeOf(raw.stopAt) ?? null,
    };
  }

  private read<T>(schema: z.ZodType<T>, body: unknown): T {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw this.http.unreadable();
    return parsed.data;
  }
}

function podPath(id: string): string {
  return `/v2/pods/${encodeURIComponent(id)}`;
}

function round(usd: number): number {
  return Math.round(usd * 10_000) / 10_000;
}

function explainError(status: number, body: unknown): ProviderError | undefined {
  // Runpod gives no separate word for "no card free"; a wrong request would be a 422.
  if (status === 400) {
    return new ProviderError(
      "no_capacity",
      "Runpod could not place this machine. It is probably no longer free.",
    );
  }
  if (status === 409) {
    return new ProviderError("quota", "Your Runpod account may not rent more machines right now.");
  }
  if (status === 404 && !z.object({ status: z.literal(404) }).safeParse(body).success) {
    return new ProviderError("unavailable", "Runpod did not give a clear answer.");
  }
  return undefined;
}
