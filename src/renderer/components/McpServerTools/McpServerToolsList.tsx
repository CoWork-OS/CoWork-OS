import "./mcp-server-tools.css";

interface ToolEntry {
  name: string;
  description?: string;
  inputSchema?: { properties?: Record<string, unknown> };
}

/**
 * A server's tools, each with a switch for whether the agent is offered it. A tool turned off
 * is never offered and a call to it is refused; the server still lists it here.
 */
export function McpServerToolsList({
  tools,
  disabled,
  busyTool,
  onToggle,
}: {
  tools: ToolEntry[];
  disabled: ReadonlySet<string>;
  busyTool: string | null;
  onToggle: (toolName: string, offered: boolean) => void;
}) {
  const offeredCount = tools.filter((tool) => !disabled.has(tool.name)).length;
  return (
    <>
      <p className="mcp-tools-summary">
        {offeredCount} of {tools.length} offered to the agent. Turn one off to keep the agent from
        seeing or calling it.
      </p>
      <div className="mcp-tools-list">
        {tools.map((tool) => {
          const offered = !disabled.has(tool.name);
          return (
            <div key={tool.name} className={`mcp-tool-item${offered ? "" : " mcp-tool-item--off"}`}>
              <div className="mcp-tool-row">
                <div className="mcp-tool-name">{tool.name}</div>
                <label className="settings-toggle mcp-tool-toggle">
                  <input
                    type="checkbox"
                    checked={offered}
                    disabled={busyTool === tool.name}
                    aria-label={`Offer ${tool.name} to the agent`}
                    onChange={(event) => onToggle(tool.name, event.target.checked)}
                  />
                  <span className="toggle-slider" />
                </label>
              </div>
              {tool.description && <div className="mcp-tool-description">{tool.description}</div>}
              {tool.inputSchema?.properties && (
                <div className="mcp-tool-params">
                  <span className="mcp-tool-params-label">Parameters: </span>
                  {Object.keys(tool.inputSchema.properties).join(", ")}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

/** The disabled-tools list after turning one tool on or off: sorted, each name once. */
export function nextDisabledTools(
  current: readonly string[] | undefined,
  toolName: string,
  offered: boolean,
): string[] {
  const set = new Set(current ?? []);
  if (offered) set.delete(toolName);
  else set.add(toolName);
  return [...set].sort();
}
