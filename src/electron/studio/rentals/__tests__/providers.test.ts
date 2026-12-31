import { describe, expect, it, vi } from "vitest";
import { hasRayTracing, type ProviderDeps } from "../providers/http";
import { LambdaProvider } from "../providers/lambda";
import { RunpodProvider } from "../providers/runpod";
import { regionalPrice, ShadeformProvider } from "../providers/shadeform";
import { ProviderError } from "../providers/types";
import { asFetch, fakePublicKey, json, T0, type SentRequest } from "./fakes";

const KEY = "sk-very-secret-key";

/** Answers by "METHOD /path"; everything sent is kept. */
function setup(routes: Record<string, unknown | ((request: SentRequest) => unknown)>) {
  const sent: SentRequest[] = [];
  const pause = vi.fn(async () => undefined);
  const deps: ProviderDeps = {
    key: () => KEY,
    now: () => T0,
    pause,
    fetch: asFetch(async (request) => {
      sent.push(request);
      const route = routes[`${request.method} ${request.url.pathname}`];
      if (route === undefined) throw new Error(`unexpected ${request.url.pathname}`);
      const answer = typeof route === "function" ? await route(request) : route;
      return answer instanceof Response ? answer : json(answer);
    }),
  };
  return { deps, sent, pause };
}

const launchRequest = {
  offerId: "",
  name: "Render-box-cowork-1234abcd-567",
  tag: "cowork-1234abcd-567",
  sshKey: "key-ref",
  endsAt: Date.UTC(2026, 11, 31, 23, 59),
  capUsd: 25,
};

async function failure(work: Promise<unknown>): Promise<ProviderError> {
  const error = await work.then(
    () => undefined,
    (reason) => reason,
  );
  expect(error).toBeInstanceOf(ProviderError);
  return error as ProviderError;
}

describe("every request", () => {
  const instances = "GET /api/v1/instances";

  it("carries the key in its header only, and follows no redirect", async () => {
    const fetch = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "https://evil.test" } }),
    );
    const provider = new LambdaProvider({ ...setup({}).deps, fetch });
    const error = await failure(provider.list());
    expect(error.outcome).toBe("unknown");
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://cloud.lambda.com/api/v1/instances");
    expect(init.redirect).toBe("manual");
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${KEY}` });
  });

  it("never puts the key or the answer into an error", async () => {
    for (const answer of [
      () => new Response(`echo ${KEY}`, { status: 500 }),
      () => new Response(`{"broken ${KEY}`, { status: 200 }),
      () => json({ error: { code: "global/x", message: KEY } }, 418),
      () => {
        throw new TypeError(`connect failed with ${KEY}`);
      },
    ]) {
      const error = await failure(new LambdaProvider(setup({ [instances]: answer }).deps).list());
      expect(`${error.message} ${error.stack} ${String(error.cause)}`).not.toContain(KEY);
    }
  });

  it("gives up on a silent server and on an endless answer", async () => {
    vi.useFakeTimers();
    try {
      const silent = new LambdaProvider(
        setup({ [instances]: () => new Promise(() => undefined) }).deps,
      );
      const waiting = failure(silent.list());
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await waiting).kind).toBe("unavailable");
    } finally {
      vi.useRealTimers();
    }
    const endless = () =>
      new Response(
        new ReadableStream({ pull: (stream) => stream.enqueue(new Uint8Array(1024 * 1024)) }),
      );
    const error = await failure(new LambdaProvider(setup({ [instances]: endless }).deps).list());
    expect(error.kind).toBe("unavailable");
  });

  it("repeats a reading after the time the provider names, but never a launch", async () => {
    let calls = 0;
    const limited = () =>
      ++calls === 1 ? json({}, 429, { "retry-after": "3" }) : json({ data: [], page_token: null });
    const { deps, pause } = setup({
      [instances]: limited,
      "POST /api/v1/instance-operations/launch": () => json({}, 429, { "retry-after": "3" }),
    });
    const provider = new LambdaProvider(deps);
    expect(await provider.list()).toEqual([]);
    expect(pause).toHaveBeenCalledWith(3_000);

    const { deps: other, sent } = setup({
      "POST /api/v1/instance-operations/launch": () => json({}, 429, { "retry-after": "3" }),
    });
    const error = await failure(
      new LambdaProvider(other).launch({ ...launchRequest, offerId: "lambda/a/b" }),
    );
    expect(error).toMatchObject({ kind: "rate_limited", outcome: "refused" });
    expect(sent).toHaveLength(1);
  });
});

describe("Lambda", () => {
  const type = {
    name: "gpu_8x_example",
    description: "8x Example GPU (40 GB SXM4)",
    gpu_description: "A100 (40 GB SXM4)",
    price_cents_per_hour: 1592,
    specs: { vcpus: 124, memory_gib: 1800, storage_gib: 6144, gpus: 8 },
    architecture: "x86_64",
  };

  it("offers each region with a free machine, and leaves arm64 out", async () => {
    const { deps } = setup({
      "GET /api/v1/instance-types": {
        data: {
          gpu_8x_example: {
            instance_type: type,
            regions_with_capacity_available: [
              { name: "us-west-1", description: "California, USA" },
              { name: "us-east-1", description: "Virginia, USA" },
            ],
          },
          gpu_1x_a6000: {
            instance_type: { ...type, name: "gpu_1x_a6000", gpu_description: "RTX A6000 (48 GB)" },
            regions_with_capacity_available: [],
          },
          gpu_1x_gh200: {
            instance_type: { ...type, name: "gpu_1x_gh200", architecture: "arm64" },
            regions_with_capacity_available: [{ name: "us-east-3", description: "DC" }],
          },
        },
      },
    });
    const offers = await new LambdaProvider(deps).offers();
    expect(offers).toHaveLength(3);
    expect(offers[0]).toEqual({
      id: "lambda/gpu_8x_example/us-west-1",
      cloud: "lambda",
      title: "8 × A100",
      gpuModel: "A100",
      gpuCount: 8,
      vramGb: 40,
      rayTracing: false,
      vcpus: 124,
      memoryGb: 1800,
      diskGb: 6144,
      region: "us-west-1",
      regionLabel: "California, USA",
      hourlyUsd: 15.92,
      available: true,
      container: false,
    });
    expect(offers[2]).toMatchObject({
      rayTracing: true,
      available: false,
      regionLabel: "Sold out",
    });
  });

  it("uses its key again under whatever name, and never replaces another one", async () => {
    const ours = fakePublicKey(1);
    const keys = (data: unknown[]) => ({
      "GET /api/v1/ssh-keys": { data },
      "POST /api/v1/ssh-keys": (request: SentRequest) => ({ data: { id: "1", ...request.body } }),
    });
    const known = setup(keys([{ id: "1", name: "laptop", public_key: `${ours} noname` }]));
    expect(await new LambdaProvider(known.deps).prepareKey(`${ours} cowork-studio`)).toBe("laptop");
    expect(known.sent).toHaveLength(1);

    const taken = setup(keys([{ id: "1", name: "cowork-studio", public_key: fakePublicKey(2) }]));
    const name = await new LambdaProvider(taken.deps).prepareKey(ours);
    expect(name).toMatch(/^cowork-studio-[A-Za-z0-9]{8}$/);
    expect(taken.sent[1].body).toEqual({ name, public_key: ours });
  });

  it.each([
    [400, "instance-operations/launch/insufficient-capacity", "no_capacity", "refused"],
    [400, "global/quota-exceeded", "quota", "refused"],
    [401, "global/invalid-api-key", "auth", "refused"],
    [400, "provider/internal-unknown", "unavailable", "unknown"],
    [500, "global/internal-error", "unavailable", "unknown"],
  ])("reads the launch error %s %s", async (status, code, kind, outcome) => {
    const { deps } = setup({
      "POST /api/v1/instance-operations/launch": () =>
        json({ error: { code, message: "" } }, status),
    });
    const launch = new LambdaProvider(deps).launch({ ...launchRequest, offerId: "lambda/a/b" });
    expect(await failure(launch)).toMatchObject({ kind, outcome });
  });

  it("treats a launch answer without an id as unknown", async () => {
    const { deps } = setup({
      "POST /api/v1/instance-operations/launch": { data: { instance_ids: [] } },
    });
    const launch = new LambdaProvider(deps).launch({ ...launchRequest, offerId: "lambda/a/b" });
    expect((await failure(launch)).outcome).toBe("unknown");
  });
});

describe("a machine Lambda does not show", () => {
  it.each([
    ["global/object-does-not-exist", "is gone", true],
    ["global/not-found", "may only be out of reach for this key", false],
  ])("%s: it %s", async (code, _, gone) => {
    const { deps } = setup({
      "GET /api/v1/instances/i-1": () => json({ error: { code, message: "" } }, 404),
    });
    const asked = new LambdaProvider(deps).get("i-1");
    if (gone) expect(await asked).toBeNull();
    else expect(await failure(asked)).toMatchObject({ kind: "unavailable" });
  });
});

describe("Shadeform", () => {
  const type = {
    cloud: "hyperstack",
    shade_instance_type: "A6000",
    cloud_instance_type: "n3-RTX-A6000x1",
    configuration: {
      memory_in_gb: 58,
      storage_in_gb: 100,
      vcpus: 28,
      num_gpus: 1,
      gpu_type: "A6000",
      interconnect: "pcie",
      nvlink: false,
      os_options: ["ubuntu22.04_cuda12.8_shade_os"],
      vram_per_gpu_in_gb: 48,
      gpu_manufacturer: "nvidia",
    },
    hourly_price: 50,
    availability: [
      {
        region: "montreal-canada-2",
        available: true,
        display_name: "CA, Montreal",
        rental_type: "on_demand",
      },
      { region: "oslo-norway-1", available: true, display_name: "NO, Oslo", rental_type: "spot" },
    ],
    boot_time: { min_boot_in_sec: 300, max_boot_in_sec: 480 },
    deployment_type: "vm",
    flex_vm: false,
  };
  const instance = {
    id: "5f1c",
    name: "x",
    status: "active",
    ip: "203.0.113.7",
    ssh_user: "shadeform",
    ssh_port: 2222,
    hourly_price: 210,
    region: "canada-1",
    created_at: "2026-08-29T09:10:01.000Z",
    active_at: "2026-08-29T09:12:33.001Z",
    deleted_at: null,
    tags: ["cowork-1234abcd-567"],
    auto_delete: { date_threshold: "2026-12-31T23:59:00Z", spend_threshold: "25.00" },
  };

  it("offers whole on-demand machines with NVIDIA cards and names the seller", async () => {
    const other = (change: object, hardware: object = {}) => ({
      ...type,
      ...change,
      configuration: { ...type.configuration, ...hardware },
    });
    const { deps, sent } = setup({
      "GET /v1/instances/types": {
        instance_types: [
          type,
          other({ deployment_type: "container" }),
          other({}, { gpu_manufacturer: "amd", gpu_type: "MI300X" }),
          other({}, { gpu_type: "GH200" }),
          other({ availability: null }),
        ],
      },
    });
    expect(await new ShadeformProvider(deps).offers()).toEqual([
      expect.objectContaining({
        id: "shadeform/hyperstack/A6000/montreal-canada-2",
        title: "1 × A6000",
        hourlyUsd: 0.5,
        rayTracing: true,
        soldBy: "Hyperstack",
        regionLabel: "CA, Montreal",
      }),
    ]);
    expect(sent[0].headers["X-API-KEY"]).toBe(KEY);
  });

  it("asks for a machine that Shadeform deletes by itself", async () => {
    const { deps, sent } = setup({
      "POST /v1/instances/create": { id: "5f1c", status: "creating" },
      "POST /v1/instances/5f1c/update": () => new Response(null, { status: 200 }),
    });
    const provider = new ShadeformProvider(deps);
    const offerId = "shadeform/hyperstack/A6000/montreal-canada-2";
    expect(await provider.launch({ ...launchRequest, offerId })).toEqual({ instanceId: "5f1c" });
    const auto_delete = { date_threshold: "2026-12-31T23:59:00.000Z", spend_threshold: "25.00" };
    expect(sent[0].body).toEqual({
      cloud: "hyperstack",
      region: "montreal-canada-2",
      shade_instance_type: "A6000",
      shade_cloud: true,
      name: launchRequest.name,
      ssh_key_id: "key-ref",
      tags: [launchRequest.tag],
      auto_delete,
    });
    expect(launchRequest.name).toMatch(/^[A-Za-z0-9_-]{1,50}$/);
    await provider.setEnd("5f1c", launchRequest);
    expect(sent[1].body).toEqual({ auto_delete });
  });

  it("reads every page and every state", async () => {
    const page = Array.from({ length: 100 }, (_, index) => ({ ...instance, id: `p${index}` }));
    const { deps } = setup({
      "GET /v1/instances": (request: SentRequest) => ({
        instances: request.url.searchParams.get("offset") === "0" ? page : [instance],
        total: 101,
      }),
      "GET /v1/instances/5f1c/info": { ...instance, status: "a-new-word" },
      "GET /v1/instances/none/info": () => new Response("No such instance", { status: 404 }),
      "POST /v1/instances/5f1c/delete": () => json({ error: "x", error_code: "y" }, 409),
    });
    const provider = new ShadeformProvider(deps);
    const all = await provider.list();
    expect(all).toHaveLength(101);
    expect(all.at(-1)).toMatchObject({
      phase: "active",
      labels: ["cowork-1234abcd-567"],
      address: { host: "203.0.113.7", port: 2222, user: "shadeform" },
      hourlyUsd: 2.1,
      billedFrom: Date.parse("2026-08-29T09:12:33.001Z"),
      endsAt: Date.parse("2026-12-31T23:59:00Z"),
      capUsd: 25,
    });
    expect((await provider.get("5f1c"))?.phase).toBe("unclear");
    expect(await provider.get("none")).toBeNull();
    expect((await failure(provider.terminate("5f1c"))).message).toContain("keeps trying");
  });

  it("reads a region's price in cents or dollars", () => {
    expect(regionalPrice(210, undefined)).toBe(2.1);
    expect(regionalPrice(210, "230")).toBe(2.3);
    expect(regionalPrice(210, "2.30")).toBe(2.3);
    expect(regionalPrice(210, "free")).toBe(2.1);
  });
});

describe("Runpod", () => {
  const gpu = {
    id: "NVIDIA GeForce RTX 4090",
    name: "RTX 4090",
    pool: "ADA_24",
    manufacturer: "NVIDIA",
    memory: 24,
    secure: true,
    community: true,
    price: { secure: 0.44, community: 0.31, serverless: 1.1 },
    maxCount: { secure: 2, community: 4 },
    availability: "HIGH",
  };

  it("adds the disks to the price of all cards", async () => {
    const { deps, sent } = setup({
      "GET /v2/catalog/gpus": (request: SentRequest) => ({
        gpus: [
          { ...gpu, availability: request.url.searchParams.get("count") === "2" ? "NONE" : "LOW" },
          { ...gpu, id: "AMD Instinct MI300X", manufacturer: "AMD" },
        ],
      }),
      "GET /v2/catalog/datacenters": {
        dataCenters: [
          {
            id: "US-KS-2",
            podDiskPrice: {
              containerDiskPerGbMonth: 0.73,
              volumeDiskRunningPerGbMonth: 0.73,
              volumeDiskStoppedPerGbMonth: 1.46,
            },
          },
        ],
      },
    });
    const provider = new RunpodProvider(deps);
    const offers = await provider.offers();
    expect(offers.map((offer) => [offer.gpuCount, offer.hourlyUsd, offer.available])).toEqual([
      [1, 0.6, true],
      [2, 1.04, false],
    ]);
    expect(provider.stoppedHourlyUsd).toBe(0.2);
    const query = sent.find((one) => one.url.pathname.endsWith("gpus"))?.url.searchParams;
    expect(Object.fromEntries(query ?? [])).toEqual({
      include: "AVAILABILITY",
      product: "POD",
      count: "1",
      cloud: "SECURE",
      minCudaVersion: "12.9",
    });
  });

  it("asks for a pod with SSH, graphics and a time to stop", async () => {
    const { deps, sent } = setup({
      "POST /v2/pods": () => json({ id: "pod_abc123", status: "PROVISIONING" }, 201),
      "PATCH /v2/pods/pod_abc123": { id: "pod_abc123" },
      "DELETE /v2/pods/pod_abc123": () => new Response(null, { status: 204 }),
    });
    const provider = new RunpodProvider(deps);
    const answer = await provider.launch({
      ...launchRequest,
      sshKey: "ssh-ed25519 AAAA cowork-studio",
      offerId: `runpod/${encodeURIComponent(gpu.id)}/2`,
    });
    expect(answer).toEqual({ instanceId: "pod_abc123" });
    expect(sent[0].headers["Idempotency-Key"]).toBe(launchRequest.tag);
    expect(sent[0].body).toEqual({
      name: launchRequest.name,
      image: expect.stringContaining("runpod/pytorch:"),
      cloud: "SECURE",
      gpu: { id: gpu.id, count: 2, minCudaVersion: "12.9" },
      disk: 60,
      mounts: { persistent: { size: 100, path: "/workspace" } },
      ports: ["22/tcp"],
      env: {
        PUBLIC_KEY: "ssh-ed25519 AAAA cowork-studio",
        NVIDIA_DRIVER_CAPABILITIES: "all",
      },
      startSsh: true,
      stopAt: "2026-12-31T23:59:00.000Z",
    });
    await provider.setEnd("pod_abc123", launchRequest);
    expect(sent[1].body).toEqual({ stopAt: "2026-12-31T23:59:00.000Z" });
    await provider.terminate("pod_abc123");
  });

  it("walks all pages, and believes only Runpod's own 404", async () => {
    const pod = { id: "a", name: "x", status: "EXITED", cost: 0.44, stopAt: null };
    const { deps } = setup({
      "GET /v2/pods": (request: SentRequest) =>
        request.url.searchParams.get("cursor") === "next"
          ? { pods: [{ ...pod, id: "b" }], pagination: { nextCursor: null, hasNextPage: false } }
          : { pods: [pod], pagination: { nextCursor: "next", hasNextPage: true } },
      "GET /v2/pods/gone": () =>
        json({ title: "Not Found", status: 404, detail: "pod not found" }, 404),
      "GET /v2/pods/proxy": () => new Response("nothing here", { status: 404 }),
    });
    const provider = new RunpodProvider(deps);
    const pods = await provider.list();
    expect(pods.map((one) => [one.id, one.phase, one.endsAt])).toEqual([
      ["a", "stopped", null],
      ["b", "stopped", null],
    ]);
    expect(await provider.get("gone")).toBeNull();
    expect((await failure(provider.get("proxy"))).kind).toBe("unavailable");
  });
});

describe("ray tracing cores", () => {
  it.each([
    ["RTX A6000", true],
    ["RTX4090", true],
    ["NVIDIA RTX PRO 6000 Blackwell", true],
    ["L40S", true],
    ["A40", true],
    ["A10", true],
    ["A100 80G", false],
    ["H100_sxm5", false],
    ["H200", false],
    ["B200", false],
    ["A16", null],
  ])("%s: %s", (model, expected) => {
    expect(hasRayTracing(model)).toBe(expected);
  });
});
