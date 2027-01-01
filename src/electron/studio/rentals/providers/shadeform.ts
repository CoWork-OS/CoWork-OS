/**
 * Shadeform (https://api.shadeform.ai/v1/openapi.json): one key for the machines of many clouds.
 * It deletes a machine by itself at a date or once it has cost a set amount.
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
import { keyMaterial, machineTitle } from "./lambda";
import {
  ProviderError,
  type CloudProvider,
  type CloudSshKey,
  type InstancePhase,
  type LaunchRequest,
  type ProviderInstance,
} from "./types";

const KEY_NAME = "cowork-studio";
const LAUNCH_TIMEOUT_MS = 60_000;
const PAGE = 100;
const MAX_PAGES = 20;

const SELLERS: Record<string, string> = {
  boostrun: "Boost Run",
  crusoe: "Crusoe",
  denvr: "Denvr",
  digitalocean: "DigitalOcean",
  hyperstack: "Hyperstack",
  imwt: "IMWT",
  lambdalabs: "Lambda",
  massedcompute: "Massed Compute",
  scaleway: "Scaleway",
  verda: "Verda",
  vultr: "Vultr",
};

const typesAnswer = z.object({
  instance_types: z.array(
    z.object({
      cloud: z.string(),
      shade_instance_type: z.string(),
      configuration: z.object({
        memory_in_gb: z.number(),
        storage_in_gb: z.number(),
        vcpus: z.number(),
        num_gpus: z.number().int(),
        gpu_type: z.string(),
        vram_per_gpu_in_gb: z.number().nullish(),
        gpu_manufacturer: z.string().nullish(),
      }),
      hourly_price: z.number().nonnegative(),
      deployment_type: z.string(),
      availability: z
        .array(
          z.object({
            region: z.string(),
            available: z.boolean(),
            display_name: z.string().nullish(),
            rental_type: z.string().nullish(),
            hourly_price: z.string().nullish(),
          }),
        )
        .nullish(),
    }),
  ),
});

const instance = z.object({
  id: z.string().min(1),
  name: z.string().nullish(),
  status: z.string(),
  ip: z.string().nullish(),
  ssh_user: z.string().nullish(),
  ssh_port: z.number().int().nullish(),
  hourly_price: z.number().nullish(),
  region: z.string().nullish(),
  configuration: z.object({ num_gpus: z.number(), gpu_type: z.string() }).partial().nullish(),
  created_at: z.string().nullish(),
  active_at: z.string().nullish(),
  deleted_at: z.string().nullish(),
  tags: z.array(z.string()).nullish(),
  auto_delete: z
    .object({ date_threshold: z.string().nullish(), spend_threshold: z.string().nullish() })
    .nullish(),
});

const PHASES: Record<string, InstancePhase> = {
  creating: "pending",
  pending_provider: "pending",
  pending: "pending",
  active: "active",
  deleting: "ending",
  deleted: "gone",
  error: "broken",
};

export class ShadeformProvider implements CloudProvider {
  readonly cloud = "shadeform" as const;
  readonly endsItself = true;
  readonly capsSpend = true;
  readonly pinsHostKey = false;
  readonly stoppedHourlyUsd = 0;
  private readonly http: ProviderHttp;

  constructor(deps: ProviderDeps) {
    this.http = new ProviderHttp({
      ...deps,
      cloud: "shadeform",
      origin: "https://api.shadeform.ai",
      authorize: (key) => ({ "X-API-KEY": key }),
    });
  }

  async verify(signal?: AbortSignal): Promise<void> {
    await this.http.call({
      method: "GET",
      path: "/v1/instances",
      query: { limit: "1" },
      signal,
    });
  }

  async offers(signal?: AbortSignal): Promise<StudioOffer[]> {
    const { instance_types: types } = this.read(
      typesAnswer,
      await this.http.call({
        method: "GET",
        path: "/v1/instances/types",
        query: { shade_cloud: "true" },
        signal,
      }),
    );
    const offers: StudioOffer[] = [];
    for (const type of types) {
      const { configuration: hardware } = type;
      const maker = hardware.gpu_manufacturer?.toLowerCase() ?? "nvidia";
      // Containers of other clouds are left out: how one signs in to them differs from each to
      // each. The arm64 machines have no field of their own, only the card's name tells.
      if (
        hardware.num_gpus < 1 ||
        maker !== "nvidia" ||
        !["vm", "baremetal"].includes(type.deployment_type) ||
        /^(GH|GB)\d/i.test(hardware.gpu_type)
      ) {
        continue;
      }
      const model = plainText(hardware.gpu_type.replace(/_/g, " "));
      for (const place of type.availability ?? []) {
        // A spot machine can be taken away in the middle of a render.
        if ((place.rental_type ?? "on_demand") !== "on_demand") continue;
        offers.push({
          id: offerId(this.cloud, type.cloud, type.shade_instance_type, place.region),
          cloud: this.cloud,
          title: machineTitle(hardware.num_gpus, model),
          gpuModel: model,
          gpuCount: hardware.num_gpus,
          vramGb: hardware.vram_per_gpu_in_gb ?? 0,
          rayTracing: hasRayTracing(model),
          vcpus: hardware.vcpus,
          memoryGb: hardware.memory_in_gb,
          diskGb: hardware.storage_in_gb,
          region: place.region,
          regionLabel: plainText(place.display_name ?? "") || plainText(place.region),
          hourlyUsd: regionalPrice(type.hourly_price, place.hourly_price),
          available: place.available,
          container: false,
          soldBy: SELLERS[type.cloud] ?? plainText(type.cloud, 40),
        });
      }
    }
    return offers;
  }

  async findKey(publicKey: string): Promise<CloudSshKey | null> {
    const wanted = keyMaterial(publicKey);
    const { ssh_keys: keys } = this.read(
      z.object({
        ssh_keys: z
          .array(z.object({ id: z.string(), name: z.string().nullish(), public_key: z.string() }))
          .nullable(),
      }),
      await this.http.call({ method: "GET", path: "/v1/sshkeys" }),
    );
    const same = keys?.find((key) => keyMaterial(key.public_key) === wanted);
    if (!same) return null;
    return { id: same.id, ...(same.name ? { name: plainText(same.name, 80) } : {}) };
  }

  async prepareKey(publicKey: string): Promise<string> {
    const same = await this.findKey(publicKey);
    if (same) return same.id;
    const added = this.read(
      z.object({ id: z.string().min(1) }),
      await this.http.call({
        method: "POST",
        path: "/v1/sshkeys/add",
        body: { name: KEY_NAME, public_key: publicKey },
      }),
    );
    return added.id;
  }

  async launch(request: LaunchRequest): Promise<{ instanceId: string }> {
    const [cloud, type, region] = offerParts(this.cloud, request.offerId, 3);
    const answer = z.object({ id: z.string().min(1) }).safeParse(
      await this.http.call({
        method: "POST",
        path: "/v1/instances/create",
        timeoutMs: LAUNCH_TIMEOUT_MS,
        body: {
          cloud,
          region,
          shade_instance_type: type,
          shade_cloud: true,
          name: request.name,
          ssh_key_id: request.sshKey,
          tags: [request.tag],
          auto_delete: autoDelete(request),
        },
      }),
    );
    if (!answer.success) throw this.http.unreadable();
    return { instanceId: answer.data.id };
  }

  async list(signal?: AbortSignal): Promise<ProviderInstance[]> {
    const found = new Map<string, ProviderInstance>();
    for (let page = 0; page < MAX_PAGES; page++) {
      const answer = this.read(
        z.object({ instances: z.array(instance).nullable(), total: z.number().nullish() }),
        await this.http.call({
          method: "GET",
          path: "/v1/instances",
          query: { limit: String(PAGE), offset: String(page * PAGE) },
          signal,
        }),
      );
      const items = answer.instances ?? [];
      for (const item of items) found.set(item.id, toInstance(item));
      if (items.length < PAGE) return [...found.values()];
    }
    throw this.http.unreadable();
  }

  async get(instanceId: string, signal?: AbortSignal): Promise<ProviderInstance | null> {
    try {
      return toInstance(
        this.read(
          instance,
          await this.http.call({
            method: "GET",
            path: `/v1/instances/${encodeURIComponent(instanceId)}/info`,
            signal,
          }),
        ),
      );
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "not_found") return null;
      throw error;
    }
  }

  async terminate(instanceId: string): Promise<void> {
    try {
      await this.http.call({
        method: "POST",
        path: `/v1/instances/${encodeURIComponent(instanceId)}/delete`,
      });
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "conflict") {
        throw new ProviderError(
          "conflict",
          "Shadeform can't end a machine while it is being set up. CoWork OS keeps trying.",
        );
      }
      throw error;
    }
  }

  async setEnd(instanceId: string, plan: { endsAt: number; capUsd: number }): Promise<void> {
    await this.http.call({
      method: "POST",
      path: `/v1/instances/${encodeURIComponent(instanceId)}/update`,
      body: { auto_delete: autoDelete(plan) },
    });
  }

  private read<T>(schema: z.ZodType<T>, body: unknown): T {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw this.http.unreadable();
    return parsed.data;
  }
}

function autoDelete(plan: { endsAt: number; capUsd: number }) {
  return {
    date_threshold: new Date(plan.endsAt).toISOString(),
    spend_threshold: plan.capUsd.toFixed(2),
  };
}

function usdOf(value: string | null | undefined): number | null {
  const usd = value ? Number(value.replace(/^\$/, "")) : Number.NaN;
  return Number.isFinite(usd) ? usd : null;
}

function toInstance(raw: z.infer<typeof instance>): ProviderInstance {
  const phase = PHASES[raw.status] ?? "unclear";
  return {
    id: raw.id,
    name: raw.name ?? "",
    labels: raw.tags ?? [],
    phase,
    detail:
      phase === "broken"
        ? "Shadeform could not set this machine up. End it and take another one."
        : undefined,
    address: raw.ip
      ? { host: raw.ip, port: raw.ssh_port ?? 22, user: raw.ssh_user || "shadeform" }
      : undefined,
    hourlyUsd: raw.hourly_price == null ? undefined : raw.hourly_price / 100,
    title: raw.configuration?.gpu_type
      ? machineTitle(
          raw.configuration.num_gpus ?? 1,
          plainText(raw.configuration.gpu_type.replace(/_/g, " ")),
        )
      : undefined,
    region: raw.region ?? undefined,
    createdAt: timeOf(raw.created_at),
    billedFrom: timeOf(raw.active_at),
    endedAt: timeOf(raw.deleted_at),
    endsAt: timeOf(raw.auto_delete?.date_threshold) ?? null,
    capUsd: usdOf(raw.auto_delete?.spend_threshold),
  };
}

/**
 * A region can have its own price, as text whose unit the API description leaves open. The
 * reading closer to the type's price, which is in cents, is the right one.
 */
export function regionalPrice(typeCents: number, regional: string | null | undefined): number {
  const value = Number(regional);
  if (!regional || !Number.isFinite(value) || value <= 0 || typeCents <= 0) return typeCents / 100;
  const distance = (cents: number) => Math.abs(Math.log(cents / typeCents));
  return (distance(value) <= distance(value * 100) ? value : value * 100) / 100;
}
