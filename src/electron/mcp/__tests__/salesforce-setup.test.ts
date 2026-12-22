import { afterEach, describe, expect, it, vi } from "vitest";
import { authorizeSalesforce } from "../oauth/salesforce-setup";
import { startConnectorOAuth } from "../oauth/connector-oauth";
import {
  maskSalesforceEnv,
  restoreSalesforceEnv,
  MASKED_VALUE,
  MCPSettingsManager,
} from "../settings";
import type { SalesforceSetup } from "../../../shared/salesforce";
import type { MCPServerConfig } from "../types";

vi.mock("../oauth/connector-oauth", () => ({ startConnectorOAuth: vi.fn() }));

const input: SalesforceSetup = {
  serverId: crypto.randomUUID(),
  clientId: "client",
  clientSecret: MASKED_VALUE,
  loginUrl: "https://test.salesforce.com",
  scopes: ["api", "refresh_token"],
  accessMode: "guided",
  objects: ["Case"],
  customObjects: "Subscription__c: Status__c",
};
const server: MCPServerConfig = {
  id: input.serverId,
  registryId: "salesforce",
  transport: "stdio",
  enabled: false,
  name: "Salesforce",
  env: { SALESFORCE_CLIENT_SECRET: crypto.randomUUID() },
};
const credentials = {
  provider: "salesforce" as const,
  accessToken: crypto.randomUUID(),
  refreshToken: crypto.randomUUID(),
  instanceUrl: "https://example.my.salesforce.com",
};

describe("Salesforce desktop setup", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("saves the selected access, enables the server and keeps tokens out of the reply", async () => {
    vi.spyOn(MCPSettingsManager, "getServer").mockReturnValue(server);
    const save = vi.spyOn(MCPSettingsManager, "updateServer").mockReturnValue(server);
    vi.mocked(startConnectorOAuth).mockResolvedValueOnce(credentials);
    const check = vi.fn();
    expect(await authorizeSalesforce(input, check)).toBeUndefined();
    expect(check).toHaveBeenCalledOnce();
    expect(startConnectorOAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        clientSecret: server.env?.SALESFORCE_CLIENT_SECRET,
      }),
    );
    const saved = save.mock.calls[0][1];
    expect(saved).toMatchObject({
      enabled: true,
      env: {
        SALESFORCE_ACCESS_MODE: "guided",
        SALESFORCE_GUIDED_OBJECTS: "Case",
        SALESFORCE_CUSTOM_OBJECTS: input.customObjects,
        SALESFORCE_ACCESS_TOKEN: credentials.accessToken,
        SALESFORCE_REFRESH_TOKEN: credentials.refreshToken,
      },
    });
    const masked = maskSalesforceEnv({ ...server, ...saved });
    expect(masked.env).toMatchObject({
      SALESFORCE_ACCESS_TOKEN: MASKED_VALUE,
      SALESFORCE_REFRESH_TOKEN: MASKED_VALUE,
      SALESFORCE_CLIENT_SECRET: MASKED_VALUE,
    });
    expect(restoreSalesforceEnv(masked.env!, saved.env)).toEqual(saved.env);
    expect(() =>
      restoreSalesforceEnv(
        { ...masked.env, SALESFORCE_INSTANCE_URL: "https://other.my.salesforce.com" },
        saved.env,
      ),
    ).toThrow();
  });

  it("clears the previous secret on explicit public client setup but rejects a missing masked secret", async () => {
    const get = vi.spyOn(MCPSettingsManager, "getServer").mockReturnValue(server);
    const save = vi.spyOn(MCPSettingsManager, "updateServer").mockReturnValue(server);
    vi.mocked(startConnectorOAuth).mockResolvedValueOnce(credentials);
    await authorizeSalesforce({ ...input, clientSecret: "" }, vi.fn());
    expect(save.mock.calls[0][1].env?.SALESFORCE_CLIENT_SECRET).toBe("");
    get.mockReturnValueOnce({ ...server, env: {} });
    await expect(authorizeSalesforce(input, vi.fn())).rejects.toThrow("Re-enter");
    expect(startConnectorOAuth).toHaveBeenCalledOnce();
  });

  it("does not save after policy or server changes while signing in", async () => {
    const get = vi.spyOn(MCPSettingsManager, "getServer").mockReturnValue(server);
    const save = vi.spyOn(MCPSettingsManager, "updateServer").mockReturnValue(server);
    vi.mocked(startConnectorOAuth).mockResolvedValue(credentials);
    await expect(
      authorizeSalesforce(input, () => {
        throw new Error("blocked");
      }),
    ).rejects.toThrow("blocked");
    get.mockReturnValueOnce(server).mockReturnValueOnce({ ...server, command: "different" });
    await expect(authorizeSalesforce(input, vi.fn())).rejects.toThrow("changed");
    expect(save).not.toHaveBeenCalled();
  });
});
