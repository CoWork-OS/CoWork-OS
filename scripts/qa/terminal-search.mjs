// node scripts/qa/drive-desktop.mjs scripts/qa/terminal-search.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-terminal-search
//
// Finds text in a real shell's output: the newest match first, older ones above it, while more
// output arrives, and without a typed letter reaching the shell.
import assert from "node:assert/strict";

const MAC = process.platform === "darwin";

export default async function terminalSearch({ page, seeded, shot }) {
  await page.locator(`[data-task-id="${seeded.task.id}"]`).first().click();
  await page.locator(".title-bar-more-btn").click();
  await page.locator(".title-bar-more-item").filter({ hasText: "Terminal" }).first().click();
  const dock = page.locator(".terminal-dock");
  const screen = dock.locator(".terminal-dock-xterm.active");
  await screen.locator(".xterm-rows").waitFor();
  const rows = () => screen.locator(".xterm-rows").innerText();
  const until = async (what, check) => {
    for (let i = 0; i < 80; i++) {
      if (await check()) return;
      await page.waitForTimeout(100);
    }
    assert.fail(`${what}\n${await rows()}`);
  };
  const run = async (command, done) => {
    await screen.locator("textarea").focus();
    await page.keyboard.type(command);
    await page.keyboard.press("Enter");
    await until(`No ${done}`, async () => (await rows()).includes(done));
  };
  await until("No prompt", async () => (await rows()).trim().length > 0);
  await run(
    `for i in $(seq 1 400); do [ $((i % 100)) = 0 ] && echo "step $i Needle found" || echo "step $i ok"; done; echo "all"_done`,
    "all_done",
  );

  const field = dock.getByRole("textbox", { name: "Find in terminal" });
  const count = dock.locator(".terminal-search-count");
  const says = (text) => until(`Not "${text}"`, async () => (await count.innerText()) === text);
  await shot("1-before");
  await page.keyboard.press(MAC ? "Meta+f" : "Control+Shift+f");
  await field.waitFor();
  assert.equal(
    await page.locator(".session-find-bar").count(),
    0,
    "The conversation's find opened",
  );
  // The command line itself holds the word too, as the oldest match.
  await page.keyboard.type("needle F");
  await says("5 of 5");
  assert((await rows()).includes("step 400 Needle found"));
  await shot("2-newest");
  await page.keyboard.press("Enter");
  await says("4 of 5");
  await until("No older match on screen", async () =>
    (await rows()).includes("step 300 Needle found"),
  );
  await shot("3-older");

  // More output arrives. The match, the view and the cursor stay.
  await page.evaluate(async () => {
    const api = window.electronAPI;
    const [workspace] = await api.listWorkspaces();
    const [tab] = await api.listTerminalTabs(workspace.id);
    await api.writeTerminalTabInput({
      tabId: tab.id,
      workspaceId: workspace.id,
      input: `echo "one more Needle "found\r`,
    });
  });
  await says("4 of 6");
  assert((await rows()).includes("step 300 Needle found"), "New output moved the view");
  await page.keyboard.type("ound in");
  await says("No matches");
  assert.equal(await field.inputValue(), "needle Found in", "The cursor left the field");
  await field.fill("step 300 n");
  await says("1 of 1");

  // Closing leaves the match selected and the cursor in the terminal.
  await page.keyboard.press("Escape");
  await field.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest(".xterm")), true);
  await until("The match is not selected", async () =>
    Boolean(await screen.locator(".xterm-selection div").count()),
  );
  await shot("4-closed");
  await page.keyboard.type("echo typed_again");
  await page.keyboard.press("Enter");
  await until("No typed_again", async () => /^typed_again/m.test(await rows()));
  assert(!/needle F|step 300 n$/m.test(await rows()), "The search reached the shell");

  // The button opens it too.
  await dock.getByRole("button", { name: "Find in terminal" }).click();
  await field.fill("typed_again");
  await says("2 of 2");
  await shot("5-button");

  // A new tab starts without the search of the last one.
  await dock.locator(".terminal-dock-tab-close").first().click();
  await field.waitFor({ state: "detached" });
  await dock.getByRole("button", { name: "New terminal tab" }).click();
  await screen.locator("textarea").waitFor({ state: "attached" });
  await page.waitForTimeout(500);
  assert.equal(await field.count(), 0, "The search came back in a new tab");
  console.log("Found in the scrollback, kept its place, and sent the shell nothing.");
}
