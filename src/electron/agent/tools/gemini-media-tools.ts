import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Workspace } from "../../../shared/types";
import { GEMINI_MEDIA, type GeminiMediaKind } from "../../../shared/studio-media";
import { redactSecrets } from "../../memory/sensitive-content";
import { evaluateWorkspaceFilesystemAccess } from "../../security/access-profile-paths";
import { readBoundedResponse } from "../../security/bounded-response";
import {
  assertPolicyAllowsUrl,
  fetchWithPolicyCheckedRedirects,
} from "../../security/policy-checked-fetch";
import { resolveSecretValue } from "../../security/secret-references/resolver";
import { getStudioBridge } from "../../studio/crew/bridge";
import type { AgentDaemon } from "../daemon";
import { LLMProviderFactory } from "../llm/provider-factory";
import type { LLMTool } from "../llm/types";
import { hasMp4Header } from "../skills/video-file";

const endpoint = "https://generativelanguage.googleapis.com/v1beta/interactions";
const toolName = "gemini_create_media";
const voices = ["Kore", "Puck", "Aoede", "Charon", "Fenrir"] as const;
const requestSchema = z
  .object({
    kind: z.enum(["image", "video", "audio"]),
    prompt: z.string().trim().min(1).max(8000),
    voice: z.enum(voices).optional(),
    style: z.string().trim().max(500).optional(),
  })
  .strict();
const interaction = z.object({
  status: z.literal("completed"),
  steps: z.array(z.object({ type: z.string(), content: z.unknown().optional() })),
});
const mediaBlock = z.object({ type: z.string(), data: z.string().min(1) });
const refusal = z.object({ error: z.object({ message: z.string() }) });

/** What Google says about a request it refused, as one short line; "" when it says nothing. */
async function refusalReason(response: Response, key: string, signal: AbortSignal) {
  try {
    const raw = await readBoundedResponse(response, 64 * 1024, "Gemini error", signal);
    const { message } = refusal.parse(JSON.parse(Buffer.from(raw).toString("utf8"))).error;
    const line = redactSecrets(message.replaceAll(key, "[key]")).text.replace(/\s+/g, " ").trim();
    return line.length > 300 ? line.slice(0, 299) + "…" : line;
  } catch {
    return "";
  }
}

function extension(kind: GeminiMediaKind, bytes: Buffer) {
  const tag = (start: number, end: number) => bytes.toString("latin1", start, end);
  if (kind === "video" && hasMp4Header(bytes)) return "mp4";
  if (kind === "audio" && bytes.length > 44 && tag(0, 4) === "RIFF" && tag(8, 12) === "WAVE")
    return "wav";
  if (kind === "image") {
    if (tag(0, 8) === "\x89PNG\r\n\x1a\n") return "png";
    if (tag(0, 3) === "\xff\xd8\xff") return "jpg";
    if (tag(0, 4) === "RIFF" && tag(8, 12) === "WEBP") return "webp";
  }
  throw new Error("Gemini returned an unexpected media format. Do not retry automatically.");
}

export class GeminiMediaTools {
  constructor(
    private workspace: Workspace,
    private readonly daemon: AgentDaemon,
    private readonly taskId: string,
  ) {}
  setWorkspace(workspace: Workspace) {
    this.workspace = workspace;
  }
  static getToolDefinitions(): LLMTool[] {
    return [
      {
        name: toolName,
        description:
          "Use when the director requests Gemini media in Studio. Creates one image, video or spoken WAV in the workspace from text. Each call requests approval and can cost credits. Never retry automatically.",
        input_schema: {
          type: "object",
          properties: {
            kind: { type: "string", enum: Object.keys(GEMINI_MEDIA) },
            prompt: {
              type: "string",
              description: "Image or video brief, or the exact words to speak.",
            },
            voice: {
              type: "string",
              enum: [...voices],
              description: "Speech only. Defaults to Kore.",
            },
            style: { type: "string", description: "Optional delivery directions for speech only." },
          },
          required: ["kind", "prompt"],
        },
      },
    ];
  }
  async generate(input: unknown, signal?: AbortSignal) {
    const { kind, prompt, voice, style } = requestSchema.parse(input);
    if (kind !== "audio" && (voice || style))
      throw new Error("Voice and style apply only to speech.");
    const { model, label } = GEMINI_MEDIA[kind];
    const workspace = this.workspace;
    const stem = "gemini-" + kind + "-" + randomUUID();
    const seat = await getStudioBridge()?.seatForTask(this.taskId);
    if (!seat) throw new Error("Gemini media requires an active Studio seat.");
    const check = async (filename: string) => {
      const current = await getStudioBridge()?.seatForTask(this.taskId);
      signal?.throwIfAborted();
      const p = workspace.permissions;
      if (
        current?.seatId !== seat.seatId ||
        this.workspace !== workspace ||
        !p.network ||
        !p.write ||
        evaluateWorkspaceFilesystemAccess(workspace, filename, "write").decision !== "allow"
      )
        throw new Error(
          "Studio requires an active seat, network access and workspace write access.",
        );
      const options = {
        toolName,
        networkContext: {
          networkEnabled: p.network,
          accessNetworkMode: p.accessNetworkMode,
          profileDomainRules: p.accessDomainRules,
        },
        followRedirects: false,
        allowLoopback: false,
      };
      assertPolicyAllowsUrl(endpoint, options);
      return options;
    };
    const target = path.join(
      workspace.path,
      stem + "." + { image: "png", video: "mp4", audio: "wav" }[kind],
    );
    await check(target);
    const key = await resolveSecretValue(LLMProviderFactory.loadSettings().gemini?.apiKey?.trim());
    if (!key) throw new Error("Set up the Gemini API key in Settings first.");
    const approved = await this.daemon.requestApproval(
      this.taskId,
      "external_service",
      "Send this " + label.toLowerCase() + " request to Google Gemini? This may spend credits.",
      {
        tool: toolName,
        model,
        prompt,
        ...(kind === "audio" ? { voice: voice ?? "Kore", style } : {}),
      },
      {
        signal,
        allowAutoApprove: false,
        requireExplicitApproval: true,
        noStandingApproval: true,
        askInFullAccess: true,
      },
    );
    if (!approved) throw new Error("Gemini generation declined. Do not retry.");
    const body =
      kind === "audio"
        ? {
            model,
            input: [
              {
                type: "user_input",
                content: [
                  {
                    type: "text",
                    text: prompt,
                    ...(style ? { annotations: [{ type: "speech_metadata", style }] } : {}),
                  },
                ],
              },
            ],
            response_format: { type: "audio" },
            generation_config: { speech_config: [{ voice: voice ?? "Kore" }] },
          }
        : { model, input: prompt };
    const options = await check(target);
    const timeout = AbortSignal.timeout(8 * 60_000);
    const active = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const { response } = await fetchWithPolicyCheckedRedirects(
      endpoint,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": key,
          "Api-Revision": "2026-05-20",
        },
        body: JSON.stringify({ ...body, store: false }),
        signal: active,
      },
      options,
    );
    if (!response.ok) {
      const reason = await refusalReason(response, key, active);
      throw new Error(
        "Gemini generation failed (HTTP " +
          response.status +
          "). Check API key, model access and quota before trying again." +
          (reason && " Google's reason: \"" + reason + '"'),
      );
    }
    const raw = await readBoundedResponse(
      response,
      kind === "video" ? 128 * 1024 * 1024 : 32 * 1024 * 1024,
      "Gemini media",
      active,
    );
    const result = interaction.safeParse(JSON.parse(Buffer.from(raw).toString("utf8")));
    if (!result.success)
      throw new Error("Gemini did not complete generation. Do not retry automatically.");
    const blocks = result.data.steps.flatMap((step) =>
      step.type === "model_output" && Array.isArray(step.content) ? step.content : [],
    );
    const block = blocks
      .map((b) => mediaBlock.safeParse(b).data)
      .reverse()
      .find((b) => b?.type === kind);
    if (!block) throw new Error("Gemini returned no " + kind + ". Do not retry automatically.");
    const bytes = Buffer.from(block.data, "base64");
    const ext = extension(kind, bytes);
    const filename = stem + "." + ext;
    const output = path.join(workspace.path, filename);
    await check(output);
    writeFileSync(output, bytes, { flag: "wx", mode: 0o600 });
    const mimeType = kind + "/" + (ext === "jpg" ? "jpeg" : ext);
    this.daemon.logEvent(this.taskId, "file_created", {
      path: filename,
      type: kind,
      mimeType,
      size: bytes.length,
      model,
      provider: "gemini",
    });
    await this.daemon.registerArtifact(this.taskId, output, mimeType);
    return { success: true, model, kind, path: filename, bytes: bytes.length };
  }
}
