import { useState } from "react";
import { availableSalesforceWorkflows, salesforceTaskPrompt } from "./salesforce-task";
import "./SalesforceSetup.css";

export function SalesforceTaskActions({
  config,
  tools,
  onStart,
  onAdd,
  busy,
}: {
  config: { name: string; env?: Record<string, string> };
  tools: Array<{ name: string }>;
  onStart?: (title: string, prompt: string) => void;
  onAdd?: (label: string) => void;
  busy: boolean;
}) {
  const [selected, setSelected] = useState("");
  const [value, setValue] = useState("");
  const [label, setLabel] = useState("");
  const workflows = availableSalesforceWorkflows(tools, config.env);
  const flow = workflows.find((item) => item.name === selected) ?? workflows[0];
  const instance = config.env?.SALESFORCE_INSTANCE_URL;
  return (
    <section className="salesforce-actions">
      {instance && <span className="settings-hint">{instance}</span>}
      {flow && onStart && (
        <>
          <h3 className="cm-profile-section-label">Start a task</h3>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onStart(flow.name, salesforceTaskPrompt(flow, config.name, value));
            }}
          >
            <select
              aria-label="Salesforce task"
              value={flow.name}
              onChange={(event) => {
                setSelected(event.target.value);
                setValue("");
              }}
            >
              {workflows.map((item) => (
                <option key={item.name}>{item.name}</option>
              ))}
            </select>
            {flow.input && (
              <input
                aria-label={flow.input}
                placeholder={flow.input}
                required
                minLength={flow.tools.includes("search_crm") ? 2 : 1}
                maxLength={100}
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
            )}
            <button
              type="submit"
              className="button-primary button-small"
              disabled={
                !!flow.input && value.trim().length < (flow.tools.includes("search_crm") ? 2 : 1)
              }
            >
              Start task
            </button>
          </form>
          <p className="settings-hint">
            Requests a read-only brief with record links. Other installed Salesforce connections are
            off for this task.
          </p>
        </>
      )}
      {onAdd && (
        <details>
          <summary>Add another org</summary>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onAdd(label.trim());
            }}
          >
            <input
              aria-label="Org label"
              placeholder="Org label, e.g. Sandbox"
              maxLength={32}
              required
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
            <button
              className="button-secondary button-small"
              disabled={busy || !/^[a-zA-Z0-9][a-zA-Z0-9 -]{0,31}$/.test(label.trim())}
            >
              Add org
            </button>
          </form>
          <p className="settings-hint">
            Use letters, numbers, spaces or hyphens. Sign in separately for each org.
          </p>
        </details>
      )}
    </section>
  );
}
