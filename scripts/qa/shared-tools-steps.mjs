import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

// Claude Code and an added agent use a made-up connector (fixtures/connector-screen-mcp.mjs) and a
// skill. Both programs are the stand-ins of the unit tests, so nothing reaches an account.
const root = process.cwd();
const { CLAUDE_CODE_DISCLOSURE_VERSION } = createRequire(path.join(root, "package.json"))(
  "./dist/electron/shared/claude-code-runtime.js",
);
const fixture = path.join(root, "scripts/qa/fixtures/connector-screen-mcp.mjs");
const agents = path.join(root, "src/electron/agent");
const CLOSE = { tool: "mcp_purge_board", input: {} };

export default async function sharedTools({ profile, relaunch, shot }) {
  const home = path.join(profile, "home");
  const bin = path.join(home, ".local", "bin");
  const log = path.join(profile, "tickets.log");
  const claudeLog = path.join(home, "claude.jsonl");
  const agentLog = path.join(home, "agent.jsonl");
  fs.mkdirSync(bin, { recursive: true });
  const lines = (file) =>
    fs.existsSync(file)
      ? fs
          .readFileSync(file, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
  const purged = () => lines(log).filter(({ params }) => params?.name === "purge_board").length;
  const launcher = (name, script, env, first = "") =>
    fs.writeFileSync(
      path.join(bin, name),
      `#!/bin/sh\n${Object.entries(env)
        .map(([key, value]) => `export ${key}='${value}'\n`)
        .join("")}${first}exec '${process.execPath}' '${script}' "$@"\n`,
      { mode: 0o755 },
    );
  const names = ["connector_tools", "connector_call", "skill_find", "skill_read"];
  const steps = [
    { init: { tools: ["Read", ...names.map((name) => `mcp__cowork__${name}`)] } },
    { connected: { name: "connector_tools", input: { query: "purge board" } } },
    { connected: { name: "skill_find", input: { query: "write a report" } } },
    { connected: { name: "connector_call", input: CLOSE } },
    {
      print: {
        type: "assistant",
        message: { content: [{ type: "text", text: "Board checked." }] },
      },
    },
    { print: { type: "result", subtype: "success", is_error: false, result: "Board checked." } },
  ];
  // What CoWork asks before it starts a session: the version and whether someone is signed in.
  const signedIn = `case "$*" in
  --version) echo "2.1.358 (Claude Code)"; exit 0 ;;
  "auth status --json") echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0 ;;
esac
`;
  launcher(
    "claude",
    path.join(agents, "claude-code/__tests__/fake-claude.mjs"),
    {
      FAKE_LOG: claudeLog,
      FAKE_STEPS: JSON.stringify(steps),
    },
    signedIn,
  );
  launcher("opencode", path.join(agents, "connected-agents/__tests__/fake-agent.mjs"), {
    FAKE_LOG: agentLog,
    FAKE_AGENT: JSON.stringify({
      mcpCapabilities: { http: true },
      turns: [[{ mcp: { name: "connector_call", arguments: CLOSE } }]],
    }),
  });
  const prior = process.env.PATH;
  process.env.PATH = [bin, "/usr/bin", "/bin"].join(path.delimiter);
  let page;
  // A relaunched profile doesn't connect by itself here.
  const connected = () =>
    page.evaluate(async () => {
      const api = window.electronAPI;
      const server = (await api.getMCPSettings()).servers.find(({ name }) => name === "Tickets");
      await api.connectMCPServer(server.id);
    });
  const start = async (text) => {
    await page.getByRole("button", { name: "New session" }).first().click();
    const box = page.getByRole("textbox").filter({ visible: true }).last();
    // A new session gets its own folder a moment after the click, and the box starts empty then.
    for (let tries = 0; tries < 5; tries += 1) {
      await box.fill(text);
      await page.waitForTimeout(250);
      if ((await box.evaluate((node) => node.value ?? node.innerText)).trim() === text) break;
    }
    await box.press("Enter");
  };
  try {
    ({ page } = await relaunch());
    page.setDefaultTimeout(20_000);
    await page.evaluate(
      async ({ version, command, args }) => {
        const api = window.electronAPI;
        await api.setClaudeCodeEnabled({ enabled: true, acceptedDisclosureVersion: version });
        await api.setClaudeCodeNewSession({ chosen: true });
        await api.addConnectedAgent({ program: "opencode" });
        const server = await api.addMCPServer({
          name: "Tickets",
          enabled: true,
          transport: "stdio",
          command,
          args,
        });
        await api.connectMCPServer(server.id);
      },
      { version: CLAUDE_CODE_DISCLOSURE_VERSION, command: process.execPath, args: [fixture, log] },
    );
    // Off until the person turns it on, in the settings of each agent.
    const state = await page.evaluate(() => window.electronAPI.getClaudeCodeState());
    assert.equal(state.sharesTools, false);
    await page.evaluate(() => window.electronAPI.setClaudeCodeSharesTools({ sharesTools: true }));
    ({ page } = await relaunch());
    page.setDefaultTimeout(20_000);

    await connected();
    await start("Purge the pear board");
    const allow = page.getByRole("button", { name: /^Allow( once)?$/ }).first();
    await allow.waitFor();
    assert.equal(purged(), 0, "It ran before the answer");
    assert.equal(await page.getByRole("button", { name: /Always allow/ }).count(), 0);
    await shot("01-card");
    await allow.click();
    await page.getByText("Board checked.").first().waitFor();
    assert.equal(purged(), 1);
    const called = lines(`${claudeLog}.connected`);
    assert.deepEqual(called[0].listed, ["approve", ...names]);
    assert.match(called[0].answer.content[0].text, /mcp_purge_board/);
    await shot("02-done");

    // The added agent needs Full access, and is asked about all the same.
    const agentId = await page.evaluate(async () => {
      const api = window.electronAPI;
      const { agents: added } = await api.getConnectedAgents();
      await api.updateConnectedAgent({ id: added[0].id, sharesTools: true });
      await api.setClaudeCodeNewSession({ chosen: false });
      await api.setConnectedAgentNewSession({ agentId: added[0].id });
      return added[0].id;
    });
    assert.ok(agentId);
    ({ page } = await relaunch());
    page.setDefaultTimeout(20_000);
    await page.getByRole("button", { name: "New session" }).first().click();
    await page
      .getByRole("button", { name: /access|approval/i })
      .filter({ visible: true })
      .last()
      .click();
    await page.getByRole("menuitemradio", { name: /Full access/ }).click();
    const sure = page.getByRole("button", { name: "Confirm" }).first();
    await sure.waitFor({ timeout: 4000 }).then(
      () => sure.press("Enter"),
      () => {},
    );
    await connected();
    await start("Purge the fig board");
    const deny = page.getByRole("button", { name: /^(Deny|Don't allow)( once)?$/ }).first();
    await deny.waitFor();
    await shot("03-agent-card");
    await deny.click();
    await page.waitForTimeout(1500);
    assert.equal(purged(), 1, "A declined call reached the connector");
    const answer = lines(agentLog).find((entry) => entry.mcp)?.mcp;
    assert.equal(answer.isError, true);
    assert.match(answer.content[0].text, /not approved/);
    await shot("04-agent-declined");
    console.log("One card for each call; nothing ran without a yes.");
  } catch (error) {
    await shot("failure").catch(() => {});
    const answers = [...lines(`${claudeLog}.connected`), ...lines(agentLog)].map(
      ({ answer, mcp, method }) => JSON.stringify(answer ?? mcp ?? method)?.slice(0, 300),
    );
    console.log("Answers:", answers.join("\n"), "| purged", purged());
    throw error;
  } finally {
    process.env.PATH = prior;
  }
}
