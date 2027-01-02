import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import type { AgentDaemon } from "../../daemon";
import { GeminiMediaTools } from "../gemini-media-tools";

const fake = vi.hoisted(() => ({ fetch: vi.fn(), seat: vi.fn(), key: vi.fn(), check: vi.fn() }));
vi.mock("../../llm/provider-factory", () => ({
  LLMProviderFactory: { loadSettings: () => ({ gemini: { apiKey: undefined } }) },
}));
vi.mock("../../../security/secret-references/resolver", () => ({ resolveSecretValue: fake.key }));
vi.mock("../../../studio/crew/bridge", () => ({
  getStudioBridge: () => ({ seatForTask: fake.seat }),
}));
vi.mock("../../../security/policy-checked-fetch", () => ({
  assertPolicyAllowsUrl: fake.check,
  fetchWithPolicyCheckedRedirects: fake.fetch,
}));

describe("Gemini Studio media", () => {
  let workspace: Workspace;
  const daemon = { requestApproval: vi.fn(), registerArtifact: vi.fn(), logEvent: vi.fn() };
  let tools: GeminiMediaTools;
  beforeEach(() => {
    vi.resetAllMocks();
    fake.key.mockResolvedValue("mock");
    fake.seat.mockResolvedValue({ seatId: "s" });
    daemon.requestApproval.mockResolvedValue(true);
    workspace = {
      id: "ws",
      path: fs.mkdtempSync(path.join(os.tmpdir(), "gemini-media-")),
      permissions: { network: true, read: true, write: true },
    } as Workspace;
    tools = new GeminiMediaTools(workspace, daemon as unknown as AgentDaemon, "task");
  });
  afterEach(() => fs.rmSync(workspace.path, { recursive: true, force: true }));
  function reply(kind: string, data: Buffer) {
    fake.fetch.mockResolvedValue({
      response: Response.json({
        status: "completed",
        steps: [{ type: "model_output", content: [{ type: kind, data: data.toString("base64") }] }],
      }),
    });
  }
  it.each([
    ["image", "png", "\x89PNG\r\n\x1a\n", "gemini-nano-banana-3"],
    ["audio", "wav", "RIFF0000WAVE" + "0".repeat(34), "gemini-3.8-flash-tts"],
    ["video", "mp4", "\x00\x00\x00\x0cftypisom", "gemini-omni-1.2-flash"],
  ])("saves the approved %s as a workspace artifact", async (kind, ext, header, model) => {
    const bytes = Buffer.from(header, "latin1");
    reply(kind, bytes);
    const result = await tools.generate({
      kind,
      prompt: "Brief",
      ...(kind === "audio" ? { style: "calm", voice: "Kore" } : {}),
    });
    expect(result.path.endsWith("." + ext)).toBe(true);
    expect(fs.readFileSync(path.join(workspace.path, result.path))).toEqual(bytes);
    expect(daemon.registerArtifact).toHaveBeenCalledOnce();
    expect(daemon.requestApproval).toHaveBeenCalledWith(
      "task",
      "external_service",
      expect.any(String),
      expect.objectContaining({ model }),
      expect.objectContaining({
        requireExplicitApproval: true,
        noStandingApproval: true,
        allowAutoApprove: false,
      }),
    );
    expect(fake.fetch).toHaveBeenCalledOnce();
    const [url, init, options] = fake.fetch.mock.calls[0];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(options.followRedirects).toBe(false);
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model, store: false });
    if (kind === "audio")
      expect(body.input[0].content[0]).toMatchObject({
        text: "Brief",
        annotations: [{ type: "speech_metadata", style: "calm" }],
      });
    else expect(body.input).toBe("Brief");
  });
  it.each(["decline", "seat", "network", "write", "secret", "abort", "policy"])(
    "stops before spending on %s",
    async (reason) => {
      const controller = new AbortController();
      if (reason === "decline") daemon.requestApproval.mockResolvedValue(false);
      if (reason === "seat")
        fake.seat
          .mockResolvedValueOnce({ seatId: "s" })
          .mockResolvedValueOnce({ seatId: "s" })
          .mockResolvedValue(null);
      if (reason === "network") workspace.permissions.network = false;
      if (reason === "write") workspace.permissions.write = false;
      if (reason === "secret") fake.key.mockResolvedValue(undefined);
      if (reason === "abort") controller.abort();
      if (reason === "policy")
        fake.check.mockImplementation(() => {
          throw Error("denied");
        });
      await expect(
        tools.generate({ kind: "video", prompt: "Brief" }, controller.signal),
      ).rejects.toThrow();
      expect(fake.fetch).not.toHaveBeenCalled();
    },
  );
  it("passes on why Google refused a request, in one short line without the key", async () => {
    fake.key.mockResolvedValue("test-key-value");
    const message = "Quota exceeded for test-key-value.\n\nSee the plan page. " + "x".repeat(900);
    fake.fetch.mockResolvedValue({
      response: Response.json({ error: { code: 429, message } }, { status: 429 }),
    });
    const error: Error = await tools.generate({ kind: "image", prompt: "Brief" }).then(
      () => Error("no error"),
      (reason) => reason,
    );
    expect(error.message).toContain("(HTTP 429)");
    expect(error.message).toContain(
      `Google's reason: "Quota exceeded for [key]. See the plan page. xxx`,
    );
    expect(error.message).not.toContain("test-key-value");
    expect(error.message.length).toBeLessThan(450);
    expect(fake.fetch).toHaveBeenCalledOnce();
  });
  it.each(["<html>Bad gateway</html>", "", '{"error":"no"}'])(
    "still names the status when the answer gives no reason: %s",
    async (body) => {
      fake.fetch.mockResolvedValue({ response: new Response(body, { status: 502 }) });
      await expect(tools.generate({ kind: "image", prompt: "Brief" })).rejects.toThrow(
        /^Gemini generation failed \(HTTP 502\)\. Check [^"]+ trying again\.$/,
      );
    },
  );
  it("refuses malformed media without retry or file", async () => {
    reply("image", Buffer.from("not an image"));
    await expect(tools.generate({ kind: "image", prompt: "Brief" })).rejects.toThrow("format");
    expect(fake.fetch).toHaveBeenCalledOnce();
    expect(fs.readdirSync(workspace.path)).toEqual([]);
  });
});
