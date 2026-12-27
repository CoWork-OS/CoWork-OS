/**
 * The app side of the live-session controller: permissions, the computer-use helper, the
 * tool registry, CoWork's models and voice, and the live view. Heavy modules (Electron,
 * the tool registry, provider factory) load lazily so the controller stays testable and
 * nothing here runs until a session starts or readiness is checked.
 */
import { randomUUID } from "crypto";
import type { AgentDaemon } from "../../agent/daemon";
import type { LLMMessage, LLMTool, LLMToolResult } from "../../agent/llm/types";
import type { WorkspaceRepository } from "../../database/repository-facades";
import type { LiveModelRef } from "../../../shared/live-session";
import type { LLMProviderType } from "../../../shared/types";
import { LiveBudget } from "../live-budget";
import type { LivePriceRow } from "../live-pricing";
import { LiveWatchClient } from "../live-watch";
import type { LiveControllerEnv, LiveToolExecutor } from "./LiveSessionController";
import {
  chatPriceRow,
  createPipelineAdapter,
  createRealtimeAdapter,
  type LiveChatCall,
  type LiveChatMessage,
  type LiveChatModel,
  type LiveCredentials,
  type LiveWiringServices,
} from "./provider-wiring";

/** Bundle ids of CoWork itself: never a live-session target. */
export const COWORK_BUNDLE_IDS = Object.freeze([
  "com.cowork-os.app",
  "com.cowork-os.app.dev",
  "com.github.Electron",
]);

function electron(): Any {
  // oxlint-disable-next-line typescript/no-require-imports
  return require("electron");
}

/** Resolves a stored key or vault reference; undefined when empty or unresolvable. */
async function resolveSecret(value: string | undefined): Promise<string | undefined> {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const { resolveSecretValue } = await import("../../security/secret-references/resolver");
    const resolved = await resolveSecretValue(value);
    return typeof resolved === "string" && resolved.trim() ? resolved.trim() : undefined;
  } catch {
    return undefined;
  }
}

async function loadCredentials(): Promise<LiveCredentials> {
  const { LLMProviderFactory } = await import("../../agent/llm/provider-factory");
  const settings = LLMProviderFactory.loadSettings();
  const resolve = resolveSecret;
  const [openai, azure, xai, gemini, openrouter] = await Promise.all([
    resolve(settings.openai?.apiKey),
    resolve(settings.azure?.apiKey),
    resolve(settings.xai?.apiKey),
    resolve(settings.gemini?.apiKey),
    resolve(settings.openrouter?.apiKey),
  ]);
  const endpoint = settings.azure?.endpoint?.trim();
  return {
    ...(openai ? { openai } : {}),
    ...(azure ? { azure } : {}),
    ...(endpoint ? { azureEndpoint: endpoint } : {}),
    ...(xai ? { xai } : {}),
    ...(gemini ? { gemini } : {}),
    ...(openrouter ? { openrouter } : {}),
  };
}

function priceModel(providerType: string, modelId: string): LivePriceRow | undefined {
  try {
    const { getModelPricing } =
      // oxlint-disable-next-line typescript/no-require-imports
      require("../../agent/llm/pricing") as typeof import("../../agent/llm/pricing");
    return chatPriceRow({ providerType, modelId }, getModelPricing(modelId, providerType));
  } catch {
    return undefined;
  }
}

function resolveChatModel(ref: LiveModelRef | undefined): LiveChatModel | undefined {
  try {
    const { LLMProviderFactory } =
      // oxlint-disable-next-line typescript/no-require-imports
      require("../../agent/llm/provider-factory") as typeof import("../../agent/llm/provider-factory");
    const { getProviderImageCaps } =
      // oxlint-disable-next-line typescript/no-require-imports
      require("../../agent/llm/image-utils") as typeof import("../../agent/llm/image-utils");
    const { getModelPricing } =
      // oxlint-disable-next-line typescript/no-require-imports
      require("../../agent/llm/pricing") as typeof import("../../agent/llm/pricing");
    const selection = LLMProviderFactory.resolveTaskModelSelection(
      ref
        ? {
            providerType: ref.providerType as LLMProviderType,
            modelKey: ref.modelKey,
            modelPinned: true,
          }
        : undefined,
      { allowProviderOverride: true, allowModelOverride: true },
    );
    if (!selection?.providerType || !selection?.modelId) return undefined;
    const caps = getProviderImageCaps(selection.providerType, selection.modelId);
    const row = chatPriceRow(
      { providerType: selection.providerType, modelId: selection.modelId },
      getModelPricing(selection.modelId, selection.providerType),
    );
    return {
      providerType: selection.providerType,
      modelId: selection.modelId,
      supportsImages: Boolean(
        caps?.supportsImages && caps.supportedMimeTypes?.includes("image/jpeg"),
      ),
      ...(row ? { row } : {}),
    };
  } catch {
    return undefined;
  }
}

function toLlmMessages(messages: LiveChatMessage[]): LLMMessage[] {
  const out: LLMMessage[] = [];
  for (const message of messages) {
    const last = out[out.length - 1];
    if (message.role === "tool") {
      const result: LLMToolResult = {
        type: "tool_result",
        tool_use_id: message.callId,
        content: message.content,
      };
      const previous = last?.content;
      if (
        last?.role === "user" &&
        Array.isArray(previous) &&
        previous.every((part) => part.type === "tool_result")
      )
        (previous as LLMToolResult[]).push(result);
      else out.push({ role: "user", content: [result] });
      continue;
    }
    if (message.role === "assistant") {
      const content: Any[] = [];
      if (message.content) content.push({ type: "text", text: message.content });
      for (const call of message.toolCalls ?? [])
        content.push({
          type: "tool_use",
          id: call.callId,
          name: call.name,
          input: call.args ?? {},
        });
      out.push({ role: "assistant", content: content.length ? content : message.content || " " });
      continue;
    }
    const parts =
      typeof message.content === "string"
        ? [{ type: "text" as const, text: message.content }]
        : message.content.map((part) =>
            part.type === "text"
              ? { type: "text" as const, text: part.text }
              : { type: "image" as const, data: part.jpegBase64, mimeType: "image/jpeg" as const },
          );
    const previous = last?.content;
    if (
      last?.role === "user" &&
      Array.isArray(previous) &&
      previous.length > 0 &&
      previous.every((part) => part.type === "tool_result")
    ) {
      // A frame after tool results rides along with the last result.
      const results = previous as LLMToolResult[];
      const tail = results[results.length - 1] as LLMToolResult;
      tail.companion_user_content = [...(tail.companion_user_content ?? []), ...parts];
      continue;
    }
    out.push({
      role: "user",
      content: typeof message.content === "string" ? message.content : parts,
    });
  }
  return out;
}

const chat: LiveChatCall = async (request) => {
  const { LLMProviderFactory } = await import("../../agent/llm/provider-factory");
  const provider = LLMProviderFactory.createProvider({
    type: request.model.providerType as Any,
    model: request.model.modelId,
  });
  const tools: LLMTool[] | undefined = request.tools?.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters as LLMTool["input_schema"],
  }));
  const response = await provider.createMessage({
    model: request.model.modelId,
    maxTokens: request.maxTokens,
    system: request.system,
    messages: toLlmMessages(request.messages),
    ...(tools?.length ? { tools } : {}),
    signal: request.signal,
  });
  let text = "";
  const toolCalls: { callId: string; name: string; args: unknown }[] = [];
  for (const part of response.content ?? []) {
    if (part.type === "text") text += part.text;
    else if (part.type === "tool_use")
      toolCalls.push({ callId: part.id, name: part.name, args: part.input });
  }
  const usage = response.usage;
  return {
    text: text.trim(),
    toolCalls,
    ...(usage &&
    Number.isFinite(usage.inputTokens) &&
    Number.isFinite(usage.outputTokens) &&
    usage.inputTokens >= 0 &&
    usage.outputTokens >= 0
      ? {
          usage: {
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            ...(usage.cachedTokens !== undefined ? { cachedTokens: usage.cachedTokens } : {}),
          },
        }
      : {}),
  };
};

function voiceServices(): LiveWiringServices["voice"] {
  const service = async () => (await import("../../voice/VoiceService")).getVoiceService();
  return {
    available: () => {
      try {
        const { getVoiceService } =
          // oxlint-disable-next-line typescript/no-require-imports
          require("../../voice/VoiceService") as typeof import("../../voice/VoiceService");
        const voice = getVoiceService();
        return {
          stt: voice.isTranscriptionAvailable(),
          tts: Boolean(voice.getSettings()?.enabled),
        };
      } catch {
        return { stt: false, tts: false };
      }
    },
    transcribe: async (wav) => (await service()).transcribe(wav, { force: true, quiet: true }),
    speak: async (text) => (await service()).speak(text),
  };
}

/** The production environment of the controller. */
export function createLiveControllerEnv(deps: {
  daemon: AgentDaemon;
  workspaceRepo: WorkspaceRepository;
}): LiveControllerEnv {
  const services: LiveWiringServices = {
    loadCredentials,
    resolveSecret,
    resolveChatModel,
    priceModel,
    chat,
    voice: voiceServices(),
    now: Date.now,
  };
  return {
    ...services,
    platform: process.platform,
    ownPid: process.pid,
    ownBundleIds: COWORK_BUNDLE_IDS,
    randomId: () => randomUUID(),

    permissions: () => {
      const permissions =
        // oxlint-disable-next-line typescript/no-require-imports
        require("../../computer-use/computer-use-permissions") as typeof import("../../computer-use/computer-use-permissions");
      let microphone = "unknown";
      try {
        microphone = String(electron().systemPreferences?.getMediaAccessStatus?.("microphone"));
      } catch {
        microphone = "unknown";
      }
      return {
        microphone,
        screenRecording: permissions.getMacScreenCaptureAccessStatus() === "granted",
        accessibility: permissions.checkAccessibilityTrusted(false) === true,
      };
    },
    askMicrophone: async () => {
      try {
        return (await electron().systemPreferences?.askForMediaAccess?.("microphone")) === true;
      } catch {
        return false;
      }
    },

    getFrontmost: async () => {
      const { ComputerUseHelperRuntime } = await import("../../computer-use/helper-runtime");
      const runtime = ComputerUseHelperRuntime.getInstance();
      // The helper is built on first use (a fresh profile has none), as native_app does.
      await runtime.ensureReadyWithInteractivePermissions();
      return runtime.getFrontmost();
    },
    listWindows: async (pid) => {
      const { ComputerUseHelperRuntime } = await import("../../computer-use/helper-runtime");
      return ComputerUseHelperRuntime.getInstance().listWindows(pid);
    },
    startWatch: async (options) => LiveWatchClient.start(options),

    createBudget: (filePath) => new LiveBudget(filePath),

    createToolExecutor: async ({ taskId, workspaceId, capability }): Promise<LiveToolExecutor> => {
      const workspace = await deps.workspaceRepo.findById(workspaceId);
      if (!workspace) throw new Error("The workspace for this session is missing.");
      const { ToolRegistry } = await import("../../agent/tools/registry");
      // One registry for the whole session: native_app keeps its snapshots per instance, and
      // only this registry carries the session's capability (idle allowance, live consent).
      const registry = new ToolRegistry(workspace, deps.daemon, taskId);
      registry.attachLiveSession(capability);
      return {
        executeNativeApp: (input) => registry.executeTool("native_app", input),
        cleanup: async () => {
          await registry.cleanup();
        },
      };
    },

    proposeTask: async (taskId, input) => {
      const { TaskProposalService } = await import("../../task-proposals/TaskProposalService");
      const result = await new TaskProposalService(deps.daemon).propose(taskId, input, {
        proposalsThisTurn: 0,
      });
      return result.ok ? { ok: true, proposalId: result.proposal.id } : result;
    },
    dismissTaskProposal: async (proposalId) => {
      const { TaskProposalService } = await import("../../task-proposals/TaskProposalService");
      await new TaskProposalService(deps.daemon).dismiss(proposalId);
    },

    computer: {
      acquire: (taskId) => {
        const { ComputerUseSessionManager } =
          // oxlint-disable-next-line typescript/no-require-imports
          require("../../computer-use/session-manager") as typeof import("../../computer-use/session-manager");
        ComputerUseSessionManager.getInstance().acquire(taskId, deps.daemon, { background: true });
      },
      release: (taskId, reason) => {
        const { ComputerUseSessionManager } =
          // oxlint-disable-next-line typescript/no-require-imports
          require("../../computer-use/session-manager") as typeof import("../../computer-use/session-manager");
        ComputerUseSessionManager.getInstance().endSessionIfOwner(taskId, reason);
      },
    },

    view: {
      publishFrame: (taskId, jpeg, label) => {
        const { ComputerViewService } =
          // oxlint-disable-next-line typescript/no-require-imports
          require("../../computer-use/computer-view-service") as typeof import("../../computer-use/computer-view-service");
        ComputerViewService.getInstance().publishFrame(taskId, "this_computer", jpeg, label);
      },
      release: (taskId) => {
        const { ComputerViewService } =
          // oxlint-disable-next-line typescript/no-require-imports
          require("../../computer-use/computer-view-service") as typeof import("../../computer-use/computer-view-service");
        const view = ComputerViewService.getInstance();
        view.setLiveWindow(taskId, null);
        view.noteReleased(taskId, "this_computer");
      },
    },

    resizeJpeg: (jpeg, width, height) => {
      const image = electron().nativeImage?.createFromBuffer?.(jpeg);
      if (!image || image.isEmpty()) return null;
      return image.resize({ width, height, quality: "good" }).toJPEG(80);
    },

    taskAgentConfig: () => {
      const { PermissionSettingsManager } =
        // oxlint-disable-next-line typescript/no-require-imports
        require("../../security/permission-settings-manager") as typeof import("../../security/permission-settings-manager");
      const { taskAgentConfigForCreation } =
        // oxlint-disable-next-line typescript/no-require-imports
        require("../../../shared/security/task-entrypoint") as typeof import("../../../shared/security/task-entrypoint");
      return taskAgentConfigForCreation(undefined, PermissionSettingsManager.loadSettings());
    },

    createAdapter: (plan, credentials, meter) =>
      plan.provider === "voice-pipeline"
        ? createPipelineAdapter(plan, services, meter)
        : createRealtimeAdapter(plan, credentials),
  };
}
