import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConnectorProfileView } from "../ConnectorProfileView";

function renderWithTools(tools: Array<{ name: string }>): string {
  const noop = () => {};
  return renderToStaticMarkup(
    createElement(ConnectorProfileView, {
      connector: {
        key: "test-connector",
        name: "Test Connector",
        registryId: "test-connector",
        description: "Test connector description",
        supportsOAuth: false,
      },
      config: {
        id: "server-1",
        name: "Test Connector",
        enabled: true,
      },
      status: {
        id: "server-1",
        name: "Test Connector",
        status: "connected",
        tools,
      },
      installingId: null,
      connectingServer: null,
      connectionErrors: {},
      onClose: noop,
      onInstall: noop,
      onConnect: noop,
      onDisconnect: noop,
      onOpenSetup: noop,
      onOpenEnvModal: noop,
    }),
  );
}

describe("ConnectorProfileView", () => {
  it("uses singular and plural labels for the available tools count", () => {
    expect(renderWithTools([{ name: "search" }])).toContain("1 tool available");
    expect(renderWithTools([{ name: "search" }, { name: "fetch" }])).toContain("2 tools available");
  });
});
