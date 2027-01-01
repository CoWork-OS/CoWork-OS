import { useEffect, useState, type ReactNode } from "react";
import { Mic, Square } from "lucide-react";
import {
  ONBOARDING_FIRST_TASK_OPTIONS,
  ONBOARDING_FIRST_TASK_PROMPT,
} from "../../../shared/onboarding";
import {
  EXTERNAL_RUNTIME_AGENT_LABELS,
  type ExternalRuntimeAgent,
  type LLMProviderType,
} from "../../../shared/types";
import { hasHostMethods } from "../../host/browser-capabilities";
import { useConnectedAgents } from "../../connected-agents/use-connected-agents";
import { LocalModels } from "../../local-models/LocalModels";
import { localModelsAvailable, useLocalModelSelection } from "../../local-models/use-local-models";
import type { useOnboardingFlow } from "../../hooks/useOnboardingFlow";
import { LLMProviderIcon } from "../llm-provider-icons";
import { FindProjects } from "./FindProjects";
import { describeUsage, useFindProjects } from "./find-projects-state";
import { readFirstTaskAccess } from "./first-task-access";
import { FoundAccountRows, listFoundAccounts, useFoundAccounts } from "./FoundAccounts";
import { InstalledAgents, listAgentRows } from "./InstalledAgents";
import { claudeCodeSetupHint, MoreAgents } from "./MoreAgents";
import { OfflineExample } from "./OfflineExample";
import { getBuiltinAccessProfile } from "../../../shared/access-profiles";
import { capitalized } from "../../../shared/code-host";
import { askFirstWords } from "../../../shared/connected-agents";
import { describeClaudeCodeAccess } from "../../claude-code/composer";
import { providerAccess } from "../MainContent/ProviderCapacity";
import { checkoutAccessDescription } from "../MainContent/repository-launch";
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
  /** The person's own agent, when one was chosen instead of a provider. */
  agent?: string;
  /** Why the chosen agent can't take the first task. */
  problem?: string;
  /** The connected provider, also while an agent is used instead. */
  provider?: { type: LLMProviderType; name: string; model: string; access: string };
}

/** What a task would run with now. Read again whenever something on the page changed it. */
function useCurrentAccess(changed: string): CurrentAccess | null {
  const [access, setAccess] = useState<CurrentAccess | null>(null);
  useEffect(() => {
    let current = true;
    void Promise.all([readFirstTaskAccess(), window.electronAPI.getLLMConfigStatus()])
      .then(([{ ready, agent, problem }, config]) => {
        if (!current) return;
        const provider = config.providers.find(
          (entry) => entry.type === config.currentProvider && entry.configured,
        );
        const model = config.models?.find((entry) => entry.key === config.currentModel);
        setAccess({
          ready,
          agent,
          problem,
          ...(provider
            ? {
                provider: {
                  type: provider.type,
                  name: provider.name,
                  model: model?.displayName ?? config.currentModel,
                  access: providerAccess(provider.type, model).label,
                },
              }
            : {}),
        });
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
  const [localModelChanges, setLocalModelChanges] = useState(0);
  useLocalModelSelection((selectedId) => {
    if (selectedId) onboarding.confirmLocalModel();
    setLocalModelChanges((count) => count + 1);
  });
  const accounts = useFoundAccounts(signingIn !== null, localModelChanges);
  const connected = useConnectedAgents();
  const agents = listAgentRows(connected);
  const chosenAgent = connected?.agents.find(
    (agent) => agent.id === connected.chosen && agent.enabled,
  );
  const access = useCurrentAccess(
    [
      signingIn,
      onboarding.connecting,
      accounts.found?.claude?.newSession.chosen,
      accounts.found?.claude?.status?.signedIn,
      accounts.found?.chatGptReady,
      chosenAgent?.id,
      chosenAgent?.status.state,
      chosenAgent?.status.cannotAsk,
      localModelChanges,
    ].join(),
  );
  const found = accounts.found && { ...accounts.found, agentChosen: access?.agent !== undefined };
  const listed = listFoundAccounts(found);
  // Claude Code goes first when both were chosen, also while it is signed out: tasks go to it.
  const claudeChosen = found?.claude?.enabled && found.claude.newSession.chosen;
  const agentInUse = claudeChosen ? undefined : chosenAgent;
  const installed = useInstalledAgents();
  const search = useFindProjects();
  const [moreOpen, setMoreOpen] = useState<boolean | null>(null);

  const settled = found !== null && access !== null;
  const claudeHint =
    settled && installed.includes("claude") && !listed.claude
      ? (claudeCodeSetupHint(found.claude) ?? "It could not be checked.")
      : null;
  const nothingFound =
    settled &&
    !listed.claude &&
    !listed.chatGpt &&
    !claudeHint &&
    !access.provider &&
    agents.length === 0;
  const connectFirst = onboarding.currentText !== "" && access?.ready === false && !access.problem;
  const starting = onboarding.preparingFirstResult || onboarding.state !== "first_result";
  const busy = starting || signingIn !== null || onboarding.connecting || search.busy === "adding";
  const hasText = text.trim() !== "";
  // The reason is shown above the request. A retry repeats a start that was already admitted.
  const cannotStart = hasText && action !== "retry" && Boolean(access?.problem);
  const showsLocalModels = localModelsAvailable();
  // ChatGPT has its own row above, and a model on this computer below.
  const otherProvider =
    found?.chatGptReady || (showsLocalModels && access?.provider?.type === "this-computer")
      ? undefined
      : access?.provider;

  const helpers = installed.filter(
    (agent) =>
      agent !== "claude" &&
      !(agent === "codex" && listed.chatGpt) &&
      !agents.some(({ program }) => program === agent),
  );
  const accessProfile = getBuiltinAccessProfile(ONBOARDING_FIRST_TASK_OPTIONS.accessProfileId);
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
        <h1>Welcome to CoWork OS</h1>
        <p>Choose where to run your first task, or explore without connecting AI.</p>
        <OfflineExample onUse={hasText ? undefined : onText} disabled={busy} />
      </header>

      <Section title="AI">
        <FoundAccountRows
          {...accounts}
          found={found}
          bare
          signingIn={signingIn === "chatgpt"}
          disabled={busy}
          usage={usage}
          onConnectChatGPT={() => void onboarding.signInWithAccount("chatgpt", { stay: true })}
          onUseChatGPT={() => void onboarding.returnToProvider("openai")}
          onCancelSignIn={onboarding.cancelAccountSignIn}
          onClaudeCode={() => onboarding.confirmOwnAgent("Claude Code")}
        />
        {otherProvider && (
          <div className="welcome-row">
            <LLMProviderIcon provider={otherProvider.type} size={18} />
            <div className="welcome-row-text">
              <strong>{otherProvider.name}</strong>
              <span>
                {otherProvider.access} · {otherProvider.model}
              </span>
            </div>
            {access?.agent !== undefined ? (
              <button
                type="button"
                className="welcome-button"
                aria-label={`Use ${otherProvider.name}`}
                disabled={busy}
                onClick={() => void onboarding.returnToProvider(otherProvider.type)}
              >
                Use
              </button>
            ) : (
              <span className="found-accounts-ready">
                <span aria-hidden="true">✓</span> Ready
              </span>
            )}
          </div>
        )}
        {claudeHint && (
          <div className="welcome-row">
            <LLMProviderIcon provider="claude-code" size={18} />
            <div className="welcome-row-text">
              <strong>Claude Code</strong>
              <span>{claudeHint}</span>
            </div>
            <button
              type="button"
              className="welcome-button"
              aria-label="Check again: Claude Code"
              disabled={busy}
              onClick={accounts.checkAgain}
            >
              Check again
            </button>
          </div>
        )}
        {connected && agents.length > 0 && (
          <InstalledAgents
            state={connected}
            inUse={agentInUse?.id ?? null}
            choice={claudeChosen ? "claude-code" : (chosenAgent?.id ?? "")}
            disabled={busy}
            onChosen={onboarding.confirmOwnAgent}
          />
        )}
        {settled && showsLocalModels && (
          <LocalModels
            place="welcome"
            disabled={busy}
            showsProblems={nothingFound}
            isAgentChosen={access.agent !== undefined}
          />
        )}
        {helpers.length > 0 && (
          <p className="welcome-note welcome-helpers">
            Also installed:{" "}
            {helpers.map((agent) => EXTERNAL_RUNTIME_AGENT_LABELS[agent]).join(", ")}. Your sessions
            can hand work to {helpers.length > 1 ? "them" : "it"}.
          </p>
        )}
        {settled && (
          <MoreAgents
            flow={onboarding}
            open={moreOpen ?? connectFirst}
            onOpen={setMoreOpen}
            title={nothingFound ? "Connect an account, API or local model" : "More ways to connect"}
            claude={claudeHint ? null : found.claude}
            chatGptListed={listed.chatGpt}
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
        {settled && (
          <p className="welcome-note welcome-first-route" role="status">
            {access.ready && accessProfile ? (
              <>
                <strong>
                  {access.agent ?? (listed.chatGptInUse ? "ChatGPT" : access.provider?.name)}
                </strong>
                {" · "}
                {accessProfile.label} ·{" "}
                {listed.claudeInUse
                  ? describeClaudeCodeAccess(accessProfile)
                  : agentInUse
                    ? capitalized(askFirstWords(agentInUse.program))
                    : checkoutAccessDescription(accessProfile)}
              </>
            ) : access.problem ? (
              access.problem
            ) : (
              "No AI connected. You can explore now and choose Connect AI in the message box later."
            )}
          </p>
        )}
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
              if (hasText && !busy && !cannotStart) leave(onStartTask);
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
        <p role="status">
          {starting || onboarding.currentText === access?.problem ? "" : onboarding.currentText}
        </p>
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
              Explore CoWork OS
            </button>
          )
        )}
        <button
          type="button"
          className="welcome-start"
          disabled={busy || cannotStart}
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
                  : access?.ready === false && agentInUse
                    ? "Open workspace"
                    : access?.ready === false
                      ? "Start without AI"
                      : "Start"}
        </button>
      </footer>
    </main>
  );
}
