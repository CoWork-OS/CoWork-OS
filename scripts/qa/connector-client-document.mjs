// Adds remote servers by their address alone and signs in. One made-up provider registers nobody:
// it accepts only a client that is described by its own public document, like the provider of a
// real server would after reading it. The other registers the app. The "browser" is this script.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const DOCUMENT = "https://coworkosapp.com/oauth/client.json";
const REDIRECT = "http://127.0.0.1:18768/oauth/callback";

async function startProvider(registers) {
  const clientId = registers ? "registered-client" : DOCUMENT;
  const seen = { authorize: [], token: [], tools: 0 };
  let answersAs;
  const server = http.createServer(async (req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, base);
    let body = "";
    for await (const chunk of req) body += chunk;
    const json = (value, status = 200, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(value));
    };
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp")
      return json({ resource: `${base}/mcp`, authorization_servers: [base] });
    if (url.pathname === "/.well-known/oauth-authorization-server")
      return json({
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        token_endpoint_auth_methods_supported: ["none"],
        code_challenge_methods_supported: ["S256"],
        ...(registers
          ? { registration_endpoint: `${base}/register` }
          : { client_id_metadata_document_supported: true }),
        authorization_response_iss_parameter_supported: true,
      });
    if (url.pathname === "/register" && registers) return json({ client_id: clientId }, 201);
    if (url.pathname === "/authorize") {
      const asked = Object.fromEntries(url.searchParams);
      seen.authorize.push(asked);
      if (asked.client_id !== clientId || asked.redirect_uri !== REDIRECT)
        return json({ error: "invalid_client" }, 400);
      const back = new URL(asked.redirect_uri);
      back.searchParams.set("code", `code-${seen.authorize.length}`);
      back.searchParams.set("state", asked.state);
      back.searchParams.set("iss", answersAs ?? base);
      res.writeHead(302, { Location: String(back) });
      return res.end();
    }
    if (url.pathname === "/token") {
      const form = Object.fromEntries(new URLSearchParams(body));
      seen.token.push(form);
      const proof = createHash("sha256")
        .update(form.code_verifier ?? "")
        .digest("base64url");
      if (form.client_id !== clientId || proof !== seen.authorize.at(-1)?.code_challenge)
        return json({ error: "invalid_grant" }, 400);
      return json({ access_token: "qa-access", token_type: "Bearer", expires_in: 3600 });
    }
    if (url.pathname !== "/mcp") return json({}, 404);
    if (req.headers.authorization !== "Bearer qa-access")
      return json({}, 401, {
        "WWW-Authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
      });
    if (req.method !== "POST") return json({}, 405);
    const message = JSON.parse(body);
    if (message.id === undefined) return res.writeHead(202).end();
    const results = {
      initialize: {
        protocolVersion: message.params?.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "Notes", version: "1" },
      },
      "tools/list": {
        tools: [
          { name: "find_notes", description: "Find notes", inputSchema: { type: "object" } },
        ],
      },
    };
    if (message.method === "tools/list") seen.tools++;
    return json({ jsonrpc: "2.0", id: message.id, result: results[message.method] ?? {} });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    seen,
    url: `http://127.0.0.1:${server.address().port}/mcp`,
    answerAs: (issuer) => (answersAs = issuer),
    stop: () => server.close(),
  };
}

/** Adds the server, gets a stranger's answer refused, then signs in. */
async function addByAddress({ page, shot, name, registers }) {
  const provider = await startProvider(registers);
  try {
    await page.getByRole("button", { name: "+ Add Server" }).click();
    await page.getByRole("radio", { name: "Remote (OAuth)" }).click();
    const form = page.locator(".mcp-add-form");
    await form.locator("select").first().selectOption("custom");
    const field = (label) =>
      form.locator(".settings-field").filter({ hasText: label }).locator("input").first();
    await field("Server Name").fill(name);
    await field("MCP URL").fill(provider.url);
    await field("Server Name").evaluate((input) => input.scrollIntoView({ block: "start" }));
    await shot(`${name}-1-only-the-address`);
    const add = form.getByRole("button", { name: "Add and sign in" });
    assert(await add.isEnabled(), "The address alone is not enough to add the server");

    // Another provider's answer is refused, and its code goes nowhere.
    provider.answerAs("https://login.bank.example");
    await add.click();
    const refusal = page.getByText(/did not come from this server's own provider/);
    await refusal.first().waitFor();
    assert.equal(provider.seen.token.length, 0, "A code from another provider was sent on");
    await shot(`${name}-2-refused`);

    provider.answerAs(undefined);
    await page.getByRole("button", { name: "Sign in", exact: true }).first().click();
    await refusal.first().waitFor({ state: "detached" });
    for (let i = 0; i < 100 && !provider.seen.tools; i += 1) await delay(100);
    await page.getByRole("button", { name: "Sign in", exact: true }).waitFor({ state: "detached" });
    await shot(`${name}-3-signed-in`);
    assert(provider.seen.tools > 0, "The server's tools were never listed");
    assert.equal(provider.seen.token.at(-1).client_secret, undefined);
  } finally {
    provider.stop();
  }
}

export default async function connectorClientDocument({ app, page, shot }) {
  await app.evaluate(({ shell }) => {
    // Follows the redirect back to the app, as a browser with a signed-in person does.
    shell.openExternal = async (url) => void (await fetch(url));
  });
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await page.getByRole("button", { name: /^Tools & Integrations/ }).first().click();
  await page.getByRole("button", { name: /^MCP Servers/ }).first().click();
  await addByAddress({ page, shot, name: "document", registers: false });
  await addByAddress({ page, shot, name: "registered", registers: true });
  console.log("Both servers: added by address, a stranger's answer refused, signed in.");
}
