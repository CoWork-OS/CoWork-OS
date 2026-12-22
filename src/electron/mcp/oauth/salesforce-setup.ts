import { salesforceOrigin, type SalesforceSetup } from "../../../shared/salesforce";
import { mcpReadReviewRoute } from "../configuration-authority";
import { MASKED_VALUE, MCPSettingsManager } from "../settings";
import { startConnectorOAuth } from "./connector-oauth";

/** Save a single complete authorization. The renderer never needs the resulting tokens. */
export async function authorizeSalesforce(input: SalesforceSetup, checkPolicy: () => void) {
  const server = MCPSettingsManager.getServer(input.serverId);
  if (!server || server.registryId !== "salesforce")
    throw new Error("Select the bundled Salesforce connector in Settings.");
  const route = mcpReadReviewRoute(server);
  const loginUrl = salesforceOrigin(input.loginUrl);
  const clientSecret =
    input.clientSecret === MASKED_VALUE ? server.env?.SALESFORCE_CLIENT_SECRET : input.clientSecret;
  if (clientSecret === undefined) throw new Error("Re-enter the Salesforce client secret.");
  const result = await startConnectorOAuth({
    provider: "salesforce",
    loginUrl,
    clientId: input.clientId,
    clientSecret,
    scopes: input.scopes,
  });
  if (!result.accessToken || !result.refreshToken || !result.instanceUrl)
    throw new Error(
      "Salesforce must return an instance, access token and refresh token. Check the api and refresh_token scopes.",
    );

  checkPolicy();
  const current = MCPSettingsManager.getServer(input.serverId);
  if (current?.registryId !== "salesforce" || mcpReadReviewRoute(current) !== route)
    throw new Error("Salesforce setup changed during sign-in. Reopen setup and try again.");
  const env = {
    ...current.env,
    SALESFORCE_ACCESS_MODE: input.accessMode,
    SALESFORCE_GUIDED_OBJECTS: input.objects.join(","),
    SALESFORCE_CUSTOM_OBJECTS: input.customObjects ?? "",
    SALESFORCE_LOGIN_URL: loginUrl,
    SALESFORCE_INSTANCE_URL: salesforceOrigin(result.instanceUrl),
    SALESFORCE_CLIENT_ID: input.clientId,
    SALESFORCE_CLIENT_SECRET: clientSecret,
    SALESFORCE_ACCESS_TOKEN: result.accessToken,
    SALESFORCE_REFRESH_TOKEN: result.refreshToken,
  };
  if (!MCPSettingsManager.updateServer(input.serverId, { env, enabled: true }))
    throw new Error("Could not save Salesforce setup.");
}
