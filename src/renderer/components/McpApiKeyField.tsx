/** The API key field of a remote server that takes its key in a header (MCP Servers > Configure). */
interface ApiKeyAuth {
  type: "none" | "bearer" | "api-key" | "basic";
  /** Masked when it comes from the saved settings; the value never reaches the renderer. */
  apiKey?: string;
  headerName?: string;
}

/** The part of a server update that saves a typed key. A blank field keeps the saved key. */
export function mcpApiKeyUpdate(
  auth: ApiKeyAuth | undefined,
  typed: string,
): { auth?: ApiKeyAuth } {
  const apiKey = typed.trim();
  if (auth?.type !== "api-key" || !apiKey) return {};
  return { auth: { type: "api-key", headerName: auth.headerName, apiKey } };
}

export function McpApiKeyField({
  auth,
  value,
  onChange,
}: {
  auth: ApiKeyAuth | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  if (auth?.type !== "api-key") return null;
  return (
    <div className="settings-field">
      <label htmlFor="mcp-api-key">API key</label>
      <input
        id="mcp-api-key"
        type="password"
        className="settings-input"
        autoComplete="off"
        placeholder={auth.apiKey ? "Saved key" : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <p className="settings-hint">
        {auth.apiKey
          ? "Leave blank to keep the saved key. Stored encrypted on this device."
          : "Stored encrypted on this device. Save it, then turn the server on."}
      </p>
    </div>
  );
}
