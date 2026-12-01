import { useEffect, useState } from "react";
import "./mcp-server-tools.css";
import {
  MAX_CONNECTOR_RULES_CHARS,
  normalizeConnectorRules,
} from "../../../shared/connector-rules";

/**
 * The person's own rules for one connector, one per line. Saved when the field loses focus.
 * The agent sees them with every tool of this connector, and a call that can change something
 * asks you first, showing them.
 */
export function ConnectorRulesField({
  serverName,
  rules,
  onSave,
}: {
  serverName: string;
  rules: string;
  onSave: (rules: string) => void;
}) {
  const [text, setText] = useState(rules);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(rules);
  }, [rules, editing]);

  const commit = () => {
    setEditing(false);
    const next = normalizeConnectorRules(text);
    setText(next);
    if (next !== rules) onSave(next);
  };

  return (
    <div className="mcp-connector-rules">
      <label className="mcp-connector-rules-label" htmlFor="mcp-connector-rules">
        Rules for {serverName}
      </label>
      <textarea
        id="mcp-connector-rules"
        className="settings-textarea mcp-connector-rules-field"
        placeholder={"Never delete tickets\nOnly post in #sales"}
        rows={3}
        maxLength={MAX_CONNECTOR_RULES_CHARS * 2}
        value={text}
        spellCheck
        onFocus={() => setEditing(true)}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
      />
      <p className="mcp-connector-rules-hint">
        One per line. The agent follows them with every tool here, and anything that can change
        something asks you first, showing these rules.
      </p>
    </div>
  );
}
