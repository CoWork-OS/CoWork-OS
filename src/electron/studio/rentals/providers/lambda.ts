/**
 * Lambda Cloud (logs/studio/apis/lambda.json, 1.10.0). Whole virtual machines billed by the
 * minute until they are terminated. Lambda ends nothing by itself, and a machine that is shut
 * down from the inside goes on costing money.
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
import {
  ProviderError,
  type CloudDisk,
  type CloudProvider,
  type CloudSshKey,
  type InstancePhase,
  type LaunchRequest,
  type ProviderInstance,
} from "./types";

const API = "/api/v1";
const KEY_NAME = "cowork-studio";
/** Instance tags are key and value; keys are lower case with dashes. */
const TAG_KEY = "cowork-rental";
/** An unanswered launch costs certainty, so it gets more time than a reading. */
const LAUNCH_TIMEOUT_MS = 60_000;
/** Lambda allows one request a second. */
const GAP_MS = 1_100;

const instanceType = z.object({
  name: z.string(),
  gpu_description: z.string(),
  price_cents_per_hour: z.number().nonnegative(),
  specs: z.object({
    vcpus: z.number(),
    memory_gib: z.number(),
    storage_gib: z.number(),
    gpus: z.number().int(),
  }),
  architecture: z.string(),
});

const typesAnswer = z.object({
  data: z.record(
    z.string(),
    z.object({
      instance_type: instanceType,
      regions_with_capacity_available: z.array(
        z.object({ name: z.string(), description: z.string() }),
      ),
    }),
  ),
});

const instance = z.object({
  id: z.string().min(1),
  name: z.string().nullish(),
  ip: z.string().nullish(),
  status: z.string(),
  region: z.object({ name: z.string() }).nullish(),
  instance_type: instanceType.partial().nullish(),
  first_healthy: z.string().nullish(),
  tags: z.array(z.object({ key: z.string(), value: z.string() })).nullish(),
});

const sshKeys = z.object({
  data: z.array(z.object({ name: z.string(), public_key: z.string() })),
});

const fileSystems = z.object({
  data: z.array(
    z.object({
      name: z.string().min(1),
      mount_point: z.string(),
      region: z.object({ name: z.string() }),
      is_in_use: z.boolean().nullish(),
      bytes_used: z.number().nonnegative().nullish(),
    }),
  ),
});

const PHASES: Record<string, InstancePhase> = {
  booting: "pending",
  active: "active",
  unhealthy: "broken",
  preempted: "broken",
  terminating: "ending",
  terminated: "gone",
};

const DETAILS: Record<string, string> = {
  unhealthy: "Lambda reports a problem with this machine. It may still cost money.",
  preempted: "Lambda took this machine back. Check on Lambda's page that it no longer costs money.",
};

export class LambdaProvider implements CloudProvider {
  readonly cloud = "lambda" as const;
  readonly endsItself = false;
  readonly capsSpend = false;
  readonly pinsHostKey = true;
  readonly stoppedHourlyUsd = 0;
  private readonly http: ProviderHttp;

  constructor(deps: ProviderDeps) {
    this.http = new ProviderHttp({
      ...deps,
      cloud: "lambda",
      origin: "https://cloud.lambda.com",
      authorize: (key) => ({ Authorization: `Bearer ${key}` }),
      gapMs: GAP_MS,
      explain: explainError,
    });
  }

  async verify(signal?: AbortSignal): Promise<void> {
    await this.http.call({ method: "GET", path: `${API}/instances`, signal });
  }

  async offers(signal?: AbortSignal): Promise<StudioOffer[]> {
    const { data } = this.read(
      typesAnswer,
      await this.http.call({ method: "GET", path: `${API}/instance-types`, signal }),
    );
    const offers: StudioOffer[] = [];
    for (const { instance_type: type, regions_with_capacity_available: regions } of Object.values(
      data,
    )) {
      // Blender's Python module has no build for arm64 Linux.
      if (type.architecture !== "x86_64" || type.specs.gpus < 1) continue;
      const model = plainText(type.gpu_description.replace(/\s*\(.*$/, ""));
      const base = {
        cloud: this.cloud,
        title: machineTitle(type.specs.gpus, model),
        gpuModel: model,
        gpuCount: type.specs.gpus,
        vramGb: Number(/(\d+)\s*GB/i.exec(type.gpu_description)?.[1] ?? 0),
        rayTracing: hasRayTracing(model),
        vcpus: type.specs.vcpus,
        memoryGb: type.specs.memory_gib,
        diskGb: type.specs.storage_gib,
        hourlyUsd: type.price_cents_per_hour / 100,
        container: false,
      };
      for (const region of regions) {
        offers.push({
          ...base,
          id: offerId(this.cloud, type.name, region.name),
          region: region.name,
          regionLabel: plainText(region.description) || plainText(region.name),
          available: true,
        });
      }
      if (regions.length === 0) {
        offers.push({
          ...base,
          id: offerId(this.cloud, type.name, "-"),
          region: "",
          regionLabel: "Sold out",
          available: false,
        });
      }
    }
    return offers;
  }

  async findKey(publicKey: string): Promise<CloudSshKey | null> {
    const wanted = keyMaterial(publicKey);
    const same = (await this.keys()).find((key) => keyMaterial(key.public_key) === wanted);
    return same ? { id: same.name, name: plainText(same.name, 80) } : null;
  }

  /** Lambda attaches a disk only while a machine is made, and only in the disk's own region. */
  async accountDisks(signal?: AbortSignal): Promise<CloudDisk[]> {
    const { data } = this.read(
      fileSystems,
      await this.http.call({ method: "GET", path: `${API}/file-systems`, signal }),
    );
    return data.map((disk) => ({
      name: disk.name,
      region: disk.region.name,
      mountPoint: plainText(disk.mount_point, 200),
      inUse: disk.is_in_use === true,
      ...(typeof disk.bytes_used === "number"
        ? { usedGb: Math.round(disk.bytes_used / 1e8) / 10 }
        : {}),
    }));
  }

  private async keys() {
    const body = await this.http.call({ method: "GET", path: `${API}/ssh-keys` });
    return this.read(sshKeys, body).data;
  }

  async prepareKey(publicKey: string): Promise<string> {
    const wanted = keyMaterial(publicKey);
    const data = await this.keys();
    const same = data.find((key) => keyMaterial(key.public_key) === wanted);
    if (same) return same.name;
    // Another computer of the person may have registered its own key under the usual name.
    const name = data.some((key) => key.name === KEY_NAME)
      ? `${KEY_NAME}-${wanted.replace(/[^A-Za-z0-9]/g, "").slice(-8)}`
      : KEY_NAME;
    await this.http.call({
      method: "POST",
      path: `${API}/ssh-keys`,
      body: { name, public_key: publicKey },
    });
    return name;
  }

  async launch(request: LaunchRequest): Promise<{ instanceId: string }> {
    const [type, region] = offerParts(this.cloud, request.offerId, 2);
    const answer = z
      .object({ data: z.object({ instance_ids: z.array(z.string().min(1)).min(1) }) })
      .safeParse(
        await this.http.call({
          method: "POST",
          path: `${API}/instance-operations/launch`,
          timeoutMs: LAUNCH_TIMEOUT_MS,
          body: {
            region_name: region,
            instance_type_name: type,
            ssh_key_names: [request.sshKey],
            name: request.name,
            tags: [{ key: TAG_KEY, value: request.tag }],
            ...(request.disk ? { file_system_names: [request.disk] } : {}),
            ...(request.hostKey ? { user_data: hostKeyUserData(request.hostKey) } : {}),
          },
        }),
      );
    if (!answer.success) throw this.http.unreadable();
    return { instanceId: answer.data.data.instance_ids[0] };
  }

  async list(signal?: AbortSignal): Promise<ProviderInstance[]> {
    // Without paging parameters the answer holds every instance.
    const { data } = this.read(
      z.object({ data: z.array(instance) }),
      await this.http.call({ method: "GET", path: `${API}/instances`, signal }),
    );
    return data.map(toInstance);
  }

  async get(instanceId: string, signal?: AbortSignal): Promise<ProviderInstance | null> {
    try {
      const { data } = this.read(
        z.object({ data: instance }),
        await this.http.call({
          method: "GET",
          path: `${API}/instances/${encodeURIComponent(instanceId)}`,
          signal,
        }),
      );
      return toInstance(data);
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "not_found") return null;
      throw error;
    }
  }

  async terminate(instanceId: string): Promise<void> {
    await this.http.call({
      method: "POST",
      path: `${API}/instance-operations/terminate`,
      body: { instance_ids: [instanceId] },
    });
  }

  private read<T>(schema: z.ZodType<T>, body: unknown): T {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw this.http.unreadable();
    return parsed.data;
  }
}

function toInstance(raw: z.infer<typeof instance>): ProviderInstance {
  const cents = raw.instance_type?.price_cents_per_hour;
  return {
    id: raw.id,
    name: raw.name ?? "",
    labels: (raw.tags ?? []).map((tag) => tag.value),
    phase: PHASES[raw.status] ?? "unclear",
    detail: DETAILS[raw.status],
    address: raw.ip ? { host: raw.ip, port: 22, user: "ubuntu" } : undefined,
    hourlyUsd: cents === undefined ? undefined : cents / 100,
    title: raw.instance_type?.gpu_description
      ? machineTitle(
          raw.instance_type.specs?.gpus ?? 1,
          plainText(raw.instance_type.gpu_description.replace(/\s*\(.*$/, "")),
        )
      : undefined,
    region: raw.region?.name,
    billedFrom: timeOf(raw.first_healthy),
  };
}

export function machineTitle(count: number, model: string): string {
  return `${count} × ${model}`;
}

/** Type and key without the comment, which providers may change. */
export function keyMaterial(publicKey: string): string {
  return publicKey.trim().split(/\s+/).slice(0, 2).join(" ");
}

/**
 * cloud-init installs the host key made here, so the first connection is already checked. Key
 * types that are not listed are not generated then.
 */
export function hostKeyUserData(key: { privateKey: string; publicKey: string }): string {
  const lines = key.privateKey.trim().split(/\r?\n/);
  return [
    "#cloud-config",
    "ssh_deletekeys: true",
    "ssh_keys:",
    "  ed25519_private: |",
    ...lines.map((line) => `    ${line}`),
    `  ed25519_public: ${key.publicKey.trim()}`,
    "",
  ].join("\n");
}

/** Lambda names the reason in `error.code`; its own wording is not passed on. */
function explainError(status: number, body: unknown): ProviderError | undefined {
  const parsed = z.object({ error: z.object({ code: z.string() }) }).safeParse(body);
  if (!parsed.success) {
    // A 404 without Lambda's own error is a gateway speaking, not "this machine is gone".
    return status === 404
      ? new ProviderError("unavailable", "Lambda did not give a clear answer.")
      : undefined;
  }
  const { code } = parsed.data.error;
  if (code === "instance-operations/launch/insufficient-capacity") {
    return new ProviderError("no_capacity", "Lambda has no free machine of this kind right now.");
  }
  if (code === "global/quota-exceeded") {
    return new ProviderError("quota", "Your Lambda account may not rent more machines like this.");
  }
  if (code === "global/account-inactive") {
    return new ProviderError(
      "refused",
      "Your Lambda account is not active. Check the e-mail address and payment on Lambda's page.",
    );
  }
  if (code === "global/invalid-address") {
    return new ProviderError("refused", "Lambda needs a valid billing address in your account.");
  }
  if (code === "global/object-does-not-exist") {
    return new ProviderError("not_found", "Lambda does not know this machine.");
  }
  // "Does not exist, or the caller is not permitted to access it": no proof that it is gone.
  if (code === "global/not-found") {
    return new ProviderError("unavailable", "Lambda did not give a clear answer.", "refused");
  }
  // Failures behind Lambda's front door say nothing about whether a machine was started.
  if (code.startsWith("provider/") || code === "global/internal-error") {
    return new ProviderError("unavailable", "Lambda has a problem right now.");
  }
  return undefined;
}
