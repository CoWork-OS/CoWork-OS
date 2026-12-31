import { useEffect, useRef, useState } from "react";
import {
  canAskFirst,
  CONNECTED_AGENT_NEEDS,
  CONNECTED_AGENT_PROGRAM_LABELS,
  connectedAgentNotice,
  INSTALLED_AGENT_SETUP,
  type ConnectedAgentKind,
  type ConnectedAgentsState,
  type ConnectedAgentView,
} from "../../../shared/connected-agents";
import {
  announceConnectedAgents,
  describeAgentProblem,
} from "../../connected-agents/use-connected-agents";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { AgentIcon } from "../AgentIcon";
import { AgentNotice } from "./AgentNotice";
import { chooseAgent, leaveClaudeCode } from "./first-task-access";

export interface AgentRow {
  /** Stays the same when the program is added, so its row doesn't start over. */
  key: string;
  program: ConnectedAgentKind;
  name: string;
  /** Set once it was added. */
  agent?: ConnectedAgentView;
}

/** One row for each installed program, and for each agent that was already added. */
export function listAgentRows(state: ConnectedAgentsState | null): AgentRow[] {
  if (!state) return [];
  const added = (program: ConnectedAgentKind) =>
    state.agents.filter((agent) => agent.program === program);
  const row = (agent: ConnectedAgentView, key = agent.id): AgentRow => ({
    key,
    program: agent.program,
    name: agent.name,
    agent,
  });
  return [
    ...state.programs.flatMap(({ program, installed }): AgentRow[] => {
      if (!installed) return [];
      const [first, ...others] = added(program);
      return first
        ? [row(first, program), ...others.map((agent) => row(agent))]
        : [{ key: program, program, name: CONNECTED_AGENT_PROGRAM_LABELS[program] }];
    }),
    ...added("registry").map((agent) => row(agent)),
  ];
}

/** The row's line below the name, and what its one button does next. */
export function describeAgentRow({ program, agent }: AgentRow): {
  detail: string;
  button: "Use" | "Turn on" | "Sign in" | "Check again";
  /** Signing in is done by the agent itself. */
  signInWith?: string;
} {
  const cannotAsk = agent?.status.cannotAsk !== undefined;
  const asks =
    canAskFirst(program) && !cannotAsk ? "Asks before every change" : "Needs Full access";
  if (!agent) return { detail: `Installed · ${asks}`, button: "Use" };
  if (!agent.enabled) return { detail: "Turned off", button: "Turn on" };
  const { state, message, signIn } = agent.status;
  if (state === "ready") {
    return { detail: `Signed in · ${asks}`, button: cannotAsk ? "Check again" : "Use" };
  }
  if (state === "unchecked") return { detail: `Installed · ${asks}`, button: "Use" };
  if (state === "sign_in") {
    const own = INSTALLED_AGENT_SETUP[program]?.signIn;
    const command = signIn.find((method) => method.command)?.command;
    if (!own && !command && signIn[0]) {
      const { id, description } = signIn[0];
      return { detail: description || "Not signed in", button: "Sign in", signInWith: id };
    }
    return {
      detail:
        own ??
        (command
          ? `Run ${command} in a terminal, then check again.`
          : "Not signed in. Sign in with it in a terminal, then check again."),
      button: "Check again",
    };
  }
  return {
    detail:
      state === "not_installed"
        ? "It was not found on this computer any more."
        : `The check failed.${message ? ` It said: ${message}` : ""}`,
    button: "Check again",
  };
}

/** A chosen agent that can't take the first task now keeps its button, which says what to do. */
export function isAgentInUse({ agent }: AgentRow, chosen: string | null): boolean {
  return (
    agent !== undefined &&
    agent.id === chosen &&
    describeAgentProblem(agent) === null &&
    agent.status.cannotAsk === undefined
  );
}

/** Adds, turns on, checks or signs in as far as needed. True once the agent can be used. */
async function prepareAgent(state: ConnectedAgentsState, row: AgentRow): Promise<string | null> {
  const api = window.electronAPI;
  let id = row.agent?.id;
  const take = (next: ConnectedAgentsState) => {
    announceConnectedAgents(next);
    return next.agents.find((agent) => agent.id === id);
  };
  if (!id) {
    if (row.program === "registry") return null;
    const known = new Set(state.agents.map((agent) => agent.id));
    const next = await api.addConnectedAgent!({ program: row.program });
    id = next.agents.find((agent) => !known.has(agent.id))?.id;
    if (!id) throw new Error(`${row.name} was not added. Try again.`);
    take(next);
  } else if (!row.agent?.enabled) {
    take(await api.updateConnectedAgent!({ id, enabled: true }));
  }
  if (row.agent?.status.state === "ready" && row.agent.status.cannotAsk === undefined) return id;
  const { signInWith } = describeAgentRow(row);
  const checked = take(
    signInWith
      ? await api.signInConnectedAgent!({ id, methodId: signInWith })
      : await api.checkConnectedAgent!({ id }),
  );
  return checked?.status.state === "ready" ? id : null;
}

/** The other agents on this computer, each with one step to use it. */
export function InstalledAgents({
  state,
  inUse,
  choice,
  disabled,
  onChosen,
}: {
  state: ConnectedAgentsState;
  /** The agent new sessions start in. */
  inUse: string | null;
  /** Changes whenever something else is chosen on the page. */
  choice: string;
  disabled: boolean;
  onChosen: (name: string) => void;
}) {
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);

  // A check can take half a minute. By then something else may have been chosen, a task may be
  // starting, or the page may be gone. Its result then no longer changes the choice.
  const page = useRef(0);
  useEffect(
    () => () => {
      page.current += 1;
    },
    [disabled, choice],
  );

  const use = async (row: AgentRow) => {
    const started = page.current;
    setAsking(null);
    setFailed(null);
    setBusy(row.key);
    try {
      const id = await prepareAgent(state, row);
      if (!id || page.current !== started) return;
      await leaveClaudeCode();
      await chooseAgent(id);
      onChosen(row.name);
    } catch (error) {
      setFailed({ key: row.key, message: ipcErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <ul className="installed-agents" aria-label="Installed agents">
      {listAgentRows(state).map((row) => {
        const { detail, button } = describeAgentRow(row);
        const needs = INSTALLED_AGENT_SETUP[row.program]?.description;
        const used = isAgentInUse(row, inUse);
        return (
          <li key={row.key}>
            <div className="welcome-row">
              <AgentIcon program={row.program} size={18} />
              <div className="welcome-row-text" role="status">
                <strong>{row.name}</strong>
                <span>
                  {busy === row.key ? "Checking its account. This can take half a minute." : detail}
                </span>
              </div>
              {used ? (
                <span className="found-accounts-ready">
                  <span aria-hidden="true">✓</span> Ready
                </span>
              ) : (
                busy !== row.key &&
                asking !== row.key && (
                  <button
                    type="button"
                    className="welcome-button"
                    aria-label={`${button}${button === "Check again" ? ":" : ""} ${row.name}`}
                    disabled={disabled || busy !== null}
                    onClick={() => (row.agent ? void use(row) : setAsking(row.key))}
                  >
                    {button}
                  </button>
                )
              )}
            </div>
            {asking === row.key && (
              <AgentNotice
                lines={[
                  ...connectedAgentNotice(row.program),
                  ...[needs ?? CONNECTED_AGENT_NEEDS[row.program]].filter(
                    (line) => line !== undefined,
                  ),
                  "Turning it on starts it once in an empty folder to check its account. No task is sent.",
                ]}
                disabled={disabled || busy !== null}
                onAccept={() => void use(row)}
                onCancel={() => setAsking(null)}
              />
            )}
            {failed?.key === row.key && (
              <p className="welcome-error" role="alert">
                {failed.message}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
