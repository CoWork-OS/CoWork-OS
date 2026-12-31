// node scripts/qa/drive-desktop.mjs scripts/qa/agent-usage.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-agent-usage
// The session records of Claude Code and Codex are made up, in the harness's own home folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const DAY = 86_400_000;
const SAID = "a sentence that must stay in its file";

const jsonl = (lines) => lines.map((line) => `${JSON.stringify(line)}\n`).join("");
const answer = (id, sessionId, cwd, at, usage, model = "claude-opus-4-8") => ({
  message: { id, model, role: "assistant", content: [{ type: "text", text: SAID }], usage },
  type: "assistant",
  timestamp: new Date(at).toISOString(),
  cwd,
  sessionId,
});

export default async function run({ page, app, profile, relaunch, shot }) {
  const home = path.join(profile, "home");
  const now = Date.now();
  const [workspace] = await page.evaluate(() => window.electronAPI.listWorkspaces());
  const inProject = fs.realpathSync(workspace.path);
  const put = (file, lines) => {
    const full = path.join(home, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, jsonl(lines));
    return full;
  };
  const million = { input_tokens: 100_000, cache_read_input_tokens: 850_000, output_tokens: 50_000 };
  const first = answer("m1", "terminal", inProject, now - DAY, million);
  const log = put(".claude/projects/-work/terminal.jsonl", [
    // Claude Code writes an answer once for each of its parts.
    first,
    first,
    answer("m2", "terminal", inProject, now - DAY / 2, million),
  ]);
  put(".claude/projects/-other/other.jsonl", [
    answer("m3", "other", "/somewhere/else", now - 20 * DAY, million),
    answer("m4", "other", "/somewhere/else", now - 2 * DAY, million, "claude-sonnet-4-6"),
  ]);
  put(".claude/projects/-work/from-cowork.jsonl", [
    answer("m5", "from-cowork", inProject, now - DAY, million),
  ]);
  const codex = (name, id, model, total) =>
    put(`.codex/sessions/2026/12/01/rollout-${name}.jsonl`, [
      { type: "session_meta", payload: { id, cwd: "/somewhere/else" } },
      { type: "turn_context", payload: { model } },
      {
        timestamp: new Date(now - DAY).toISOString(),
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: { total_tokens: total },
            last_token_usage: { input_tokens: total, cached_input_tokens: 0, total_tokens: total },
          },
        },
      },
    ]);
  codex("a", "codex-a", "gpt-5.5", 1_500_000);
  codex("b", "codex-b", "a-model-nobody-knows", 500_000);

  // A session CoWork started keeps the agent's conversation id in its log.
  await app.evaluate(
    ({ app: electron }, { file, payload }) => {
      const load = process
        .getBuiltinModule("node:module")
        .createRequire(`${electron.getAppPath()}/package.json`);
      const db = new (load("better-sqlite3"))(file, { timeout: 5_000 });
      db.prepare(
        "INSERT INTO task_events (id, task_id, timestamp, type, payload) SELECT ?, id, ?, 'log', ? FROM tasks LIMIT 1",
      ).run("agent-usage-check", Date.now(), payload);
      db.close();
    },
    {
      file: path.join(profile, "cowork-os.db"),
      payload: JSON.stringify({ claudeCodeSession: { id: "from-cowork", cwd: inProject } }),
    },
  );

  const openUsage = async (window) => {
    await window.reload();
    await window.getByRole("button", { name: "Settings", exact: true }).first().click();
    await window.getByRole("searchbox").or(window.getByPlaceholder(/search/i)).first().fill("Usage Insights");
    await window.getByText("Usage Insights", { exact: true }).first().click();
    const card = window.locator('.insights-card[aria-label="Claude Code and Codex outside CoWork OS"]');
    await card.waitFor();
    await card.scrollIntoViewIfNeeded();
    return card;
  };
  const models = (window) => window.locator('.insights-card[aria-label="Models used outside CoWork OS"]');

  // Nothing is read, and no number shown, before the person asks for it.
  let card = await openUsage(page);
  assert.match(await card.innerText(), /See how much you use Claude Code and Codex outside CoWork/);
  assert.doesNotMatch(await card.innerText(), /\d/);
  await assert.rejects(
    page.evaluate(() =>
      window.electronAPI.readAgentUsage({ workspaceId: "__all__", periodDays: 7 }),
    ),
    /turned off/,
  );
  await shot("1-before");
  await card.getByRole("button", { name: "Show usage" }).click();

  const shows = async (window, pattern) => {
    await window
      .locator('.insights-card[aria-label="Claude Code and Codex outside CoWork OS"]')
      .filter({ hasText: pattern })
      .waitFor();
    return card.innerText();
  };
  let text = await shows(page, "3.0M tokens");
  assert.match(text, /2 sessions · 89% of input from cache · \$[\d.]+ at API prices/);
  assert.match(text, /2\.0M tokens/);
  assert.match(text, /2 sessions · at least \$[\d.]+ at API prices/);
  assert.match(text, /Not included: 1 session that CoWork OS started, with 1\.0M tokens\./);
  assert.match(await models(page).innerText(), /a-model-nobody-knows\s+500\.0K tokens\s+price unknown/);
  await card.scrollIntoViewIfNeeded();
  await shot("2-usage");

  // What an agent wrote since is added, and only totals reach the window.
  fs.appendFileSync(log, jsonl([answer("m6", "terminal", inProject, now, million)]));
  await card.getByRole("button", { name: "Refresh" }).click();
  await shows(page, "4.0M tokens");
  const answerText = await page.evaluate(async () =>
    JSON.stringify(
      await window.electronAPI.readAgentUsage({ workspaceId: "__all__", periodDays: 30 }),
    ),
  );
  for (const hidden of [SAID, inProject, "/somewhere/else", "terminal"])
    assert(!answerText.includes(hidden), `The window was told ${hidden}`);

  // A longer period than CoWork itself has been used for.
  await page.getByRole("button", { name: "30d", exact: true }).click();
  text = await shows(page, "5.0M tokens");
  assert.match(text, /Records on this computer start on .*\(Claude Code\)/);

  // One project counts only what ran in its folder.
  await page.getByLabel("Workspace", { exact: true }).selectOption(workspace.id);
  text = await shows(page, "in this project's folder");
  await shows(page, "3.0M tokens");
  assert.match(await card.innerText(), /Codex\s+0 tokens/);
  await page.getByLabel("Workspace", { exact: true }).selectOption("__all__");
  await shows(page, "5.0M tokens");

  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.setContentSize(680, 800);
  });
  await page.waitForFunction(() => window.innerWidth <= 680);
  await card.scrollIntoViewIfNeeded();
  for (const part of [card, models(page)]) {
    const fits = await part.evaluate((node) =>
      [node, ...node.querySelectorAll("span, p, button")].every(
        (each) => each.getBoundingClientRect().right <= node.getBoundingClientRect().right + 8,
      ),
    );
    assert(fits, "The cards fit a narrow window");
  }
  await shot("3-narrow");

  // The choice survives a restart, and turning it off ends the reading.
  const again = await relaunch();
  card = await openUsage(again.page);
  await shows(again.page, "4.0M tokens");
  await card.getByRole("button", { name: "Turn off" }).click();
  await card.getByRole("button", { name: "Show usage" }).waitFor();
  assert.equal(
    await again.page.evaluate(() =>
      window.electronAPI.getAgentUsageState().then(({ enabled }) => enabled),
    ),
    false,
  );
  console.log("Counted Claude Code and Codex outside CoWork OS, without CoWork OS's own sessions.");
}
