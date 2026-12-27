import { useState } from "react";
import { Check, Search } from "lucide-react";
import type { ConnectedAgentChoices, ConnectedAgentView } from "../../../shared/connected-agents";
import {
  describeAgentProblem,
  type AgentChoice,
} from "../../connected-agents/use-connected-agents";
import { ipcErrorMessage } from "../../utils/ipc-error-message";

/** An added agent as a source in the model picker: its models and other choices. */
export function AgentSource({
  agent,
  choice,
  onPicked,
}: {
  agent: ConnectedAgentView;
  choice: AgentChoice;
  /** The model was taken; the picker can close. */
  onPicked: () => void;
}) {
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const inUse = choice.chosen?.id === agent.id;
  const [draft, setDraft] = useState<ConnectedAgentChoices>(inUse ? choice.choices : agent.choices);
  const problem = describeAgentProblem(agent);
  const model = agent.options.find((option) => option.kind === "model");
  const others = agent.options.filter((option) => option !== model);

  const save = async (choices: ConnectedAgentChoices, done?: () => void) => {
    setSaving(true);
    setError("");
    try {
      await choice.onChoose(agent, choices);
      setDraft(choices);
      done?.();
    } catch (failure) {
      setError(ipcErrorMessage(failure));
    } finally {
      setSaving(false);
    }
  };
  const withChoice = (id: string, value: string | undefined): ConnectedAgentChoices => {
    const { [id]: _old, ...rest } = draft;
    return value === undefined ? rest : { ...rest, [id]: value };
  };

  if (problem) {
    return (
      <div className="msp-list">
        <div className="msp-empty" role="status">
          <p>{problem}</p>
          {choice.onOpenSettings && (
            <button type="button" className="button-secondary" onClick={choice.onOpenSettings}>
              Open agent settings
            </button>
          )}
        </div>
      </div>
    );
  }
  const query = search.trim().toLowerCase();
  const values = (model?.values ?? []).filter((entry) =>
    `${entry.name} ${entry.value}`.toLowerCase().includes(query),
  );
  const own = model?.values.find((entry) => entry.value === model.current)?.name;
  return (
    <>
      {choice.session && !inUse && (
        <p className="msp-note">
          Your next message sends this conversation to {agent.name} on this computer.
        </p>
      )}
      {error && (
        <p className="msp-note msp-note-error" role="alert">
          {error}
        </p>
      )}
      {(model?.values.length ?? 0) > 8 && (
        <label className="msp-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="text"
            autoFocus
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={`Search ${agent.name} models`}
            aria-label={`Search ${agent.name} models`}
          />
          <span className="msp-search-count">{values.length}</span>
        </label>
      )}
      <div className="msp-list" role="listbox" aria-label={`${agent.name} models`}>
        {[...(query ? [] : [undefined]), ...values].map((entry) => {
          const selected = inUse && draft[model?.id ?? ""] === entry?.value;
          return (
            <button
              key={entry?.value ?? ""}
              type="button"
              role="option"
              aria-selected={selected}
              className={`msp-model${selected ? " selected" : ""}`}
              disabled={saving}
              title={entry?.value}
              onClick={() => void save(withChoice(model?.id ?? "", entry?.value), onPicked)}
            >
              <span className="msp-model-copy">
                <span className="msp-model-name">{entry?.name ?? "Default"}</span>
                {!entry && (
                  <span className="msp-model-detail">
                    {own ? `Its own choice, last seen as ${own}` : `What ${agent.name} uses itself`}
                  </span>
                )}
                {entry?.description && (
                  <span className="msp-model-detail">{entry.description}</span>
                )}
              </span>
              {selected && <Check size={15} className="msp-model-check" aria-hidden="true" />}
            </button>
          );
        })}
        {query && values.length === 0 && (
          <div className="msp-empty">No models match “{search.trim()}”</div>
        )}
      </div>
      {others.length > 0 && (
        <div className="msp-footer agent-options">
          {others.map((option) => (
            <label key={option.id}>
              <span className="msp-reasoning-label">{option.name}</span>
              <select
                value={draft[option.id] ?? ""}
                disabled={saving}
                onChange={(event) => {
                  const next = withChoice(option.id, event.target.value || undefined);
                  // Before a model is picked, this only prepares the choice.
                  if (inUse) void save(next);
                  else setDraft(next);
                }}
              >
                <option value="">Default</option>
                {option.values.map(({ value, name }) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      )}
    </>
  );
}
