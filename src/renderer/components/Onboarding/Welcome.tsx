import { useEffect, useState, type ReactNode } from "react";
import { Mic, Square } from "lucide-react";
import { ONBOARDING_FIRST_TASK_PROMPT } from "../../../shared/onboarding";
import type { ExternalRuntimeAgent, LLMProviderType } from "../../../shared/types";
import { hasHostMethods } from "../../host/browser-capabilities";
import type { useOnboardingFlow } from "../../hooks/useOnboardingFlow";
import { LLMProviderIcon } from "../llm-provider-icons";
import { FindProjects } from "./FindProjects";
import { describeUsage, useFindProjects } from "./find-projects-state";
import { readFirstTaskAccess } from "./first-task-access";
import { FoundAccountRows, listFoundAccounts, useFoundAccounts } from "./FoundAccounts";
import { MoreAgents } from "./MoreAgents";
import "./welcome.css";

interface WelcomeProps {
  onboarding: ReturnType<typeof useOnboardingFlow>;
  notice?: string;
  text: string;
  onText: (text: string) => void;
  /** What starting does with the text: a new task, or another try of the one that got no answer. */
  action?: string;
  voice: { state: string; toggle: () => void } | null;
  voiceError: string | null;
  onStartTask: () => void;
  onCancelTask: () => void;
  onExplore: () => void;
  onPersonalize: () => void;
}

interface CurrentAccess {
  ready: boolean;
  /** The connected provider, unless it is Claude Code. */
  provider?: { type: LLMProviderType; name: string };
}

/** What a task would run with now. Read again whenever something on the page changed it. */
function useCurrentAccess(changed: string): CurrentAccess | null {
  const [access, setAccess] = useState<CurrentAccess | null>(null);
  useEffect(() => {
    let current = true;
    void Promise.all([readFirstTaskAccess(), window.electronAPI.getLLMConfigStatus()])
      .then(([{ ready, route }, config]) => {
        if (!current) return;
        const provider =
          "providerType" in route
            ? config.providers.find((entry) => entry.type === route.providerType)
            : undefined;
        setAccess({ ready, ...(ready && provider ? { provider } : {}) });
      })
      .catch(() => current && setAccess({ ready: false }));
    return () => {
      current = false;
    };
  }, [changed]);
  return access;
}

function useInstalledAgents(): ExternalRuntimeAgent[] {
  const [agents, setAgents] = useState<ExternalRuntimeAgent[]>([]);
  useEffect(() => {
    if (!hasHostMethods("listInstalledAgents")) return;
    let current = true;
    window.electronAPI.listInstalledAgents!()
      .then((list) => current && setAgents(list))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);
  return agents;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="welcome-section" aria-label={title}>
      <h2>{title}</h2>
      <div>{children}</div>
    </section>
  );
}

/** The whole first start on one page: the AI to use, the projects to bring in, a first task. */
export function Welcome({
  onboarding,
  notice,
  text,
  onText,
  action,
  voice,
  voiceError,
  onStartTask,
  onCancelTask,
  onExplore,
  onPersonalize,
}: WelcomeProps) {
  const signingIn = onboarding.accountSignInLoading;
  const accounts = useFoundAccounts(signingIn !== null);
  const { found } = accounts;
  const listed = listFoundAccounts(found);
  const access = useCurrentAccess(
    [signingIn, onboarding.connecting, listed.claudeInUse, listed.chatGptInUse].join(),
  );
  const installed = useInstalledAgents();
  const search = useFindProjects();
  const [moreOpen, setMoreOpen] = useState<boolean | null>(null);

  const settled = found !== null && access !== null;
  const nothingFound = settled && !listed.claude && !listed.chatGpt && !access.provider;
  const connectFirst = onboarding.currentText !== "" && access?.ready === false;
  const starting = onboarding.preparingFirstResult || onboarding.state !== "first_result";
  const busy = starting || signingIn !== null || onboarding.connecting || search.busy === "adding";
  const hasText = text.trim() !== "";
  const otherProvider = access?.provider && !listed.chatGptInUse ? access.provider : undefined;

  const sources = [
    installed.includes("claude") && "Claude Code",
    installed.includes("codex") && "Codex",
  ]
    .filter(Boolean)
    .join(" and ");
  const usage = Object.fromEntries(
    (search.found?.usage ?? []).map((entry) => [entry.agent, describeUsage(entry, Date.now())]),
  );

  /** The ticked projects are added first, so a failure is seen here and not lost. */
  const leave = (next: () => void) => {
    if (search.chosen.size === 0) next();
    else void search.add().then((added) => added && next());
  };

  return (
    <main className="welcome">
      <header>
        <h1>Welcome to CoWork</h1>
        <p>Choose what CoWork works with. You can change all of it later in Settings.</p>
      </header>

      <Section title="AI">
        <FoundAccountRows
          {...accounts}
          bare
          signingIn={signingIn === "chatgpt"}
          disabled={busy}
          usage={usage}
          onConnectChatGPT={() => void onboarding.signInWithAccount("chatgpt", { stay: true })}
          onCancelSignIn={onboarding.cancelAccountSignIn}
          onClaudeCode={onboarding.confirmClaudeCode}
        />
        {otherProvider && (
          <div className="welcome-row">
            <LLMProviderIcon provider={otherProvider.type} size={18} />
            <div className="welcome-row-text">
              <strong>{otherProvider.name}</strong>
              <span>Connected</span>
            </div>
            <span className="found-accounts-ready">
              <span aria-hidden="true">✓</span> Ready
            </span>
          </div>
        )}
        {settled && (
          <MoreAgents
            flow={onboarding}
            open={moreOpen ?? (nothingFound || connectFirst)}
            onOpen={setMoreOpen}
            title={nothingFound ? "Add an AI account" : "Add more agents"}
            claude={found.claude}
            chatGptListed={listed.chatGpt}
            installed={installed}
            disabled={busy}
            onCheckAgain={accounts.checkAgain}
          />
        )}
        {onboarding.accountSignInError && (
          <p className="welcome-error" role="alert">
            {onboarding.accountSignInError}
          </p>
        )}
      </Section>

      {sources && hasHostMethods("findProjects", "addFoundProjects") && (
        <Section title="Projects">
          <FindProjects search={search} sources={sources} disabled={busy} />
        </Section>
      )}

      <Section title="First task">
        <div className="welcome-task">
          <textarea
            aria-label="Your first task"
            rows={2}
            placeholder="What would you like to get done? You can also leave this empty."
            value={text}
            disabled={busy}
            onChange={(event) => onText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (hasText && !busy) leave(onStartTask);
            }}
          />
          {voice && (
            <button
              type="button"
              className="welcome-voice"
              aria-label={voice.state === "recording" ? "Stop recording" : "Use voice input"}
              disabled={busy || voice.state === "processing"}
              onClick={voice.toggle}
            >
              {voice.state === "recording" ? <Square size={16} /> : <Mic size={16} />}
            </button>
          )}
        </div>
        {!hasText && (
          <button
            type="button"
            className="onboarding-route-link"
            disabled={busy}
            onClick={() => onText(ONBOARDING_FIRST_TASK_PROMPT)}
          >
            Try an example
          </button>
        )}
        {(notice || voiceError) && (
          <p className="welcome-error" role="alert">
            {notice || voiceError}
          </p>
        )}
      </Section>

      <footer>
        <button
          type="button"
          className="onboarding-route-link"
          disabled={busy}
          onClick={() => leave(onPersonalize)}
        >
          Personalize first
        </button>
        <p role="status">{starting ? "" : onboarding.currentText}</p>
        {onboarding.preparingFirstResult ? (
          <button type="button" className="onboarding-route-link" onClick={onCancelTask}>
            Cancel task
          </button>
        ) : (
          hasText &&
          !starting && (
            <button
              type="button"
              className="onboarding-route-link"
              disabled={search.busy === "adding"}
              onClick={() => leave(onExplore)}
            >
              Explore CoWork
            </button>
          )
        )}
        <button
          type="button"
          className="welcome-start"
          disabled={busy}
          onClick={() => leave(hasText ? onStartTask : onExplore)}
        >
          {onboarding.preparingFirstResult
            ? "Checking AI access…"
            : starting
              ? "Starting…"
              : search.busy === "adding"
                ? "Adding projects…"
                : hasText
                  ? action === "retry"
                    ? "Retry task"
                    : "Start task"
                  : access?.ready === false
                    ? "Start without AI"
                    : "Start"}
        </button>
      </footer>
    </main>
  );
}
