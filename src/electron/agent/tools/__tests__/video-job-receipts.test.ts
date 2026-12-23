import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VideoTools } from "../video-tools";
import { LLMProviderFactory } from "../../llm/provider-factory";
import { testToolAttemptStore } from "../../__tests__/helpers/tool-attempt-store";
import { ToolAttemptTracker } from "../../runtime/tool-attempts";
import { isMutatingTool } from "../../tool-policy-engine";
import { resolveToolEffect } from "../../runtime/tool-effect";
import type { VideoProvider } from "../../skills/video-generator";
import * as pinnedTransport from "../../../security/pinned-fetch";

const jobId = "video-123";
const provider = "openai-compatible";
const prompt = "A sailboat at dusk";
const now = { provider, jobId, filename: "exports/team" } as const;
const bytes = Uint8Array.from([
  0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 105, 115, 111, 109,
]);
const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const fetchMock = vi.fn();
let dir = "";

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "video-receipt-")));
  vi.spyOn(LLMProviderFactory, "loadSettings").mockReturnValue({
    gemini: { apiKey: "fake" },
    videoGeneration: {
      defaultProvider: provider,
      openaiCompatible: { apiKey: "fake", baseUrl: "https://video.example.com/v1", model: "test" },
      vertex: { projectId: "test", location: "europe-west1", accessToken: "fake" },
      kling: { apiKey: "fake" },
    },
  } as never);
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(pinnedTransport, "pinnedFetch").mockImplementation(fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
  fs.rmSync(dir, { recursive: true, force: true });
});

function scenario() {
  const store = testToolAttemptStore();
  const jobs = new Map<string, string>();
  store.bindJob = async (id, _task, _run, _tool, key) => {
    if (jobs.has(key)) return false;
    jobs.set(key, id);
    return true;
  };
  store.hasPendingJob = async (_task, _run, _tool, key) => jobs.has(key);
  store.settleJob = async (_task, _run, _tool, key, verdict) => {
    const attempt = jobs.get(key);
    if (!attempt) return false;
    await store.finish(attempt, verdict, Date.now(), "job_receipt");
    jobs.delete(key);
    return true;
  };
  const tracker = new ToolAttemptTracker(store, "task", "run");
  vi.spyOn(tracker, "settleJob");
  const daemon = { logEvent: vi.fn() };
  const workspace = {
    id: "ws",
    path: dir,
    permissions: { network: true, write: true, read: true },
  };
  const tools = new VideoTools(workspace as never, daemon as never, "task", () => tracker);
  const submit = async (owner: VideoProvider = provider, id = jobId) => {
    const data =
      owner === "kling"
        ? { data: { task_id: id } }
        : owner === "openai-compatible"
          ? { id, status: "queued" }
          : { name: id, done: false };
    fetchMock.mockResolvedValueOnce(json(data));
    return tracker.dispatch(
      "generate_video",
      { provider: owner, prompt },
      {},
      async (runtime) =>
        tools.generateVideo({ provider: owner, prompt }, runtime.toolAttempt as never),
      (value) => value,
    );
  };
  const destination = path.join(dir, "exports", "team.mp4");
  const complete = () =>
    fetchMock
      .mockResolvedValueOnce(json({ id: jobId, status: "completed" }))
      .mockResolvedValueOnce(new Response(bytes));
  return { tools, store, tracker, daemon, submit, destination, complete, workspace };
}

describe("video job receipts", () => {
  it("blocks publishing in read-only modes and records only actual writes", () => {
    expect(isMutatingTool("get_video_generation_job")).toBe(true);
    expect(isMutatingTool("cancel_video_generation_job")).toBe(true);
    expect(resolveToolEffect("get_video_generation_job")).toBe("read");
  });

  it("closes only the original request, after a durable file write and exact receipt", async () => {
    const { submit, store, tracker, tools, complete, destination, daemon } = scenario();
    const queued = await submit();
    expect(queued).toMatchObject({
      success: false,
      status: "queued",
      pending: true,
      jobId,
      provider,
    });
    const [submission] = [...store.rows.values()];
    expect(submission).toMatchObject({
      toolName: "generate_video",
      status: "unknown",
      reason: "awaiting_receipt",
    });
    fetchMock.mockResolvedValueOnce(json({ id: jobId, status: "running" }));
    expect(await tools.getVideoGenerationJob(now)).toMatchObject({ status: "running" });
    expect(tracker.settleJob).not.toHaveBeenCalled();
    complete();
    const receipt = await tools.getVideoGenerationJob(now);
    expect(receipt).toMatchObject({
      provider,
      jobId,
      status: "succeeded",
      outputPaths: [destination],
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(JSON.stringify(receipt)).not.toContain("Buffer");
    expect(fs.readFileSync(destination)).toEqual(Buffer.from(bytes));
    expect([...store.rows.values()]).toMatchObject([
      { id: submission.id, toolName: "generate_video", status: "completed" },
      { toolName: "write_file", target: destination, status: "completed" },
    ]);
    expect(tracker.settleJob).toHaveBeenCalledWith(provider, jobId, "completed");
    expect(daemon.logEvent).toHaveBeenCalledWith(
      "task",
      "file_created",
      expect.objectContaining({ path: destination }),
    );
    expect(await tools.getVideoGenerationJob(now)).toMatchObject({ status: "failed" });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("prevents publication if nested intent persistence fails", async () => {
    const { submit, store, tracker, tools, complete, destination, daemon } = scenario();
    await submit();
    complete();
    vi.spyOn(store, "begin").mockRejectedValueOnce(new Error("storage offline"));
    await expect(tools.getVideoGenerationJob(now)).rejects.toThrow("not dispatched");
    expect(fs.existsSync(path.dirname(destination))).toBe(false);
    expect(tracker.settleJob).not.toHaveBeenCalled();
    expect(daemon.logEvent).not.toHaveBeenCalledWith("task", "file_created", expect.anything());
  });

  it("applies the workspace domain policy on redirects and omits the signed URL from the result", async () => {
    const { submit, tracker, tools, destination, workspace } = scenario();
    Object.assign(workspace.permissions, {
      accessDomainRules: [{ pattern: "blocked.example.com", access: "deny" }],
    });
    await submit();
    fetchMock
      .mockResolvedValueOnce(
        json({ id: jobId, status: "completed", url: "https://cdn.example.com/clip.mp4" }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { Location: "https://blocked.example.com/clip?signature=private" },
        }),
      );
    const receipt = await tools.getVideoGenerationJob(now);
    expect(receipt).toMatchObject({
      status: "failed",
      error: expect.stringMatching(/policy|denied/i),
    });
    expect(JSON.stringify(receipt)).not.toContain("private");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][1].redirect).toBe("manual");
    expect(tracker.settleJob).not.toHaveBeenCalled();
    expect(fs.existsSync(destination)).toBe(false);
  });

  it("drops the provider credential before following a cross-origin download redirect", async () => {
    const { submit, tools, destination } = scenario();
    await submit();
    fetchMock
      .mockResolvedValueOnce(json({ id: jobId, status: "completed" }))
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { Location: "https://cdn.example.com/clip" } }),
      )
      .mockResolvedValueOnce(new Response(bytes));
    expect(await tools.getVideoGenerationJob(now)).toMatchObject({
      status: "succeeded",
      outputPaths: [destination],
    });
    expect(new Headers(fetchMock.mock.calls[2][1].headers).get("authorization")).toBe(
      "Bearer fake",
    );
    expect(new Headers(fetchMock.mock.calls[3][1].headers).has("authorization")).toBe(false);
  });

  it("prevents submission if no recorded generate attempt is active", async () => {
    const { tools } = scenario();
    await expect(tools.generateVideo({ prompt, provider })).rejects.toThrow("not dispatched");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("holds the original request open after losing the provider acknowledgement", async () => {
    const { store, submit } = scenario();
    store.bindJob = async () => false;
    await expect(submit()).rejects.toMatchObject({ outcome: "unknown" });
    expect([...store.rows.values()]).toMatchObject([
      { toolName: "generate_video", status: "unknown" },
    ]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not claim publication when storage fails after the file reaches disk", async () => {
    const { submit, store, tracker, tools, complete, destination, daemon } = scenario();
    await submit();
    complete();
    vi.spyOn(store, "finish").mockRejectedValueOnce(new Error("storage offline"));
    await expect(tools.getVideoGenerationJob(now)).rejects.toMatchObject({ outcome: "unknown" });
    expect(fs.existsSync(destination)).toBe(true);
    expect(tracker.settleJob).not.toHaveBeenCalled();
    expect(daemon.logEvent).not.toHaveBeenCalledWith("task", "file_created", expect.anything());
  });

  it("rechecks the run inside write_file immediately before publication", async () => {
    const { submit, store, tracker, tools, complete, destination } = scenario();
    await submit();
    complete();
    const begin = store.begin;
    store.begin = async (input) => {
      const attempt = await begin(input);
      store.hasPendingJob = async () => false;
      return attempt;
    };
    await expect(tools.getVideoGenerationJob(now)).rejects.toThrow("No matching pending");
    expect(fs.existsSync(destination)).toBe(false);
    expect(tracker.settleJob).not.toHaveBeenCalled();
  });

  it("serializes concurrent polls of one job before downloading its bytes", async () => {
    const { submit, tools, complete, destination, tracker } = scenario();
    await submit();
    complete();
    const observed = await Promise.all([
      tools.getVideoGenerationJob(now),
      tools.getVideoGenerationJob(now),
    ]);
    expect(observed.map((item) => item.status).sort()).toEqual(["running", "succeeded"]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(tracker.settleJob).toHaveBeenCalledOnce();
    expect(fs.readFileSync(destination)).toEqual(Buffer.from(bytes));
  });

  it.each(["", "<html>service unavailable</html>"])(
    "rejects malformed completed video bytes",
    async (message) => {
      const { submit, tools, destination, tracker } = scenario();
      await submit();
      fetchMock
        .mockResolvedValueOnce(json({ id: jobId, status: "completed" }))
        .mockResolvedValueOnce(new Response(message));
      expect(await tools.getVideoGenerationJob(now)).toMatchObject({ status: "failed" });
      expect(tracker.settleJob).not.toHaveBeenCalled();
      expect(fs.existsSync(destination)).toBe(false);
    },
  );

  it("rejects an oversized declared download before reading or saving any bytes", async () => {
    const { submit, tools, destination, tracker } = scenario();
    await submit();
    const response = new Response(bytes, {
      headers: { "Content-Length": String(500 * 1024 * 1024 + 1) },
    });
    const cancel = vi.spyOn(response.body!, "cancel");
    fetchMock
      .mockResolvedValueOnce(json({ id: jobId, status: "completed" }))
      .mockResolvedValueOnce(response);
    expect(await tools.getVideoGenerationJob(now)).toMatchObject({
      status: "failed",
      error: expect.stringContaining("500 MB"),
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(tracker.settleJob).not.toHaveBeenCalled();
    expect(fs.existsSync(destination)).toBe(false);
  });

  it.each([
    { status: "completed" },
    { id: jobId, status: "completed", error: "Provider blocked output." },
  ])("does not trust an ambiguous completion receipt %j", async (receipt) => {
    const { submit, tools, destination, tracker } = scenario();
    await submit();
    fetchMock.mockResolvedValueOnce(json(receipt));
    expect(await tools.getVideoGenerationJob(now)).toMatchObject({ status: "failed" });
    expect(tracker.settleJob).not.toHaveBeenCalled();
    expect(fs.existsSync(destination)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["gemini", "vertex", "kling"] as const)(
    "saves the exact %s job with one intent per download",
    async (owner) => {
      const { submit, tools, destination, tracker, store } = scenario();
      const id = "operations/" + "o".repeat(220);
      expect(await submit(owner, id)).toMatchObject({ provider: owner, jobId: id, pending: true });
      const data = Buffer.from(bytes).toString("base64");
      const done =
        owner === "gemini"
          ? {
              name: id,
              done: true,
              response: { candidates: [{ content: { parts: [{ inlineData: { data } }] } }] },
            }
          : owner === "vertex"
            ? { name: id, done: true, response: { predictions: [{ bytesBase64Encoded: data }] } }
            : {
                data: {
                  task_id: id,
                  task_status: "succeed",
                  task_result: {
                    videos: [
                      { url: "https://cdn.example.com/1" },
                      { url: "https://cdn.example.com/2" },
                    ],
                  },
                },
              };
      fetchMock.mockResolvedValueOnce(json(done));
      const paths =
        owner === "kling"
          ? [0, 1].map((i) => destination.replace(".mp4", "_" + i + ".mp4"))
          : [destination];
      if (owner === "kling")
        for (const _ of paths) fetchMock.mockResolvedValueOnce(new Response(bytes));
      const result = await tools.getVideoGenerationJob({ ...now, provider: owner, jobId: id });
      expect(result).toMatchObject({ status: "succeeded", outputPaths: paths });
      expect(result).not.toHaveProperty("downloads");
      if (owner === "vertex")
        expect(fetchMock.mock.calls[1][0]).toContain("europe-west1-aiplatform");
      expect(tracker.settleJob).toHaveBeenCalledWith(owner, id, "completed");
      expect(
        [...store.rows.values()]
          .filter((row) => row.toolName === "write_file")
          .map((row) => row.target),
      ).toEqual(paths);
      for (const p of paths) expect(fs.readFileSync(p)).toEqual(Buffer.from(bytes));
    },
  );

  it("distinguishes a Vertex cloud receipt from a file in the workspace", async () => {
    const { submit, tools, destination, tracker, daemon, store } = scenario();
    await submit("vertex");
    const gcsUri = "gs://bucket/clip.mp4";
    fetchMock.mockResolvedValueOnce(
      json({ name: jobId, done: true, response: { predictions: [{ gcsUri }] } }),
    );
    const result = await tools.getVideoGenerationJob({ ...now, provider: "vertex" });
    expect(result).toMatchObject({ status: "succeeded", remoteOutputs: [gcsUri] });
    expect(result).not.toHaveProperty("outputPaths");
    expect(fs.existsSync(destination)).toBe(false);
    expect([...store.rows.values()]).toMatchObject([
      { toolName: "generate_video", status: "completed" },
    ]);
    expect(tracker.settleJob).toHaveBeenCalledWith("vertex", jobId, "completed");
    expect(daemon.logEvent).not.toHaveBeenCalledWith("task", "file_created", expect.anything());
  });

  it.each([
    "wrong provider",
    "wrong job",
    "wrong response",
    "network failure",
    "cancelled run",
    "changed workspace",
  ])("leaves the original outstanding without exact authority and receipt (%s)", async (kind) => {
    const { submit, tracker, tools, destination, workspace } = scenario();
    await submit();
    const controller = new AbortController();
    fetchMock.mockResolvedValueOnce(
      kind === "network failure"
        ? json({}, 503)
        : json({ id: kind === "wrong response" ? "another" : jobId, status: "completed" }),
    );
    fetchMock.mockImplementationOnce(async () => {
      if (kind === "cancelled run") controller.abort();
      if (kind === "changed workspace") tools.setWorkspace({ ...workspace, id: "new" } as never);
      return new Response(bytes);
    });
    const result = await tools
      .getVideoGenerationJob(
        {
          ...now,
          ...(kind === "wrong provider" ? { provider: "gemini" as const } : {}),
          ...(kind === "wrong job" ? { jobId: "another" } : {}),
        },
        { signal: controller.signal },
      )
      .catch(() => ({ status: "failed" }));
    expect(result.status).toBe("failed");
    expect(fs.existsSync(destination)).toBe(false);
    expect(tracker.settleJob).not.toHaveBeenCalled();
    if (kind === "wrong job" || kind === "wrong provider") expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each(["failed", "cancelled"] as const)(
    "handles an exact provider %s receipt without publishing",
    async (status) => {
      const { submit, tracker, tools, destination } = scenario();
      await submit();
      fetchMock.mockResolvedValueOnce(json({ id: jobId, status }));
      expect(await tools.getVideoGenerationJob(now)).toMatchObject({ status });
      expect(tracker.settleJob).toHaveBeenCalledWith(provider, jobId, status);
      expect(fs.existsSync(destination)).toBe(false);
    },
  );
});
