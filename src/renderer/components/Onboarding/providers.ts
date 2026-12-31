import type { LLMProviderType } from "../../../shared/types";

// Provider display info
export const PROVIDERS: {
  id: LLMProviderType;
  name: string;
  requiresKey: boolean;
}[] = [
  { id: "openrouter", name: "OpenRouter", requiresKey: true },
  { id: "anthropic", name: "Claude", requiresKey: true },
  { id: "openai", name: "OpenAI", requiresKey: true },
  { id: "gemini", name: "Gemini", requiresKey: true },
  { id: "groq", name: "Groq", requiresKey: true },
  { id: "xai", name: "Grok", requiresKey: true },
  { id: "deepseek", name: "DeepSeek", requiresKey: true },
  { id: "kimi", name: "Kimi", requiresKey: true },
  { id: "opencode-go", name: "OpenCode Go", requiresKey: true },
  { id: "zai", name: "Z.ai (GLM)", requiresKey: true },
  { id: "minimax", name: "MiniMax", requiresKey: true },
  { id: "nano-gpt", name: "NanoGPT", requiresKey: true },
  { id: "ollama", name: "Ollama (local)", requiresKey: false },
  { id: "bedrock", name: "AWS Bedrock", requiresKey: false },
];

// Where to get an API key for each provider, plus any key-type caveat.
export const PROVIDER_KEY_SITES: Partial<
  Record<LLMProviderType, { url: string; label: string; note?: string }>
> = {
  anthropic: { url: "https://console.anthropic.com/settings/keys", label: "Anthropic" },
  openai: { url: "https://platform.openai.com/api-keys", label: "OpenAI" },
  gemini: { url: "https://aistudio.google.com/app/apikey", label: "Google AI Studio" },
  openrouter: { url: "https://openrouter.ai/keys", label: "OpenRouter" },
  groq: { url: "https://console.groq.com/keys", label: "Groq Console" },
  xai: { url: "https://console.x.ai/", label: "xAI Console" },
  deepseek: { url: "https://platform.deepseek.com/api_keys", label: "DeepSeek Platform" },
  kimi: { url: "https://platform.moonshot.ai/", label: "Moonshot Platform" },
  "nano-gpt": { url: "https://nano-gpt.com/api", label: "NanoGPT" },
  "opencode-go": { url: "https://opencode.ai/workspace", label: "OpenCode" },
  zai: {
    url: "https://z.ai/manage-apikey/apikey-list",
    label: "Z.ai",
    note: "Use a pay-as-you-go API key. Z.ai's GLM Coding Plan only covers the coding tools Z.ai lists.",
  },
  minimax: {
    url: "https://platform.minimax.io/user-center/basic-information/interface-key",
    label: "MiniMax Platform",
  },
};
