import { useCallback, useEffect, useState } from "react";
import {
  CLAUDE_CODE_DISCLOSURE,
  CLAUDE_CODE_DISCLOSURE_VERSION,
  isClaudeCodeReady,
  type ClaudeCodeSignInMethod,
  type ClaudeCodeState,
} from "../../../shared/claude-code-runtime";
import type { CodexSignIn, HistoryAgent } from "../../../shared/onboarding";
import {
  announceClaudeCodeState,
  claudeCodeAvailable,
  keepClaudeCodeNewSession,
  onClaudeCodeState,
} from "../../claude-code/use-claude-code";
import { hasHostMethods } from "../../host/browser-capabilities";
import { LLMProviderIcon } from "../llm-provider-icons";
import { capacityAge, planCapacity } from "../MainContent/ProviderCapacity";
import { AgentNotice } from "./AgentNotice";
import "./found-accounts.css";

const CLAUDE_CODE_DETAIL: Record<ClaudeCodeSignInMethod, string> = {
  claude_account: "Signed in with your Claude account",
  api_key: "Signed in with an API key, which is billed for use",
  long_lived_token: "Signed in with a long-lived token",
  cloud: "Signed in through a cloud provider",
  other: "Signed in",
  none: "Not signed in",
};

export interface FoundAccountsState {
  claude: ClaudeCodeState | null;
  codex: CodexSignIn;
  /** CoWork's own Sign in with ChatGPT is done, and ChatGPT is the current provider. */
  chatGptReady: boolean;
  /** New sessions start in Claude Code or another agent, so ChatGPT is not in use. */
  agentChosen?: boolean;
}

interface FoundAccountsProps {
  signingIn: boolean;
  error?: string | null;
  disabled?: boolean;
  onConnectChatGPT: () => void;
  onCancelSignIn?: () => void;
  /** Goes back to the connected ChatGPT account from an agent. */
  onUseChatGPT?: () => void;
  onClaudeCode: () => void;
  /** The provider step only: goes on with an account that is already in use. */
  onContinue?: (account: "claude" | "chatgpt") => void;
  /** Recent use, by agent, once someone asked to see it. */
  usage?: Partial<Record<HistoryAgent, string>>;
  /** Without its own heading, where the page has one. */
  bare?: boolean;
}

async function readChatGptReady(): Promise<boolean> {
  const [config, settings] = await Promise.all([
    window.electronAPI.getLLMConfigStatus(),
    window.electronAPI.getLLMSettings(),
  ]);
  return (
    config.currentProvider === "openai" &&
    settings.openai?.authMethod === "oauth" &&
    config.providers.some((provider) => provider.type === "openai" && provider.configured)
  );
}

/** Asks Claude Code and Codex whether they are signed in. Null until both have answered. */
export function useFoundAccounts(signingIn: boolean, localModelChanges = 0) {
  const [found, setFound] = useState<FoundAccountsState | null>(null);
  const [checks, setChecks] = useState(0);

  useEffect(() => {
    let current = true;
    setFound(null);
    void Promise.all([
      claudeCodeAvailable() ? window.electronAPI.checkClaudeCode!().catch(() => null) : null,
      hasHostMethods("checkCodexSignIn")
        ? window.electronAPI.checkCodexSignIn!().catch((): CodexSignIn => "none")
        : ("none" as const),
      readChatGptReady().catch(() => false),
    ]).then(([claude, codex, chatGptReady]) => {
      if (current) setFound({ claude, codex, chatGptReady });
    });
    return () => {
      current = false;
    };
  }, [checks]);

  // Signing in to ChatGPT changes the provider and takes the choice away from Claude Code, and so
  // does a model that is ready on this computer.
  useEffect(() => {
    if (signingIn) return;
    let current = true;
    void Promise.all([
      readChatGptReady().catch(() => false),
      claudeCodeAvailable() ? window.electronAPI.getClaudeCodeState!().catch(() => null) : null,
    ]).then(([chatGptReady, claude]) => {
      if (!current) return;
      setFound((known) => known && { ...known, chatGptReady, claude: claude ?? known.claude });
    });
    return () => {
      current = false;
    };
  }, [signingIn, localModelChanges]);

  const setClaude = useCallback(
    (claude: ClaudeCodeState) => setFound((known) => known && { ...known, claude }),
    [],
  );
  // Choosing another agent takes the choice away from Claude Code too.
  useEffect(() => onClaudeCodeState(setClaude), [setClaude]);
  const checkAgain = useCallback(() => setChecks((count) => count + 1), []);
  return { found, setClaude, checkAgain };
}

/** Which rows there are, so the page can say what to do when there are none. */
export function listFoundAccounts(found: FoundAccountsState | null) {
  const status = found?.claude?.status;
  const claudeInUse = isClaudeCodeReady(found?.claude) && found!.claude!.newSession.chosen;
  const chatGptInUse = Boolean(found?.chatGptReady && !claudeInUse && !found.agentChosen);
  return {
    claude: Boolean(status?.installed && status.supported && status.signedIn),
    claudeInUse,
    chatGpt: Boolean(found && (found.codex === "chatgpt" || found.chatGptReady)),
    chatGptInUse,
  };
}

/** The AI subscriptions already signed in on this computer, each with one step to use it. */
export function FoundAccounts(props: FoundAccountsProps) {
  return <FoundAccountRows {...props} {...useFoundAccounts(props.signingIn)} />;
}

export function FoundAccountRows(
  props: FoundAccountsProps & Pick<ReturnType<typeof useFoundAccounts>, "found" | "setClaude">,
) {
  const { found, setClaude } = props;
  const [showNotice, setShowNotice] = useState(false);
  const [failed, setFailed] = useState("");

  const pickClaudeCode = async () => {
    setFailed("");
    try {
      const current = found?.claude;
      if (!current) return;
      const enabled = current.enabled
        ? current
        : await window.electronAPI.setClaudeCodeEnabled!({
            enabled: true,
            acceptedDisclosureVersion: CLAUDE_CODE_DISCLOSURE_VERSION,
          });
      announceClaudeCodeState(enabled);
      setClaude(enabled);
      setClaude(await keepClaudeCodeNewSession(enabled, { chosen: true }));
      setShowNotice(false);
      props.onClaudeCode();
    } catch (error) {
      setFailed(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <FoundAccountsView
      {...props}
      found={found}
      error={failed || props.error}
      showNotice={showNotice}
      onShowNotice={setShowNotice}
      onUseClaudeCode={() => {
        if (found?.claude?.enabled) void pickClaudeCode();
        else setShowNotice(true);
      }}
      onAccept={() => void pickClaudeCode()}
    />
  );
}

export function FoundAccountsView({
  found,
  signingIn,
  error,
  disabled,
  showNotice,
  onShowNotice,
  onUseClaudeCode,
  onAccept,
  onConnectChatGPT,
  onUseChatGPT,
  onCancelSignIn,
  onContinue,
  usage,
  bare,
}: Omit<FoundAccountsProps, "onClaudeCode"> & {
  found: FoundAccountsState | null;
  showNotice: boolean;
  onShowNotice: (show: boolean) => void;
  onUseClaudeCode: () => void;
  onAccept: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  const limits = found?.claude?.limits;
  useEffect(() => {
    if (!limits?.checkedAt && !limits?.notice) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [limits]);
  const plan = limits && planCapacity(limits, now);
  const {
    claude: claudeFound,
    claudeInUse,
    chatGpt: chatGptFound,
    chatGptInUse,
  } = listFoundAccounts(found);

  if (!found) {
    return (
      <p className="found-accounts-checking" role="status">
        Looking for AI subscriptions on this computer…
      </p>
    );
  }
  if (!claudeFound && !chatGptFound) return null;
  const switchToChatGPT = found.chatGptReady && !chatGptInUse && onUseChatGPT;

  return (
    <section className="found-accounts" aria-label="Found on this computer">
      {!bare && <h2>Found on this computer</h2>}
      <ul>
        {claudeFound && (
          <li>
            <div className="found-accounts-row">
              <LLMProviderIcon provider="claude-code" size={18} />
              <div className="found-accounts-text">
                <strong>Claude Code</strong>
                <span>Installed program · {CLAUDE_CODE_DETAIL[found.claude!.status!.method]}</span>
                {plan && (
                  <span>
                    {plan.summary} · {plan.detail}
                    {capacityAge(plan, now)}
                  </span>
                )}
                {usage?.claude && <span>{usage.claude}</span>}
              </div>
              {claudeInUse ? (
                <InUse onContinue={onContinue && (() => onContinue("claude"))} />
              ) : (
                !showNotice && (
                  <button
                    type="button"
                    className="onboarding-route-secondary"
                    aria-label="Use Claude Code"
                    disabled={disabled || signingIn}
                    onClick={onUseClaudeCode}
                  >
                    Use
                  </button>
                )
              )}
            </div>
            {showNotice && !claudeInUse && (
              <AgentNotice
                lines={CLAUDE_CODE_DISCLOSURE}
                accept="I have read this and want to use my own Claude Code in CoWork OS."
                disabled={disabled}
                onAccept={onAccept}
                onCancel={() => onShowNotice(false)}
              />
            )}
          </li>
        )}
        {chatGptFound && (
          <li>
            <div className="found-accounts-row">
              <LLMProviderIcon provider="openai" size={18} />
              <div className="found-accounts-text">
                <strong>ChatGPT</strong>
                <span>
                  {chatGptInUse || switchToChatGPT
                    ? "Connected account · Uses your ChatGPT plan"
                    : signingIn
                      ? "Finish signing in in your browser"
                      : "Signed in to Codex here. Connect it to use your ChatGPT plan."}
                </span>
                {usage?.codex && <span>{usage.codex}</span>}
              </div>
              {chatGptInUse ? (
                <InUse onContinue={onContinue && (() => onContinue("chatgpt"))} />
              ) : signingIn ? (
                <button type="button" className="onboarding-route-link" onClick={onCancelSignIn}>
                  Cancel
                </button>
              ) : switchToChatGPT ? (
                <button
                  type="button"
                  className="onboarding-route-secondary"
                  aria-label="Use ChatGPT"
                  disabled={disabled}
                  onClick={onUseChatGPT}
                >
                  Use
                </button>
              ) : (
                <button
                  type="button"
                  className="onboarding-route-secondary"
                  aria-label="Connect ChatGPT"
                  disabled={disabled}
                  onClick={onConnectChatGPT}
                >
                  Connect
                </button>
              )}
            </div>
          </li>
        )}
      </ul>
      {error && (
        <p className="found-accounts-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function InUse({ onContinue }: { onContinue?: () => void }) {
  if (onContinue) {
    return (
      <button type="button" className="onboarding-route-secondary" onClick={onContinue}>
        Continue
      </button>
    );
  }
  return (
    <span className="found-accounts-ready">
      <span aria-hidden="true">✓</span> Ready
    </span>
  );
}
