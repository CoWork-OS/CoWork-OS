/** The model provider for models CoWork runs itself: starts the model when a request needs it. */
import { LOCAL_MODELS_PROVIDER } from "../../shared/local-models";
import { buildOpenAICompatibleSystemMessages } from "../agent/llm/openai-compatible";
import { OpenAICompatibleProvider } from "../agent/llm/openai-compatible-provider";
import type { ProviderDiagnosticFetch } from "../agent/llm/provider-diagnostic-fetch";
import type { LLMProvider, LLMRequest, LLMResponse } from "../agent/llm/types";
import type { EngineConnection } from "./engine";
import { serverFetch } from "./server-fetch";

export interface LocalModelProviderOptions {
  model: string;
  diagnosticFetch?: ProviderDiagnosticFetch;
  use: (model: string, signal?: AbortSignal) => Promise<EngineConnection>;
}

export class LocalModelProvider implements LLMProvider {
  readonly type = LOCAL_MODELS_PROVIDER;

  constructor(private readonly options: LocalModelProviderOptions) {}

  async createMessage(request: LLMRequest): Promise<LLMResponse> {
    try {
      return await this.ask(request);
    } catch (error) {
      if (!(error instanceof ServerEnded)) throw error;
      // Nothing of the answer was used yet, so the same request goes to a new server, once.
      return this.ask(request);
    }
  }

  async testConnection(): Promise<{ success: boolean; error?: string }> {
    try {
      const connection = await this.options.use(this.options.model);
      connection.release();
      return { success: true };
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private async ask(request: LLMRequest): Promise<LLMResponse> {
    const model = request.model || this.options.model;
    const connection = await this.options.use(model, request.signal);
    const send = (chatTemplateOptions?: Record<string, boolean>) =>
      new OpenAICompatibleProvider({
        type: LOCAL_MODELS_PROVIDER,
        providerName: "On this computer",
        apiKey: connection.apiKey,
        baseUrl: connection.baseUrl,
        defaultModel: model,
        diagnosticFetch: this.options.diagnosticFetch,
        chatTemplateOptions,
        chatFetch: serverFetch,
      }).createMessage(withOneSystemMessage(request));
    try {
      const response = await send();
      // Small models sometimes end inside their thinking, so nothing is said and nothing is done.
      // Without thinking, the same request gets a real answer or a tool call.
      return saysNothing(response) ? await send({ enable_thinking: false }) : response;
    } catch (error) {
      if (!request.signal?.aborted && (await connection.crashed())) throw new ServerEnded(error);
      throw error;
    } finally {
      connection.release();
    }
  }
}

/** The chat templates of some models refuse a system message that is not the first message. */
function withOneSystemMessage({ systemBlocks, ...request }: LLMRequest): LLMRequest {
  const parts = buildOpenAICompatibleSystemMessages(request.system, systemBlocks);
  return { ...request, system: parts.map(({ content }) => content).join("\n\n") };
}

function saysNothing({ content, stopReason }: LLMResponse): boolean {
  return (
    stopReason === "end_turn" && content.every((part) => part.type === "text" && !part.text.trim())
  );
}

class ServerEnded extends Error {
  constructor(cause: unknown) {
    super(
      "The model on this computer stopped while it was answering. It may need more memory than is free: close other apps or choose a smaller model in Settings > AI & Models.",
      { cause },
    );
    this.name = "ServerEnded";
  }
}
