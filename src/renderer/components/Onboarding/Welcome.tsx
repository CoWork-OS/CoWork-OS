import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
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
import { CONNECTED_AGENT_PROGRAM_LABELS } from "../../../shared/connected-agents";
import { useConnectedAgents } from "../../connected-agents/use-connected-agents";
import type { useOnboardingFlow } from "../../hooks/useOnboardingFlow";
import { LLMProviderIcon } from "../llm-provider-icons";
import { FindProjects } from "./FindProjects";
import { describeUsage, useFindProjects } from "./find-projects-state";
import { readFirstTaskAccess } from "./first-task-access";
import { FoundAccountRows, listFoundAccounts, useFoundAccounts } from "./FoundAccounts";
import { MoreAgents } from "./MoreAgents";
import { OfflineExample } from "./OfflineExample";
import { getBuiltinAccessProfile } from "../../../shared/access-profiles";
import { describeClaudeCodeAccess } from "../../claude-code/composer";
import { providerAccess } from "../MainContent/ProviderCapacity";
import { checkoutAccessDescription } from "../MainContent/repository-launch";
import "./welcome.css";

const ConnectedAgentsSettings = lazy(() =>
  import("../ConnectedAgentsSettings").then((module) => ({
    default: module.ConnectedAgentsSettings,
  })),
);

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
  provider?: { type: LLMProviderType; name: string; model: string; access: string };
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
        const model = config.models?.find((entry) => entry.key === config.currentModel);
        setAccess({
          ready,
          ...(ready && provider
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
  const accounts = useFoundAccounts(signingIn !== null);
  const { found } = accounts;
  const listed = listFoundAccounts(found);
  const access = useCurrentAccess(
    [signingIn, onboarding.connecting, listed.claudeInUse, listed.chatGptInUse].join(),
  );
  const installed = useInstalledAgents();
  const connected = useConnectedAgents();
  const direct =
    connected?.programs.filter((entry) => entry.installed).map((entry) => entry.program) ?? [];
  const readyProgram = connected?.agents.some(
    (agent) =>
      agent.enabled &&
      agent.status.state === "ready" &&
      direct.some((program) => program === agent.program),
  );
  const [programsOpen, setProgramsOpen] = useState(false);
  const search = useFindProjects();
  const [moreOpen, setMoreOpen] = useState<boolean | null>(null);

  const settled = found !== null && access !== null;
  const nothingFound = settled && !listed.claude && !listed.chatGpt && !access.provider;
  const connectFirst = onboarding.currentText !== "" && access?.ready === false;
  const starting = onboarding.preparingFirstResult || onboarding.state !== "first_result";
  const busy = starting || signingIn !== null || onboarding.connecting || search.busy === "adding";
  const hasText = text.trim() !== "";
  const otherProvider = access?.provider && !listed.chatGptInUse ? access.provider : undefined;

  const helpers = installed.filter(
    (agent) => agent !== "claude" && !direct.some((program) => program === agent),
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
              <span>
                {otherProvider.access} · {otherProvider.model}
              </span>
            </div>
            <span className="found-accounts-ready">
              <span aria-hidden="true">✓</span> Ready
            </span>
          </div>
        )}
        {settled &&
          installed.includes("claude") &&
          !listed.claude &&
          !(moreOpen ?? connectFirst) && (
            <p className="welcome-note welcome-helpers">
              <strong>Claude Code</strong> is installed and needs setup.{" "}
              <button
                type="button"
                className="onboarding-route-link"
                disabled={busy}
                onClick={() => setMoreOpen(true)}
              >
                Review setup
              </button>
            </p>
          )}
        {helpers.length > 0 && (
          <p className="welcome-note welcome-helpers">
            <strong>Installed helpers</strong> ·{" "}
            {helpers.map((agent) => EXTERNAL_RUNTIME_AGENT_LABELS[agent]).join(", ")}. Helpers use
            their own sign-ins for delegated work with Full access.
            {helpers.includes("codex") &&
              !direct.includes("codex-acp") &&
              " A direct Codex session requires the separate Codex ACP adapter."}
          </p>
        )}
        {Boolean(direct.length) && connected && (
          <div className="welcome-installed-programs">
            <p className="welcome-note">
              <strong>Installed programs</strong> ·{" "}
              {direct.map((program) => CONNECTED_AGENT_PROGRAM_LABELS[program]).join(", ")}{" "}
              <button
                type="button"
                className="onboarding-route-link"
                disabled={busy}
                aria-expanded={programsOpen}
                onClick={() => setProgramsOpen((open) => !open)}
              >
                {programsOpen ? "Close setup" : "Review programs"}
              </button>
            </p>
            {readyProgram && !access?.ready && !hasText && (
              <p className="welcome-note">
                Open the workspace to choose a program in New session or Build. Each requires your
                confirmation of Full access.
              </p>
            )}
            {programsOpen && (
              <Suspense fallback={<p role="status">Loading program setup…</p>}>
                <ConnectedAgentsSettings onboarding={connected} />
              </Suspense>
            )}
          </div>
        )}
        {settled && (
          <MoreAgents
            flow={onboarding}
            open={moreOpen ?? connectFirst}
            onOpen={setMoreOpen}
            title={nothingFound ? "Connect an account, API or local model" : "More ways to connect"}
            claude={found.claude}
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
                  {listed.claudeInUse
                    ? "Claude Code"
                    : listed.chatGptInUse
                      ? "ChatGPT"
                      : access.provider?.name}
                </strong>
                {" · "}
                {accessProfile.label} ·{" "}
                {listed.claudeInUse
                  ? describeClaudeCodeAccess(accessProfile)
                  : checkoutAccessDescription(accessProfile)}
              </>
            ) : readyProgram ? (
              "Use your added programs in the workspace. In New session, choose a program and confirm Full access. This first task needs a model or Claude Code."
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
              Explore CoWork OS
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
                  : access?.ready === false && readyProgram
                    ? "Open workspace"
                    : access?.ready === false
                      ? "Start without AI"
                      : "Start"}
        </button>
      </footer>
    </main>
  );
}
