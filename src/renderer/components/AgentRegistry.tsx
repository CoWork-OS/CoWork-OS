import { useState } from "react";
import type { RegistryAgentView } from "../../shared/connected-agents";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { AgentIcon } from "./AgentIcon";
import { TerminalCommand } from "./ClaudeCodeSettings";

export function filterRegistry(
  agents: readonly RegistryAgentView[],
  query: string,
): RegistryAgentView[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return agents.filter((agent) => {
    const text = [agent.name, agent.id, agent.authors, agent.description].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export function RegistryAgentRow({
  agent,
  busy,
  onAdd,
}: {
  agent: RegistryAgentView;
  busy: boolean;
  onAdd: (registryId: string, starts: string) => void;
}) {
  return (
    <li>
      <AgentIcon program="registry" size={18} />
      <span>
        <span className="connected-agent-by">
          <strong>{agent.name}</strong>
          <span className="settings-description">
            {[agent.authors && `By ${agent.authors}`, agent.license].filter(Boolean).join(" · ")}
          </span>
        </span>
        {agent.description && <span className="settings-description">{agent.description}</span>}
        {agent.starts ? (
          <span className="settings-description">
            Found on this computer. Starts <code>{agent.starts}</code>
          </span>
        ) : (
          agent.install && <TerminalCommand command={agent.install} />
        )}
      </span>
      {agent.starts ? (
        <button
          type="button"
          className="button-secondary"
          disabled={busy}
          aria-label={`Add ${agent.name}`}
          onClick={() => onAdd(agent.id, agent.starts!)}
        >
          Add
        </button>
      ) : (
        agent.website && (
          <a
            href={agent.website}
            target="_blank"
            rel="noreferrer"
            aria-label={`Website of ${agent.name}`}
          >
            Website
          </a>
        )
      )}
    </li>
  );
}

/** Finds other agents that speak the same protocol. Read only after the person asks for it. */
export function AgentRegistry({
  busy,
  onAdd,
}: {
  busy: boolean;
  onAdd: (registryId: string, starts: string) => void;
}) {
  const [agents, setAgents] = useState<RegistryAgentView[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      setAgents((await window.electronAPI.searchAgentRegistry?.()) ?? []);
    } catch (failure) {
      setError(ipcErrorMessage(failure));
    } finally {
      setLoading(false);
    }
  };

  const shown = agents ? filterRegistry(agents, query) : [];
  return (
    <section className="connected-agent-registry" aria-label="Agent registry">
      <div className="claude-code-row">
        <h4>More agents</h4>
        <button
          type="button"
          className="button-secondary button-small"
          disabled={loading}
          onClick={() => void load()}
        >
          {loading ? "Loading…" : agents ? "Refresh list" : "Browse the registry"}
        </button>
      </div>
      <p className="settings-description">
        The Agent Client Protocol project keeps a public list of agents. CoWork OS reads it only
        when you ask, starts only programs you installed yourself, and has not tried the agents in
        it.
      </p>
      {error && (
        <p className="claude-code-warning" role="alert">
          {error}
        </p>
      )}
      {agents && (
        <>
          <input
            className="settings-input"
            type="search"
            aria-label="Search the agent registry"
            placeholder={`Search ${agents.length} agents`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <p className="settings-description" role="status">
            {shown.length === 0
              ? "No agent matches."
              : `${shown.length} ${shown.length === 1 ? "agent" : "agents"}, ${shown.filter((agent) => agent.starts).length} found on this computer`}
          </p>
          <ul className="connected-agent-programs">
            {shown.map((agent) => (
              <RegistryAgentRow key={agent.id} agent={agent} busy={busy} onAdd={onAdd} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
