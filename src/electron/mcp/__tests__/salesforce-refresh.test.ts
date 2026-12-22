import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { MCPSettingsManager, getConnectorScriptPathForCurrentRuntime } from "../settings";
import { refreshSalesforce, salesforceChannel } from "../oauth/salesforce-refresh";
import type { MCPServerConfig } from "../types";
import { assertMcpServerNotBlocked } from "../connector-policy";

vi.mock("../connector-policy", () => ({ assertMcpServerNotBlocked: vi.fn() }));

function setup() {
  const instance = "https://example.my.salesforce.com";
  const config: MCPServerConfig = {
    id: randomUUID(),
    registryId: "salesforce",
    name: "Salesforce",
    enabled: true,
    transport: "stdio",
    command: process.execPath,
    args: [getConnectorScriptPathForCurrentRuntime("salesforce-mcp")],
    env: {
      SALESFORCE_REFRESH_TOKEN: randomUUID(),
      SALESFORCE_CLIENT_ID: randomUUID(),
      SALESFORCE_ACCESS_TOKEN: randomUUID(),
      SALESFORCE_INSTANCE_URL: instance,
    },
  };
  let saved = config;
  const get = vi.spyOn(MCPSettingsManager, "getServer").mockImplementation(() => saved);
  const write = vi
    .spyOn(MCPSettingsManager, "updateServer")
    .mockImplementation((id, patch) => (saved = { ...saved, ...patch }));
  const receipt = {
    access_token: randomUUID(),
    refresh_token: randomUUID(),
    instance_url: instance,
  };
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json(receipt));
  vi.stubGlobal("fetch", fetchMock);
  return { config, get, write, receipt, fetchMock };
}

describe("Salesforce rotating grants", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("uses a single exchange and persists the new pair before releasing the token", async () => {
    const { config, receipt, get, write, fetchMock } = setup();
    const env = { ...config.env, SALESFORCE_CLIENT_SECRET: randomUUID() };
    expect(
      salesforceChannel({ ...config, args: ["/other/salesforce-mcp/dist/index.js"] }, { ...env }),
    ).toBeUndefined();
    expect(salesforceChannel(config, env)).toBeTypeOf("function");
    expect(env).not.toHaveProperty("SALESFORCE_CLIENT_SECRET");
    expect(env).not.toHaveProperty("SALESFORCE_REFRESH_TOKEN");
    const result = await Promise.all([refreshSalesforce(config), refreshSalesforce(config)]);
    expect(result.every((token) => token === receipt.access_token)).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledOnce();
    const updated = get.getMockImplementation()!(config.id)!;
    expect(updated.env?.SALESFORCE_REFRESH_TOKEN === receipt.refresh_token).toBe(true);
    expect(updated.env?.SALESFORCE_ACCESS_TOKEN === receipt.access_token).toBe(true);
    await expect(refreshSalesforce(config)).rejects.toThrow("changed");
    await refreshSalesforce(updated);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("https://login.salesforce.com/services/oauth2/token");
    expect(init.redirect).toBe("error");
    expect((init.body as URLSearchParams).get("refresh_token") === receipt.refresh_token).toBe(
      true,
    );
  });

  it("keeps the existing refresh token when Salesforce returns only a new access token", async () => {
    const { config, fetchMock, write } = setup();
    fetchMock.mockResolvedValueOnce(Response.json({ access_token: randomUUID() }));
    await refreshSalesforce(config);
    expect(
      write.mock.calls[0][1].env?.SALESFORCE_REFRESH_TOKEN === config.env?.SALESFORCE_REFRESH_TOKEN,
    ).toBe(true);
  });

  it("rejects a stale connection, a policy change or an instance switch", async () => {
    const { config, receipt, write, fetchMock, get } = setup();
    get.mockReturnValueOnce(config).mockReturnValueOnce({ ...config, enabled: false });
    await expect(refreshSalesforce(config)).rejects.toThrow("changed");
    vi.mocked(assertMcpServerNotBlocked)
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error("blocked");
      });
    await expect(refreshSalesforce(config)).rejects.toThrow("blocked");
    fetchMock.mockResolvedValueOnce(
      Response.json({ ...receipt, instance_url: "https://other.my.salesforce.com" }),
    );
    await expect(refreshSalesforce(config)).rejects.toThrow("Unexpected");
    expect(write).not.toHaveBeenCalled();
  });
});
