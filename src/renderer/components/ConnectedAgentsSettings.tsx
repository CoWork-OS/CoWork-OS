import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  agentVariableProblem,
  allowsAgentVariables,
  CONNECTED_AGENT_LINKS,
  CONNECTED_AGENT_NEEDS,
  CONNECTED_AGENT_NOTICE,
  CONNECTED_AGENT_PROGRAM_LABELS,
  INSTALLED_AGENT_SETUP,
  MAX_CONNECTED_AGENT_NAME,
  type ConnectedAgentAddition,
  type ConnectedAgentProgram,
  type ConnectedAgentsState,
  type ConnectedAgentStatus,
  type ConnectedAgentView,
} from "../../shared/connected-agents";
import {
  announceConnectedAgents,
  connectedAgentsAvailable,
} from "../connected-agents/use-connected-agents";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { AgentIcon } from "./AgentIcon";
import { AgentRegistry } from "./AgentRegistry";
import { TerminalCommand } from "./ClaudeCodeSettings";
import { SharedToolsSwitch } from "./SharedToolsSwitch";
import "./claude-code.css";
import "./connected-agents.css";

const DOCS_URL = "https://github.com/CoWork-OS/CoWork-OS/blob/main/docs/connected-agents.md";

/** One sentence on what the last check found, and what to do about it. */
export function describeAgentStatus(status: ConnectedAgentStatus): string {
  const version = status.version ? `Version ${status.version}` : "It";
  switch (status.state) {
    case "ready":
      return `${version} is ready.`;
    case "sign_in":
      return `${version} is installed but not signed in.`;
    case "not_installed":
      return "It was not found on this computer. Install it, then check again.";
    case "failed":
      return "The check failed.";
    default:
      return "Not checked yet.";
  }
}

type Act = (
  key: string,
  action: () => Promise<ConnectedAgentsState> | undefined,
) => Promise<boolean>;

function AgentVariables({ agent, act }: { agent: ConnectedAgentView; act: Act }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const problem = name ? agentVariableProblem(name) : null;
  return (
    <details className="connected-agent-variables">
      <summary>Environment variables ({agent.variables.length})</summary>
      <p className="settings-description">
        Given only to {agent.name}, for example an API key or another profile folder. Values are
        stored encrypted and are not shown again.
      </p>
      <ul>
        {agent.variables.map((variable) => (
          <li key={variable}>
            <code>{variable}</code>
            <button
              type="button"
              className="button-secondary button-small"
              aria-label={`Remove ${variable}`}
              onClick={() =>
                void act(agent.id, () =>
                  window.electronAPI.updateConnectedAgent?.({
                    id: agent.id,
                    removeVariable: variable,
                  }),
                )
              }
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!name || !value || problem) return;
          void act(agent.id, () =>
            window.electronAPI.updateConnectedAgent?.({
              id: agent.id,
              setVariable: { name, value },
            }),
          ).then((saved) => {
            if (!saved) return;
            setName("");
            setValue("");
          });
        }}
      >
        <input
          className="settings-input"
          aria-label="Variable name"
          placeholder="NAME"
          autoComplete="off"
          spellCheck={false}
          value={name}
          onChange={(event) => setName(event.target.value.trim())}
        />
        <input
          className="settings-input"
          type="password"
          aria-label="Variable value"
          placeholder="Value"
          autoComplete="off"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <button
          type="submit"
          className="button-secondary"
          disabled={!name || !value || problem !== null}
        >
          Save
        </button>
      </form>
      {problem && (
        <p className="claude-code-warning" role="alert">
          {problem}
        </p>
      )}
    </details>
  );
}

const cardId = (agentId: string) => `connected-agent-${agentId}`;

export function AgentCard({
  agent,
  busy,
  act,
}: {
  agent: ConnectedAgentView;
  /** What runs for this agent now. */
  busy: string | undefined;
  act: Act;
}) {
  const [name, setName] = useState(agent.name);
  const [removing, setRemoving] = useState(false);
  useEffect(() => setName(agent.name), [agent.name]);
  const { status } = agent;
  const setup = INSTALLED_AGENT_SETUP[agent.program];
  const checking = busy === "check" || busy === "signIn";
  const run = (kind: string, action: () => Promise<ConnectedAgentsState> | undefined) =>
    void act(`${agent.id}:${kind}`, action);
  return (
    <section id={cardId(agent.id)} className="connected-agent" aria-label={agent.name}>
      <div className="claude-code-row">
        <span className="connected-agent-title">
          <AgentIcon program={agent.program} size={18} />
          <input
            className="settings-input connected-agent-name"
            aria-label="Name"
            maxLength={MAX_CONNECTED_AGENT_NAME}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
            onBlur={() => {
              if (!name.trim()) setName(agent.name);
              else if (name.trim() !== agent.name) {
                run("name", () =>
                  window.electronAPI.updateConnectedAgent?.({ id: agent.id, name }),
                );
              }
            }}
          />
        </span>
        <span className="connected-agent-actions">
          <button
            type="button"
            className="button-secondary button-small"
            disabled={checking}
            onClick={() =>
              run("check", () => window.electronAPI.checkConnectedAgent?.({ id: agent.id }))
            }
          >
            {busy === "check" ? "Checking…" : "Check again"}
          </button>
          <button
            type="button"
            className="button-secondary button-small"
            onClick={() =>
              run("enabled", () =>
                window.electronAPI.updateConnectedAgent?.({
                  id: agent.id,
                  enabled: !agent.enabled,
                }),
              )
            }
          >
            {agent.enabled ? "Turn off" : "Turn on"}
          </button>
          <button
            type="button"
            className="button-secondary button-small"
            onClick={() => setRemoving(true)}
          >
            Remove
          </button>
        </span>
      </div>
      {removing && (
        <div className="claude-code-row" role="alert">
          <span>
            Remove {agent.name} and its variables from CoWork OS? Its program and account stay as
            they are.
          </span>
          <span className="connected-agent-actions">
            <button
              type="button"
              className="button-secondary button-small"
              onClick={() => setRemoving(false)}
            >
              Keep
            </button>
            <button
              type="button"
              className="button-danger button-small"
              onClick={() =>
                run("remove", () => window.electronAPI.removeConnectedAgent?.({ id: agent.id }))
              }
            >
              Remove
            </button>
          </span>
        </div>
      )}
      <p
        className={
          status.state === "ready" || status.state === "unchecked" || checking
            ? "settings-description"
            : "claude-code-warning"
        }
        role="status"
      >
        {checking
          ? "Asking the agent. This can take half a minute."
          : `${agent.enabled ? "" : "Turned off. "}${describeAgentStatus(status)}`}
        {!checking && status.message ? ` It said: ${status.message}` : ""}
      </p>
      {setup && (
        <p className="settings-description">
          {setup.description} {status.state === "sign_in" && !checking ? setup.signIn : ""}
        </p>
      )}
      {CONNECTED_AGENT_NEEDS[agent.program] && (
        <p className="settings-description">{CONNECTED_AGENT_NEEDS[agent.program]}</p>
      )}
      {agent.command && (
        <p className="settings-description">
          From the agent registry. Starts <code>{agent.command}</code>
        </p>
      )}
      {!setup && status.state === "sign_in" && !checking && (
        <ul className="connected-agent-sign-in">
          {status.signIn.map((method) => (
            <li key={method.id}>
              <div>
                <strong>{method.name}</strong>
                {method.description && <p className="settings-description">{method.description}</p>}
                {method.command && <TerminalCommand command={method.command} />}
              </div>
              {!method.command && (
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() =>
                    run("signIn", () =>
                      window.electronAPI.signInConnectedAgent?.({
                        id: agent.id,
                        methodId: method.id,
                      }),
                    )
                  }
                >
                  Sign in
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <SharedToolsSwitch
        agent={agent.name}
        checked={agent.sharesTools === true}
        asksBeforeChanges
        disabled={busy !== undefined}
        onChange={(sharesTools) =>
          run("shares", () =>
            window.electronAPI.updateConnectedAgent?.({ id: agent.id, sharesTools }),
          )
        }
      />
      {allowsAgentVariables(agent.program) && <AgentVariables agent={agent} act={act} />}
    </section>
  );
}

/** One program CoWork knows, with what it needs and how to get it. */
function ProgramRow({
  program,
  installed,
  onboarding,
  children,
}: {
  program: ConnectedAgentProgram;
  installed: boolean;
  onboarding?: boolean;
  children?: ReactNode;
}) {
  const needs = INSTALLED_AGENT_SETUP[program]?.description ?? CONNECTED_AGENT_NEEDS[program];
  const found = installed && !onboarding ? "Found on this computer" : "";
  return (
    <li>
      <AgentIcon program={program} size={18} />
      <span>
        <strong>{CONNECTED_AGENT_PROGRAM_LABELS[program]}</strong>
        <span className="settings-description">{[found, needs].filter(Boolean).join(" · ")}</span>
      </span>
      {children}
    </li>
  );
}

/**
 * Settings > AI & Models > Agents: other agents the person installed, each with its own sign-in.
 * A session can then run in one of them, like in Claude Code.
 */
export function ConnectedAgentsSettings({ onboarding }: { onboarding?: ConnectedAgentsState }) {
  const available = connectedAgentsAvailable();
  const [state, setState] = useState<ConnectedAgentsState | null>(onboarding ?? null);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const problem = useRef<HTMLParagraphElement>(null);

  const take = useCallback((next: ConnectedAgentsState) => {
    setState(next);
    announceConnectedAgents(next);
  }, []);

  const act = useCallback<Act>(
    async (key, action) => {
      const [id, kind = "save"] = key.split(":");
      setBusy((current) => ({ ...current, [id]: kind }));
      setError("");
      try {
        const next = await action();
        if (next) take(next);
        return true;
      } catch (failure) {
        setError(ipcErrorMessage(failure));
        return false;
      } finally {
        setBusy(({ [id]: _done, ...rest }) => rest);
      }
    },
    [take],
  );

  useEffect(() => {
    if (available && !onboarding) void act("list", () => window.electronAPI.getConnectedAgents?.());
  }, [available, act, onboarding]);

  if (!available) {
    return (
      <div className="settings-section">
        <h3>Agents</h3>
        <p className="settings-description">Agents are set up in the CoWork OS desktop app.</p>
      </div>
    );
  }

  const add = async (addition: ConnectedAgentAddition) => {
    const known = new Set(state?.agents.map((agent) => agent.id));
    let added: string | undefined;
    await act("add", async () => {
      const next = await window.electronAPI.addConnectedAgent!(addition);
      added = next.agents.find((agent) => !known.has(agent.id))?.id;
      return next;
    });
    const id = added;
    if (!id) {
      requestAnimationFrame(() => problem.current?.scrollIntoView({ block: "center" }));
      return;
    }
    // It appears above the row that was pressed, which may be far down the registry.
    requestAnimationFrame(() =>
      document.getElementById(cardId(id))?.scrollIntoView({ block: "nearest" }),
    );
    await act(`${id}:check`, () => window.electronAPI.checkConnectedAgent?.({ id }));
  };

  const isAdded = (program: ConnectedAgentProgram) =>
    state?.agents.some((agent) => agent.program === program) ?? false;
  const programs = state?.programs.filter(
    ({ program, installed }) => installed && !(onboarding && isAdded(program)),
  );
  const missing = onboarding ? [] : (state?.programs.filter(({ installed }) => !installed) ?? []);
  return (
    <div className={onboarding ? "installed-agent-setup" : "settings-section claude-code-settings"}>
      {!onboarding && (
        <>
          <h3>Agents</h3>
          <p className="settings-description">
            Use installed programs in New session or Build comparisons. Adding one starts it in an
            empty folder to check its account and models. No task is sent.
          </p>
        </>
      )}
      <ul className="claude-code-notice">
        {CONNECTED_AGENT_NOTICE.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {!onboarding && (
        <p className="settings-description">
          <a href={DOCS_URL} target="_blank" rel="noreferrer">
            What CoWork OS starts, asks and refuses
          </a>
        </p>
      )}
      {error && (
        <p ref={problem} className="claude-code-warning" role="alert">
          {error}
        </p>
      )}
      {state?.agents.map((agent) =>
        onboarding ? (
          <div key={agent.id} className="installed-agent-result" role="status">
            <strong>{agent.name}</strong>
            {" · "}
            {busy[agent.id]
              ? "Checking…"
              : !agent.enabled
                ? "Turned off in Settings."
                : describeAgentStatus(agent.status)}
            {agent.status.state === "sign_in" &&
              " " +
                (INSTALLED_AGENT_SETUP[agent.program]?.signIn ??
                  "Sign in under Settings → Agents.")}
          </div>
        ) : (
          <AgentCard key={agent.id} agent={agent} busy={busy[agent.id]} act={act} />
        ),
      )}
      {!onboarding && (
        <div className="claude-code-row">
          <h4>Add an agent</h4>
          <button
            type="button"
            className="button-secondary button-small"
            disabled={Boolean(busy.list)}
            onClick={() => void act("list", () => window.electronAPI.getConnectedAgents?.())}
          >
            {busy.list ? "Refreshing…" : "Refresh programs"}
          </button>
        </div>
      )}
      {onboarding && Boolean(programs?.length) && (
        <p className="settings-description">
          Add starts the program in an empty folder to check its account and models. No task is
          sent.
        </p>
      )}
      {!onboarding && programs?.length === 0 && (
        <p className="settings-description">
          None of the programs below was found on this computer. Install one, then choose{" "}
          <strong>Refresh programs</strong>.
        </p>
      )}
      <ul className="connected-agent-programs">
        {programs?.map(({ program }) => (
          <ProgramRow key={program} program={program} installed onboarding={Boolean(onboarding)}>
            <button
              type="button"
              className="button-secondary"
              disabled={Object.keys(busy).length > 0}
              aria-label={`Add ${CONNECTED_AGENT_PROGRAM_LABELS[program]}`}
              onClick={() => void add({ program })}
            >
              {isAdded(program) ? "Add another" : "Add"}
            </button>
          </ProgramRow>
        ))}
      </ul>
      {missing.length > 0 && (
        <details className="connected-agent-missing" open={programs?.length === 0}>
          <summary>Not found on this computer ({missing.length})</summary>
          <ul className="connected-agent-programs">
            {missing.map(({ program }) => (
              <ProgramRow key={program} program={program} installed={false}>
                <a
                  href={CONNECTED_AGENT_LINKS[program]}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`How to install ${CONNECTED_AGENT_PROGRAM_LABELS[program]}`}
                >
                  How to install
                </a>
              </ProgramRow>
            ))}
          </ul>
        </details>
      )}
      {!onboarding && state && (
        <AgentRegistry
          busy={Object.keys(busy).length > 0}
          onAdd={(registryId, starts) => void add({ registryId, starts })}
        />
      )}
    </div>
  );
}
