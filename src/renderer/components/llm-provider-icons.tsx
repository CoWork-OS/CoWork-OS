import { Laptop, Server, UsersRound } from "lucide-react";
import type { LLMProviderType } from "../../shared/types";
import "./llm-provider-icons.css";

/**
 * Each provider's own logo, by file name in `assets/provider-icons/` (its README says where each
 * came from). `null` marks a provider without one: it gets a neutral icon, never another
 * company's logo.
 */
const PROVIDER_LOGOS: Record<LLMProviderType | "claude-code", string | null> = {
  "claude-code": "claude-code.svg",
  anthropic: "anthropic.svg",
  bedrock: "bedrock.svg",
  ollama: "ollama.svg",
  gemini: "gemini.svg",
  openrouter: "openrouter.svg",
  deepseek: "deepseek.svg",
  openai: "openai.svg",
  azure: "azure.svg",
  "azure-anthropic": "azure.svg",
  groq: "groq.svg",
  xai: "xai.svg",
  "xai-oauth": "xai.svg",
  kimi: "kimi.svg",
  pi: "pi.svg",
  "openai-compatible": null,
  moa: null,
  moonshot: "moonshot.svg",
  opencode: "opencode.svg",
  "opencode-go": "opencode.svg",
  "google-vertex": "google-vertex.svg",
  zai: "zai.svg",
  glm: "zhipu.svg",
  "vercel-ai-gateway": "vercel.svg",
  cerebras: "cerebras.svg",
  mistral: "mistral.svg",
  "github-copilot": "github-copilot.svg",
  "nano-gpt": "nano-gpt.svg",
  qwencloud: "qwen.svg",
  "qwen-portal": "qwen.svg",
  minimax: "minimax.svg",
  "minimax-portal": "minimax.svg",
  xiaomi: "xiaomi.svg",
  venice: "venice.svg",
  synthetic: "synthetic.png",
  morse: "morse.png",
  atlascloud: "atlascloud.svg",
  atlara: "atlara.png",
  hopscotch: null,
  bf16: "bf16.png",
  cheaperinference: "cheaperinference.svg",
  scrokroad: "scrokroad.png",
  trustedrouter: "trustedrouter.svg",
  nodecode: "nodecode.png",
  "kimi-code": "kimi.svg",
  "kimi-coding": "kimi.svg",
  "anthropic-compatible": null,
  "atomic-chat": "atomic-chat.png",
  "hf-agents": "huggingface.svg",
  mlx: "mlx.png",
  omlx: "omlx.svg",
  "rapid-mlx": null,
  "this-computer": null,
};

const svgSources = import.meta.glob<string>("../assets/provider-icons/*.svg", {
  eager: true,
  query: "?raw",
  import: "default",
});
const pngUrls = import.meta.glob<string>("../assets/provider-icons/*.png", {
  eager: true,
  import: "default",
});

/** Logo of a model provider, or of Claude Code. Decorative: the caller names the provider. */
export function LLMProviderIcon({ provider, size = 16 }: { provider: string; size?: number }) {
  const file = Object.hasOwn(PROVIDER_LOGOS, provider)
    ? PROVIDER_LOGOS[provider as keyof typeof PROVIDER_LOGOS]
    : null;
  if (!file) {
    const Icon = provider === "moa" ? UsersRound : provider === "this-computer" ? Laptop : Server;
    return <Icon className="llm-provider-icon" size={size} strokeWidth={1.5} aria-hidden="true" />;
  }
  return <BrandLogo file={file} size={size} />;
}

/** One file of `assets/provider-icons/`. Decorative, as above. */
export function BrandLogo({ file, size = 16 }: { file: string; size?: number }) {
  const path = `../assets/provider-icons/${file}`;
  const svg = svgSources[path];
  const style = { width: size, height: size };
  // One-color logos are inlined to take the text color, so they show in light and dark. The rest
  // are images, because gradient ids would clash when a logo is on the page twice.
  if (svg?.includes("currentColor")) {
    return (
      <span
        className="llm-provider-icon"
        style={style}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }
  return (
    <img
      className="llm-provider-icon"
      style={style}
      src={svg ? `data:image/svg+xml;base64,${btoa(svg)}` : pngUrls[path]}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
