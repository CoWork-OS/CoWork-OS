/** Whether an agent that is a program of its own may use the person's connectors and skills. */
export function SharedToolsSwitch({
  agent,
  checked,
  disabled,
  asksBeforeChanges = false,
  onChange,
}: {
  agent: string;
  checked: boolean;
  disabled: boolean;
  /** The agent runs only in Full access, so its changes ask in every session. */
  asksBeforeChanges?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="claude-code-accept claude-code-shared-tools">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        Let {agent} use my connectors and skills
        <span className="settings-description claude-code-accept-note">
          {asksBeforeChanges
            ? "A call that changes something asks you first, unless one of your rules allows it."
            : "Calls follow the session's access and your permission rules."}{" "}
          What a connector returns goes to the agent&apos;s provider. Your sign-ins stay in CoWork
          OS.
        </span>
      </span>
    </label>
  );
}
