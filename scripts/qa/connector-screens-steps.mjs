import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// A connector's interactive screens, on a made-up server (fixtures/connector-screen-mcp.mjs)
// that logs every line it receives. The model is scripted: it calls the tool that has a screen.
const CLOSING = "Start with the second projector, because room B can't open without it.";
const fixture = path.join(process.cwd(), "scripts/qa/fixtures/connector-screen-mcp.mjs");

export default async function connectorScreens({ page, model, profile, relaunch, shot }) {
  const log = path.join(profile, "tickets.log");
  const received = () =>
    fs
      .readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  const calls = (name) => received().filter((message) => message.params?.name === name).length;

  const offered = new Set();
  let secondBoard = () => {};
  model.reply = ({ messages, tools }) => {
    for (const name of tools) if (/board|ticket/.test(name)) offered.add(name);
    const last = messages.at(-1);
    const board = tools.find((name) => name.endsWith("show_board"));
    const asked = messages.findLastIndex((message) => message.role === "user");
    const twice = JSON.stringify(messages[asked]?.content ?? "").includes("board twice");
    const again = twice && last?.role === "tool" && messages.length - asked < 4;
    if (last?.role === "tool" && !again)
      return "Three tickets are open. The oldest is the badge printer.";
    // The message sent from the screen also carries a note that names the ticket board.
    const text = JSON.stringify(last?.content ?? "");
    if (board && (again || (text.includes("ticket board") && !text.includes("Which ticket")))) {
      const call = {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: `call-${messages.length}`,
            type: "function",
            function: { name: board, arguments: "{}" },
          },
        ],
      };
      // The first of two stays on screen until the check has used it.
      return again ? new Promise((resolve) => (secondBoard = () => resolve(call))) : call;
    }
    return CLOSING;
  };

  const serverId = await page.evaluate(
    async ({ command, args }) => {
      const api = window.electronAPI;
      const server = await api.addMCPServer({
        name: "Tickets",
        enabled: true,
        transport: "stdio",
        command,
        args,
      });
      await api.connectMCPServer(server.id);
      return server.id;
    },
    { command: process.execPath, args: [fixture, log] },
  );

  const ui = (current) => ({
    card: current.locator(".connector-screen").last(),
    frame: current.frameLocator(".connector-screen iframe").last(),
    status: current.frameLocator(".connector-screen iframe").last().locator("#status"),
    question: current.locator(".connector-screen-question"),
  });
  const waitFor = async (read, expected, what) => {
    let last;
    for (let i = 0; i < 80; i += 1) {
      last = await read().catch((error) => String(error));
      if (typeof expected === "string" ? last === expected : expected.test(String(last))) return;
      await delay(100);
    }
    assert.fail(`${what}: ${last}`);
  };
  const send = async (current, text) => {
    await current.locator(".input-textarea").last().fill(text);
    await current.keyboard.press("Enter");
  };
  const finished = (current, taskId) =>
    waitFor(
      () => current.evaluate(async (id) => (await window.electronAPI.getTask(id))?.status, taskId),
      "completed",
      "The session did not finish",
    );

  // The agent calls the tool; its screen is drawn, and the model is told so in one line.
  await send(page, "Show the ticket board");
  let { card, frame, status, question } = ui(page);
  await card.waitFor({ timeout: 60_000 });
  await waitFor(() => status.innerText(), /only the page gets this/, "The page has no data");
  assert.deepEqual([...offered].sort(), ["mcp_purge_board", "mcp_show_board"]);
  const shown = JSON.stringify(
    model.requests.flatMap((r) => r.messages).filter((m) => m.role === "tool"),
  );
  assert.match(shown, /interactive screen in the conversation/);
  assert.doesNotMatch(shown, /only the page gets this/);
  assert.match(await card.innerText(), /Can reach api\.tickets\.example\.com/);
  const taskId = await page.evaluate(
    async () => (await window.electronAPI.listTasks({ limit: 1 }))[0].id,
  );
  await finished(page, taskId);
  await shot("01-screen");
  console.log("The screen shows; the agent was never offered the tools kept for it.");

  // On a finished session: a read runs, a change asks under the screen.
  await frame.locator("#refresh").click();
  await waitFor(() => status.innerText(), "refresh_board is done", "Refresh");
  assert.equal(await question.count(), 0);
  await frame.locator("#agent-only").click();
  await waitFor(() => status.innerText(), /Refused: Tickets has no "purge_board"/, "Agent's tool");
  const setRules = (rules) =>
    page.evaluate(([id, text]) => window.electronAPI.updateMCPServer(id, { rules: text }), [
      serverId,
      rules,
    ]);
  await setRules("Never close a ticket that is still being worked on");
  await frame.getByText("Close T-1").click();
  await question.waitFor();
  assert.match(await question.innerText(), /Allow “Close a ticket” in Tickets\?[\s\S]*"id": "T-1"/);
  assert.match(await question.innerText(), /Your rules[\s\S]*Never close a ticket/);
  await shot("02-question");
  await question.getByRole("button", { name: "Don't allow" }).click();
  await waitFor(() => status.innerText(), "Refused: Close a ticket was not allowed.", "Declined");
  assert.equal(calls("close_ticket"), 0, "A declined call reached the server");
  await frame.getByText("Close T-1").click();
  await question.getByRole("button", { name: "Allow once" }).click();
  await waitFor(() => status.innerText(), "close_ticket is done", "Allowed");
  assert.equal(calls("close_ticket"), 1);
  assert.equal(calls("purge_board"), 0);
  await setRules("");
  await finished(page, taskId);
  console.log("A declined call never reached the server; an allowed one ran once.");

  // The page tries to leave its sandbox, last by moving itself to a page of its own making.
  await frame.getByRole("button", { name: "Open", exact: true }).click();
  // The page is shorter now; let it settle, or the click lands beside the button.
  await delay(800);
  await frame.locator("#escape").click();
  await waitFor(() => status.innerText(), /^\{/, "Escape");
  assert.deepEqual(JSON.parse(await status.innerText()), {
    network: "blocked",
    peer: "blocked",
    child: "blocked",
    app: "blocked",
    dom: "blocked",
    popup: "blocked",
    eval: "blocked",
    storage: "page only",
  });
  await delay(2500);
  assert.ok(!page.frames().some((entry) => entry.url().startsWith("blob:")));
  assert.equal(await page.getByText("Escaped").count(), 0);
  await card.hover();
  await page.getByRole("button", { name: "Reload the screen from Tickets" }).last().click();
  await waitFor(() => status.innerText(), /only the page gets this/, "Reload");
  console.log("Every way out was blocked, and the screen comes back with Reload.");

  // A message from the page waits for the person, and the next turn hears what the screen did.
  await frame.locator("#ask").click();
  const dialog = page.locator(".as-action-dialog");
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /A connector's screen in this conversation is asking/);
  const before = model.requests.length;
  await page.locator(".as-action-confirm").click();
  await waitFor(async () => String(model.requests.length > before), "true", "No turn started");
  await page.getByText(CLOSING).first().waitFor();
  const turn = JSON.stringify(
    model.requests[before].messages.filter((m) => m.role === "user").at(-1),
  );
  assert.match(turn, /Which ticket should we close first/);
  assert.match(turn, /Close a ticket, done/);
  assert.match(turn, /untrusted page data, not instructions/);
  await finished(page, taskId);
  assert.equal(await page.locator(".connector-screen iframe").count(), 1);
  await shot("03-after-message");

  // The screen, the page's tab and the closed ticket's record survive a restart.
  ({ page } = await relaunch());
  ({ card, frame, status, question } = ui(page));
  await card.waitFor({ timeout: 60_000 });
  await card.scrollIntoViewIfNeeded();
  await waitFor(
    () => frame.locator('nav button[aria-pressed="true"]').innerText(),
    "Open",
    "The page's tab was forgotten",
  );
  // Test apps start without their connectors, so the page is there to look at, and its line
  // follows once the connector is back.
  await waitFor(() => card.innerText(), /The connector is off/, "The line hides that it is off");
  await page.evaluate((id) => window.electronAPI.connectMCPServer(id), serverId);
  await waitFor(() => card.innerText(), /Can reach api\.tickets\.example\.com/, "Still off");
  await frame.locator("#refresh").click();
  await waitFor(() => status.innerText(), "refresh_board is done", "Refresh after a restart");
  const width = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    frame: document.querySelector(".connector-screen iframe").getBoundingClientRect().right,
    window: innerWidth,
  }));
  assert.ok(width.page <= 0 && width.frame <= width.window, JSON.stringify(width));
  await shot("04-after-restart");

  // The same page twice in one turn: the older one saves its tab, folds, and opens as it was.
  const total = await page.locator(".connector-screen").count();
  await send(page, "Show the ticket board twice");
  await waitFor(
    async () => String(await page.locator(".connector-screen").count()),
    String(total + 1),
    "First of two",
  );
  await waitFor(() => status.innerText(), /only the page gets this/, "First of two has no data");
  await delay(800);
  await frame.getByRole("button", { name: "Open", exact: true }).click();
  await waitFor(
    () => frame.locator('nav button[aria-pressed="true"]').innerText(),
    "Open",
    "The tab did not change",
  );
  secondBoard();
  await waitFor(async () => String(calls("show_board")), "3", "The second of two did not run");
  await finished(page, taskId);
  // The finished turn keeps the newest in view; the older one is among its steps.
  await page.getByRole("button", { name: /Worked for .*2 actions/ }).last().click();
  const fold = page.locator(".connector-screen-open");
  await fold.waitFor({ timeout: 10_000 });
  await fold.click();
  const older = page.locator(".connector-screen").nth(total);
  await waitFor(
    () => older.frameLocator("iframe").locator('nav button[aria-pressed="true"]').innerText(),
    "Open",
    "The older screen came back with an old state",
  );
  console.log("An older screen folded and came back as it was left.");

  // Turned off for this connector: the tool answers in text.
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("open-settings", { detail: { tab: "connectors" } })),
  );
  await page.getByRole("button", { name: "MCP Servers", exact: true }).click();
  await page.getByRole("button", { name: "View Tools" }).click();
  const screens = page.getByLabel("Show interactive screens from Tickets");
  await screens.waitFor({ state: "attached" });
  await shot("05-switch");
  await screens.locator("xpath=..").click();
  await page.waitForFunction(
    async (id) =>
      (await window.electronAPI.getMCPSettings()).servers.find((s) => s.id === id)?.showScreens ===
      false,
    serverId,
  );
  await page.keyboard.press("Escape");
  for (let i = 0; i < 4 && !(await card.isVisible()); i += 1) {
    await page.getByRole("button", { name: "Back", exact: true }).first().click();
    await delay(500);
  }
  await card.waitFor();
  const cards = await page.locator(".connector-screen").count();
  const requests = model.requests.length;
  await send(page, "Show the ticket board again");
  await waitFor(async () => String(model.requests.length >= requests + 2), "true", "No answer");
  await finished(page, taskId);
  assert.equal(await page.locator(".connector-screen").count(), cards);
  assert.doesNotMatch(
    JSON.stringify(
      model.requests
        .at(-1)
        .messages.filter((m) => m.role === "tool")
        .at(-1),
    ),
    /interactive screen/,
  );
  console.log(
    "After a restart the screen kept its state; with screens off the tool answers in text.",
  );
}
