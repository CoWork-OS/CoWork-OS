import { LLMProvider, LLMProviderConfig, LLMProviderError, LLMRequest, LLMResponse } from "./types";
import { GROQ_DEFAULT_MODEL, getRetiredGroqModel } from "../../../shared/groq-models";
import { OpenAICompatibleProvider } from "./openai-compatible-provider";
import { withReasoningOutputHeadroom } from "./output-token-policy";

const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
const MODEL_GONE_CODES = new Set(["model_decommissioned", "model_not_found"]);

/** What to tell someone whose saved model Groq shut down; undefined for any other model. */
function retiredModelMessage(model: string): string | undefined {
  const retired = getRetiredGroqModel(model);
  if (!retired) return undefined;
  const accounts = retired.enterpriseOnly ? " for free and developer accounts" : "";
  return (
    `Groq shut down "${model}"${accounts} on ${retired.shutDownOn}. ` +
    `Choose "${retired.replacement}" in Settings > AI & Models.`
  );
}

/** Other failures, such as a rate limit, can name the model too. */
function isModelRefusal(model: string, status?: number, code?: string, message?: string): boolean {
  return (
    (code !== undefined && MODEL_GONE_CODES.has(code)) ||
    (status === 404 && Boolean(message?.includes(model)))
  );
}

/**
 * Groq's own error says only that the model does not exist. Name the replacement,
 * but only once Groq has refused the model: enterprise accounts can still use some.
 */
function explainRetiredModel(error: LLMProviderError, model: string): LLMProviderError {
  const message = retiredModelMessage(model);
  if (!message) return error;
  const code = (error?.errorData as Any)?.error?.code;
  if (!isModelRefusal(model, error?.status, code, error?.providerMessage)) return error;
  const explained: LLMProviderError = new Error(message, { cause: error });
  explained.status = error.status;
  explained.providerMessage = error.providerMessage;
  explained.errorData = error.errorData;
  return explained;
}

export class GroqProvider implements LLMProvider {
  readonly type = "groq" as const;
  private client: OpenAICompatibleProvider;
  private defaultModel: string;

  constructor(config: LLMProviderConfig) {
    const apiKey = config.groqApiKey;
    if (!apiKey) {
      throw new Error("Groq API key is required. Configure it in Settings.");
    }

    const baseUrl = config.groqBaseUrl || GROQ_BASE_URL;
    this.defaultModel = config.model || GROQ_DEFAULT_MODEL;

    this.client = new OpenAICompatibleProvider({
      diagnosticFetch: config.diagnosticFetch,
      type: "groq",
      providerName: "Groq",
      apiKey,
      baseUrl,
      defaultModel: this.defaultModel,
    });
  }

  async createMessage(request: LLMRequest): Promise<LLMResponse> {
    const model = request.model || this.defaultModel;
    // GPT-OSS always reasons, at medium effort unless the task names one, and the
    // reasoning counts against the output cap. Without headroom a short side call
    // comes back with no text.
    const maxTokens = model.startsWith("openai/gpt-oss-")
      ? withReasoningOutputHeadroom(
          request.maxTokens,
          request.sendReasoningEffort ? request.reasoningEffort : undefined,
          request.outputTokenCap,
        )
      : request.maxTokens;
    try {
      return await this.client.createMessage({ ...request, maxTokens });
    } catch (error: Any) {
      throw explainRetiredModel(error, model);
    }
  }

  async testConnection(): Promise<{ success: boolean; error?: string }> {
    const { status, code, ...result } = await this.client.testConnection();
    if (result.success || !isModelRefusal(this.defaultModel, status, code, result.error)) {
      return result;
    }
    return { ...result, error: retiredModelMessage(this.defaultModel) ?? result.error };
  }

  getAvailableModels() {
    return this.client.getAvailableModels();
  }
}
