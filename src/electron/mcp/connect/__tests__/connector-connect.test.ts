import { describe, expect, it } from "vitest";
import {
  CONNECTOR_CONNECT_QUESTION_ID,
  buildConnectorConnectQuestion,
  isConnectorConnectInputRequest,
  readConnectorConnectTarget,
} from "../../../../shared/connector-connect";
import { McpAuthorizationRequiredError } from "../../oauth/mcp-oauth";
import {
  canAskPersonToConnect,
  connectorSignInKind,
  isMcpSignInError,
  listServersNeedingSignIn,
} from "../connector-connect";

const server = (overrides: Any = {}) =>
  ({ id: "s1", name: "Linear", enabled: true, transport: "http", ...overrides }) as Any;

describe("connect card helpers", () => {
  it("recognises sign-in failures, not other errors", () => {
    expect(isMcpSignInError(new McpAuthorizationRequiredError("needs authorization"))).toBe(true);
    expect(isMcpSignInError(Object.assign(new Error("nope"), { status: 401 }))).toBe(true);
    expect(isMcpSignInError(new Error("Token refresh failed: invalid_grant"))).toBe(true);
    expect(isMcpSignInError('MCP server "Linear" needs authorization: sign in from Settings')).toBe(
      true,
    );
    expect(isMcpSignInError(new Error("Rate limited, retry later"))).toBe(false);
    expect(isMcpSignInError(new Error("Invalid credential format in request body"))).toBe(false);
    expect(isMcpSignInError(new Error("connect ECONNREFUSED"))).toBe(false);
    // A number in a server's text is not a sign-in error; the HTTP status is.
    expect(isMcpSignInError(new Error("Issue 401 not found"))).toBe(false);
    expect(isMcpSignInError(new Error("HTTP 401 Unauthorized"))).toBe(true);
  });

  it("starts the server's own sign-in only for OAuth servers", () => {
    expect(
      connectorSignInKind(
        server({ auth: { type: "bearer", oauth: { grant: "authorization_code" } } }),
      ),
    ).toBe("oauth");
    expect(connectorSignInKind(server({ auth: { type: "bearer", token: "x" } }))).toBe("settings");
    expect(connectorSignInKind(server())).toBe("settings");
  });

  it("lists only enabled, unblocked, signed-out servers whose last error was sign-in", () => {
    const servers = [
      server({ id: "a", name: "A" }),
      server({ id: "b", name: "B", enabled: false }),
      server({ id: "c", name: "C" }),
      server({ id: "d", name: "D" }),
      server({ id: "e", name: "E", lastError: "Token refresh failed" }),
      server({ id: "f", name: "F" }),
    ];
    const statuses = [
      { id: "a", status: "error", error: "needs authorization" },
      { id: "b", status: "error", error: "needs authorization" },
      { id: "c", status: "connected" },
      { id: "d", status: "error", error: "spawn ENOENT" },
      { id: "f", status: "error", error: "unauthorized", blockedByPolicy: true },
    ] as Any;
    expect(listServersNeedingSignIn(servers, statuses, () => false).map((s) => s.serverId)).toEqual(
      ["a", "e"],
    );
    expect(
      listServersNeedingSignIn(servers, statuses, (s) => s.id === "a").map((s) => s.serverId),
    ).toEqual(["e"]);
  });

  it("asks only in top-level sessions the person started", () => {
    expect(canAskPersonToConnect({ source: "manual" } as Any)).toBe(true);
    expect(canAskPersonToConnect({ source: "side_chat" } as Any)).toBe(true);
    for (const task of [
      undefined,
      {},
      { source: "cron" },
      { source: "api" },
      { source: "manual", parentTaskId: "p" },
      { source: "manual", assignedAgentRoleId: "r" },
      { source: "manual", agentConfig: { gatewayContext: "private" } },
      { source: "manual", agentConfig: { humanInputPolicy: "none" } },
      { source: "manual", agentConfig: { allowUserInput: false } },
    ]) {
      expect(canAskPersonToConnect(task as Any)).toBe(false);
    }
  });

  it("builds a card that carries its integration and reads it back", () => {
    const question = buildConnectorConnectQuestion({
      serverId: "s1",
      serverName: "Linear",
      signIn: "oauth",
      reason: "call_failed",
    });
    expect(question.id).toBe(CONNECTOR_CONNECT_QUESTION_ID);
    expect(question.question).toBe("Linear needs you to sign in again to continue.");
    const request = { questions: [question] };
    expect(isConnectorConnectInputRequest(request)).toBe(true);
    expect(readConnectorConnectTarget(request)?.serverId).toBe("s1");
    expect(
      isConnectorConnectInputRequest({
        questions: [{ ...question, connector: { serverId: 1 } }],
      } as Any),
    ).toBe(false);
    expect(
      isConnectorConnectInputRequest({
        questions: [{ id: "other", header: "", question: "", options: [] }],
      }),
    ).toBe(false);
  });
});
