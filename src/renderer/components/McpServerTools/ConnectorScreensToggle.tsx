import { readToolScreenLink } from "../../../shared/connector-screens";
import "./mcp-server-tools.css";

/**
 * Whether the connector's interactive screens show in conversations. Drawn only for a
 * connector that has any, or whose screens are off.
 */
export function ConnectorScreensToggle({
  serverName,
  tools,
  on,
  busy,
  onChange,
}: {
  serverName: string;
  tools: readonly { _meta?: unknown }[];
  on: boolean;
  busy: boolean;
  onChange: (on: boolean) => void;
}) {
  if (on && !tools.some((tool) => readToolScreenLink(tool._meta).resourceUri)) return null;
  return (
    <div className="mcp-connector-screens">
      <div>
        <div className="mcp-connector-rules-label">Interactive screens</div>
        <p className="mcp-connector-rules-hint">
          {serverName} can show its own pages in a conversation, in a sandbox. Anything they change
          follows the same permissions as the agent.
        </p>
      </div>
      <label className="settings-toggle mcp-tool-toggle">
        <input
          type="checkbox"
          checked={on}
          disabled={busy}
          aria-label={`Show interactive screens from ${serverName}`}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="toggle-slider" />
      </label>
    </div>
  );
}
