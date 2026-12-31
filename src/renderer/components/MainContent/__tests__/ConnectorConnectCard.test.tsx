import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildConnectorConnectQuestion } from "../../../../shared/connector-connect";
import type { InputRequest } from "../../../../shared/types";
import { ConnectorConnectCard } from "../ConnectorConnectCard";

const request = (signIn: "oauth" | "settings"): InputRequest =>
  ({
    id: "req-1",
    taskId: "task-1",
    status: "pending",
    requestedAt: 1,
    questions: [
      buildConnectorConnectQuestion({
        serverId: "s1",
        serverName: "Linear",
        signIn,
        reason: "call_failed",
      }),
    ],
  }) as InputRequest;

const render = (signIn: "oauth" | "settings", withSettings = true) =>
  renderToStaticMarkup(
    createElement(ConnectorConnectCard, {
      request: request(signIn),
      onDecline: () => {},
      onOpenSettings: withSettings ? () => {} : undefined,
    }),
  );

describe("ConnectorConnectCard", () => {
  it("offers the integration's own sign-in for an OAuth server", () => {
    const html = render("oauth");
    expect(html).toContain("Linear needs you to sign in again to continue.");
    expect(html).toContain("Sign in</button>");
    expect(html).toContain("Not now");
    expect(html).toContain("CoWork OS never sees your password");
  });

  it("sends other servers to Settings, with no button that claims a sign-in", () => {
    const html = render("settings");
    expect(html).toContain("Open settings");
    expect(html).not.toContain("Sign in</button>");
    expect(html).toContain("Settings &gt; Tools &amp; Integrations &gt; MCP Servers");
    expect(html).not.toContain(">Connected<");
  });

  it("sends a built-in integration to its own page in Settings > Tools & Integrations > Connectors", () => {
    const html = renderToStaticMarkup(
      createElement(ConnectorConnectCard, {
        request: {
          ...request("settings"),
          questions: [
            buildConnectorConnectQuestion({
              kind: "native",
              serverId: "googleworkspace",
              serverName: "Google Workspace",
              signIn: "settings",
              reason: "call_failed",
            }),
          ],
        } as InputRequest,
        onDecline: () => {},
      }),
    );
    expect(html).toContain("Google Workspace needs you to sign in again to continue.");
    expect(html).toContain("Settings &gt; Tools &amp; Integrations &gt; Connectors");
    expect(html).not.toContain("MCP Servers");
    // Its own Open settings, even with no MCP settings handler passed in.
    expect(html).toContain("Open settings");
    expect(html).not.toContain("Sign in</button>");
  });

  it("renders nothing for a request that is not a connect card", () => {
    const html = renderToStaticMarkup(
      createElement(ConnectorConnectCard, {
        request: { ...request("oauth"), questions: [] } as InputRequest,
        onDecline: () => {},
      }),
    );
    expect(html).toBe("");
  });
});
