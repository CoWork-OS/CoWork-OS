import { describe, expect, it, vi } from "vitest";
import { OpenRouterDecisionProvider } from "../openrouter-provider";
import { DecisionService } from "../decision-service";
import type { DecisionProvider } from "../decision-provider";
import type { JevRequest, JevResponse } from "../types";

const request: JevRequest = {
  state: { untrusted: "bounded task text" },
  questions: {
    ok: { type: "noul", instructions: "Is the bounded state sufficient?" },
  },
};

function response(): JevResponse {
  return {
    model: "jev-test",
    answers: { ok: { type: "noul", noul: 0.9 } },
    usage: { input_tokens: 2, output_tokens: 1 },
  };
}

function fakeProvider(decide: DecisionProvider["decide"]): DecisionProvider {
  return {
    decide,
    testConnection: vi.fn(),
    health: vi.fn(),
  };
}

describe("DecisionService", () => {
  it("returns typed success and records redacted metadata only", async () => {
    const service = new DecisionService({
      provider: fakeProvider(vi.fn(async () => response())),
      cache: { enabled: true },
    });

    const result = await service.decide(request, { purpose: "test", cacheKey: "same" });

    expect(result.status).toBe("success");
    expect(result.response?.answers.ok).toMatchObject({ type: "noul", noul: 0.9 });
    expect(result.stateDigest).toHaveLength(64);
    expect(service.getTelemetry().snapshot()).toMatchObject({
      total: 1,
      byStatus: { success: 1 },
    });
  });

  it("uses the bounded cache without a second provider call", async () => {
    const decide = vi.fn(async () => response());
    const service = new DecisionService({
      provider: fakeProvider(decide),
      cache: { enabled: true, ttlMs: 10_000 },
    });

    await service.decide(request, { cacheKey: "same" });
    const cached = await service.decide(request, { cacheKey: "same" });

    expect(decide).toHaveBeenCalledOnce();
    expect(cached).toMatchObject({ status: "success", fromCache: true, latencyMs: 0 });
  });

  it("enforces call and concurrency budgets", async () => {
    let release!: () => void;
    const pending = new Promise<JevResponse>((resolve) => {
      release = () => resolve(response());
    });
    const service = new DecisionService({
      provider: fakeProvider(vi.fn(async () => pending)),
      maxConcurrent: 1,
      maxCalls: 1,
    });

    const first = service.decide(request);
    const second = await service.decide(request);
    release();
    await first;

    expect(second.status).toBe("budget_exhausted");
    expect(service.getUsage().calls).toBe(1);
  });

  it("opens the circuit after repeated provider failures", async () => {
    const service = new DecisionService({
      provider: fakeProvider(
        vi.fn(async () => {
          throw new Error("offline");
        }),
      ),
      circuitFailureThreshold: 2,
    });

    expect((await service.decide(request)).status).toBe("unavailable");
    expect((await service.decide(request)).status).toBe("unavailable");
    expect((await service.decide(request)).status).toBe("circuit_open");
  });

  it("honors cancellation before making a provider call", async () => {
    const controller = new AbortController();
    controller.abort();
    const decide = vi.fn(async () => response());
    const service = new DecisionService({ provider: fakeProvider(decide) });

    const result = await service.decide(request, { signal: controller.signal });

    expect(result.status).toBe("cancelled");
    expect(decide).not.toHaveBeenCalled();
  });

  it("returns promptly when an in-flight provider ignores cancellation", async () => {
    const controller = new AbortController();
    const pending = new Promise<JevResponse>(() => undefined);
    const service = new DecisionService({
      provider: fakeProvider(vi.fn(async () => pending)),
      timeoutMs: 5_000,
    });

    const resultPromise = service.decide(request, { signal: controller.signal });
    controller.abort();
    await expect(resultPromise).resolves.toMatchObject({
      status: "cancelled",
      reason: "cancelled",
    });
  });
});

describe("team decisions preserve provider blocks", () => {
  it.each([200, 429])(
    "prevents transport and caller retries on a structured HTTP %s block",
    async (status) => {
      const fetchImpl = vi.fn(async () =>
        Response.json({ error: { code: "content_filter", message: "private" } }, { status }),
      );
      const provider = new OpenRouterDecisionProvider({
        apiKey: "local-test",
        fetchImpl,
        retryDelayMs: 0,
      });
      const service = new DecisionService({ provider, maxRetries: 2, circuitFailureThreshold: 1 });
      await expect(service.decide(request, { propagateProviderBlock: true })).rejects.toMatchObject(
        { code: "model_refusal", providerCode: "content_filter" },
      );
      expect(fetchImpl).toHaveBeenCalledOnce();
      expect(service.getUsage()).toEqual({ calls: 1, activeCalls: 0, circuitOpen: false });
      expect(service.getTelemetry().snapshot()).toMatchObject({
        total: 1,
        last: { reason: "model_refusal" },
      });
      expect(JSON.stringify(service.getTelemetry().snapshot())).not.toContain("private");
    },
  );

  it("preserves ordinary unavailable behavior for advisory callers", async () => {
    const decide = vi.fn().mockRejectedValue({ error: { code: "content_filter" } });
    const service = new DecisionService({ provider: fakeProvider(decide) });
    expect(await service.decide(request)).toMatchObject({
      status: "unavailable",
      reason: "provider_error",
    });
    expect(decide).toHaveBeenCalledOnce();
  });
});
