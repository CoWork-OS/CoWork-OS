import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MemoryHostListResult } from "../../../../shared/memory-host-types";
import {
  MemoryForAgentsCard,
  memoryHostScopeLabel,
  type MemoryHostApi,
} from "../MemoryForAgentsCard";

const NOW = Date.now();

const STATE: MemoryHostListResult = {
  tokens: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Editor on this Mac",
      workspaceId: "ws-1",
      includeHistory: true,
      createdAt: NOW - 86_400_000,
      lastUsedAt: null,
    },
  ],
  endpoint: { url: "http://127.0.0.1:7313/mcp", running: true },
  stdioCommand: "cowork mcp serve --memory",
  historyAvailable: false,
};

const api: MemoryHostApi = {
  listMemoryHostTokens: vi.fn(async () => STATE),
  createMemoryHostToken: vi.fn(),
  revokeMemoryHostToken: vi.fn(),
};

describe("MemoryForAgentsCard", () => {
  it("renders the stdio command, endpoint, tokens with Revoke and the create form", () => {
    const markup = renderToStaticMarkup(
      <MemoryForAgentsCard
        api={() => api}
        available
        workspace={{ id: "ws-1", name: "Acme" }}
        initial={{ state: STATE }}
      />,
    );
    expect(markup).toContain("cowork mcp serve --memory");
    expect(markup).toContain("http://127.0.0.1:7313/mcp");
    expect(markup).toContain("Listening");
    expect(markup).toContain("Editor on this Mac");
    expect(markup).toContain("Global memory and Acme · browsing history");
    expect(markup).toContain("never used");
    expect(markup).toContain("Revoke");
    expect(markup).toContain("Create token");
    expect(markup).toContain("Include browsing history");
    expect(markup).toContain("Also share Acme");
    expect(markup).not.toContain("memory-agents-reveal");
  });

  it("shows a new token once, with a copy button", () => {
    const markup = renderToStaticMarkup(
      <MemoryForAgentsCard
        api={() => api}
        available
        initial={{ state: STATE, revealed: { name: "Editor", secret: "cwm_example_secret" } }}
      />,
    );
    expect(markup).toContain('data-testid="memory-agents-reveal"');
    expect(markup).toContain("cwm_example_secret");
    expect(markup).toContain("It is not shown again");
  });

  it("says so in a browser session without the methods", () => {
    const markup = renderToStaticMarkup(<MemoryForAgentsCard available={false} />);
    expect(markup).toContain("available in the desktop app");
  });

  it("labels token scopes", () => {
    expect(memoryHostScopeLabel({ workspaceId: null }, null)).toBe("Global memory");
    expect(memoryHostScopeLabel({ workspaceId: "ws-2" }, { id: "ws-1", name: "Acme" })).toBe(
      "Global memory and a workspace",
    );
  });
});
