import { useEffect, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { LM_STUDIO_BASE_URL, pickLmStudioChatModel } from "../../../shared/onboarding";
import {
  EXTERNAL_RUNTIME_AGENT_LABELS,
  type ExternalRuntimeAgent,
  type LLMProviderType,
} from "../../../shared/types";
import type { ClaudeCodeState } from "../../../shared/claude-code-runtime";
import type { useOnboardingFlow } from "../../hooks/useOnboardingFlow";
import { LLMProviderIcon } from "../llm-provider-icons";
import { PROVIDER_KEY_SITES, PROVIDERS } from "./providers";

type Flow = ReturnType<typeof useOnboardingFlow>;

const LOGOS = ["openrouter", "xai", "gemini", "ollama"];
// A local model is offered by itself when it is running, so it isn't in the list for keys.
const KEY_PROVIDERS = PROVIDERS.filter((provider) => provider.id !== "ollama");

/** Models on this computer, looked for once the list is opened. */
function useLocalModels(open: boolean) {
  const [models, setModels] = useState<{ ollama?: string; lmstudio?: string }>({});
  useEffect(() => {
    if (!open) return;
    let current = true;
    const found = (key: "ollama" | "lmstudio", model?: string | null) => {
      if (current && model) setModels((known) => ({ ...known, [key]: model }));
    };
    window.electronAPI
      .getOllamaModels()
      .then((list) => {
        const newest = [...(list ?? [])].sort(
          (a, b) => new Date(b.modified).getTime() - new Date(a.modified).getTime(),
        )[0];
        found("ollama", newest?.name);
      })
      .catch(() => undefined);
    // Looking must not replace the saved model list of another endpoint.
    window.electronAPI
      .getOpenAICompatibleModels(LM_STUDIO_BASE_URL, undefined, { cacheModels: false })
      .then((list) => found("lmstudio", pickLmStudioChatModel(list)))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [open]);
  return models;
}

/** What to do about a Claude Code that can't be used yet. */
export function claudeCodeSetupHint(claude: ClaudeCodeState | null | undefined): string | null {
  const status = claude?.status;
  if (!claude || (status?.installed && status.supported && status.signedIn)) return null;
  if (!status?.installed) return "Install it from claude.com/claude-code, then check again.";
  if (!status.supported) return "Update it with claude update in a terminal, then check again.";
  return "Sign in with claude auth login in a terminal, then check again.";
}

export function MoreAgents({
  flow,
  open,
  onOpen,
  title,
  claude,
  chatGptListed,
  installed,
  disabled,
  onCheckAgain,
}: {
  flow: Flow;
  open: boolean;
  onOpen: (open: boolean) => void;
  title: string;
  claude: ClaudeCodeState | null | undefined;
  /** ChatGPT has its own row above. */
  chatGptListed: boolean;
  installed: readonly ExternalRuntimeAgent[];
  disabled: boolean;
  onCheckAgain: () => void;
}) {
  const local = useLocalModels(open);
  const [provider, setProvider] = useState<LLMProviderType>("openrouter");
  const [key, setKey] = useState("");
  const signingIn = flow.accountSignInLoading;
  const claudeHint = claudeCodeSetupHint(claude);
  const needsKey = KEY_PROVIDERS.find((entry) => entry.id === provider)?.requiresKey !== false;
  const site = PROVIDER_KEY_SITES[provider];
  // Claude Code is a runtime with its own row; the others take work that a task hands to them.
  const helpers = installed.filter((agent) => agent !== "claude");

  const account = (
    route: "openrouter" | "chatgpt" | "grok",
    logo: string,
    name: string,
    detail: string,
  ) => (
    <li className="welcome-row">
      <LLMProviderIcon provider={logo} size={18} />
      <div className="welcome-row-text">
        <strong>{name}</strong>
        <span>{signingIn === route ? "Finish signing in in your browser" : detail}</span>
      </div>
      {signingIn === route ? (
        <button
          type="button"
          className="onboarding-route-link"
          onClick={() => flow.cancelAccountSignIn()}
        >
          Cancel
        </button>
      ) : (
        <button
          type="button"
          className="welcome-button"
          aria-label={`Connect ${name}`}
          disabled={disabled}
          onClick={() => void flow.signInWithAccount(route, { stay: true })}
        >
          Connect
        </button>
      )}
    </li>
  );

  const localModel = (name: string, model: string, use: () => void) => (
    <li className="welcome-row">
      <LLMProviderIcon provider={name === "Ollama" ? "ollama" : "openai-compatible"} size={18} />
      <div className="welcome-row-text">
        <strong>{name}</strong>
        <span>{model}, on this computer</span>
      </div>
      <button
        type="button"
        className="welcome-button"
        aria-label={`Use ${name}`}
        disabled={disabled}
        onClick={use}
      >
        Use
      </button>
    </li>
  );

  return (
    <>
      <button
        type="button"
        className="welcome-row welcome-more"
        aria-expanded={open}
        onClick={() => onOpen(!open)}
      >
        <Plus size={18} strokeWidth={1.5} aria-hidden="true" />
        <strong>{title}</strong>
        <span className="welcome-logos" aria-hidden="true">
          {LOGOS.map((logo) => (
            <LLMProviderIcon key={logo} provider={logo} size={16} />
          ))}
        </span>
        <ChevronDown className="welcome-chevron" size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>
      {open && (
        <div className="welcome-more-panel">
          <ul>
            {claudeHint && (
              <li className="welcome-row">
                <LLMProviderIcon provider="claude-code" size={18} />
                <div className="welcome-row-text">
                  <strong>Claude Code</strong>
                  <span>{claudeHint}</span>
                </div>
                <button
                  type="button"
                  className="welcome-button"
                  disabled={disabled}
                  onClick={onCheckAgain}
                >
                  Check again
                </button>
              </li>
            )}
            {account(
              "openrouter",
              "openrouter",
              "OpenRouter",
              "Free models to start with. Sign in, no key to copy.",
            )}
            {!chatGptListed &&
              account("chatgpt", "openai", "ChatGPT", "Sign in with your ChatGPT account.")}
            {account("grok", "xai", "Grok", "Sign in with your Grok account.")}
            {local.ollama &&
              localModel("Ollama", local.ollama, () => {
                void flow.connectProvider({
                  provider: "ollama",
                  local: "ollama",
                  model: local.ollama!,
                });
              })}
            {local.lmstudio &&
              localModel("LM Studio", local.lmstudio, () => {
                void flow.connectProvider({
                  provider: "openai-compatible",
                  local: "lmstudio",
                  model: local.lmstudio!,
                });
              })}
          </ul>
          <form
            className="welcome-key"
            onSubmit={(event) => {
              event.preventDefault();
              if (disabled || (needsKey && !key.trim())) return;
              void flow
                .connectProvider({ provider, ...(needsKey ? { key: key.trim() } : {}) })
                .then((connected) => connected && setKey(""));
            }}
          >
            <select
              aria-label="Provider"
              value={provider}
              disabled={disabled}
              onChange={(event) => setProvider(event.target.value as LLMProviderType)}
            >
              {KEY_PROVIDERS.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
            {needsKey ? (
              <input
                type="password"
                aria-label="API key"
                placeholder="API key"
                autoComplete="off"
                value={key}
                disabled={disabled}
                onChange={(event) => setKey(event.target.value)}
              />
            ) : (
              <span className="welcome-note">Uses the AWS sign-in on this computer.</span>
            )}
            <button
              type="submit"
              className="welcome-button"
              disabled={disabled || (needsKey && !key.trim())}
            >
              {flow.connecting ? "Checking…" : "Use key"}
            </button>
            {flow.connecting && (
              <button
                type="button"
                className="onboarding-route-link"
                onClick={() => flow.cancelAccountSignIn()}
              >
                Cancel
              </button>
            )}
          </form>
          {needsKey && site && (
            <p className="welcome-note">
              Get a key from{" "}
              <a href={site.url} target="_blank" rel="noopener noreferrer">
                {site.label}
              </a>
              .{site.note ? ` ${site.note}` : ""}
            </p>
          )}
          {helpers.length > 0 && (
            <p className="welcome-note">
              Also installed here:{" "}
              {helpers.map((agent) => EXTERNAL_RUNTIME_AGENT_LABELS[agent]).join(", ")}. With Full
              access on, you can ask CoWork to hand work to one of them.
            </p>
          )}
        </div>
      )}
    </>
  );
}
