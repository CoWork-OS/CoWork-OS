import type { InputRequest, RequestUserInputQuestion } from "./types";

/**
 * The "connect this integration" card: a task's input request asking the person to sign in to
 * an MCP integration it needs. The answer comes from the integration itself: the main process
 * settles the card when the server connects. A person can only decline it ("Not now").
 */
export const CONNECTOR_CONNECT_QUESTION_ID = "connector_connect";
export const CONNECTOR_CONNECT_CONNECTED_OPTION = "Connected";
export const CONNECTOR_CONNECT_DECLINE_OPTION = "Not now";

/**
 * Built-in integrations a connect card can ask the person to reconnect, by their key in
 * Settings > Integrations, with the name the card shows.
 */
export const NATIVE_CONNECT_INTEGRATIONS = {
  googleworkspace: "Google Workspace",
  notion: "Notion",
  box: "Box",
  onedrive: "OneDrive",
  dropbox: "Dropbox",
  sharepoint: "SharePoint",
} as const;

export type NativeConnectIntegrationId = keyof typeof NATIVE_CONNECT_INTEGRATIONS;

export function isNativeConnectIntegrationId(value: unknown): value is NativeConnectIntegrationId {
  return typeof value === "string" && Object.hasOwn(NATIVE_CONNECT_INTEGRATIONS, value);
}

export interface ConnectorConnectTarget {
  /**
   * "mcp" (or unset): an MCP server, by its server id. "native": a built-in integration, by its
   * key in NATIVE_CONNECT_INTEGRATIONS; it is reconnected from its page in Settings.
   */
  kind?: "mcp" | "native";
  serverId: string;
  serverName: string;
  /** "oauth": the card can start the server's own sign-in; "settings": it opens Settings. */
  signIn: "oauth" | "settings";
  /** Why the card appeared: a call failed on sign-in, or the agent asked for the integration. */
  reason: "call_failed" | "requested";
}

export function buildConnectorConnectQuestion(
  target: ConnectorConnectTarget,
): RequestUserInputQuestion & { connector: ConnectorConnectTarget } {
  const name = target.serverName.slice(0, 80);
  return {
    id: CONNECTOR_CONNECT_QUESTION_ID,
    header: "Connect",
    question:
      target.reason === "call_failed"
        ? `${name} needs you to sign in again to continue.`
        : `This task needs ${name}. Sign in to continue.`,
    options: [
      {
        label: CONNECTOR_CONNECT_CONNECTED_OPTION,
        description: `Continues by itself once ${name} is connected.`,
      },
      {
        label: CONNECTOR_CONNECT_DECLINE_OPTION,
        description: `The task goes on without ${name}.`,
      },
    ],
    connector: { ...target, serverName: name },
  };
}

function isTarget(value: unknown): value is ConnectorConnectTarget {
  const target = value as Partial<ConnectorConnectTarget> | null;
  return (
    !!target &&
    typeof target.serverId === "string" &&
    typeof target.serverName === "string" &&
    (target.signIn === "oauth" || target.signIn === "settings") &&
    (target.reason === "call_failed" || target.reason === "requested") &&
    (target.kind === undefined ||
      target.kind === "mcp" ||
      (target.kind === "native" &&
        target.signIn === "settings" &&
        isNativeConnectIntegrationId(target.serverId)))
  );
}

/** The integration a connect card is about, or null when the request is not one. */
export function readConnectorConnectTarget(
  request: Pick<InputRequest, "questions"> | null | undefined,
): ConnectorConnectTarget | null {
  const question = request?.questions?.find((entry) => entry.id === CONNECTOR_CONNECT_QUESTION_ID);
  const target = (question as { connector?: unknown } | undefined)?.connector;
  return isTarget(target) ? target : null;
}

export function isConnectorConnectInputRequest(
  request: Pick<InputRequest, "questions"> | null | undefined,
): boolean {
  return readConnectorConnectTarget(request) !== null;
}
