// node scripts/qa/drive-desktop.mjs scripts/qa/session-window.mjs --sessions=3 --theme=calm --shots=/tmp/cowork-session-window
import assert from "node:assert/strict";

export default async function run({ app, page, shot, seeded }) {
  const [first, second] = seeded.tasks;
  const row = (id) => page.locator(`.sidebar [data-task-id="${id}"]`).first();
  const composer = (view) =>
    view.locator(".main-content textarea, .main-content [contenteditable=true]").first();
  const windowOf = async (id) => {
    const isIt = (view) => view.url().includes(`sessionWindow=${id}`);
    const deadline = Date.now() + 20_000;
    while (!app.windows().some(isIt) && Date.now() < deadline) await page.waitForTimeout(100);
    const view = app.windows().find(isIt);
    assert.ok(view, "The session's window did not open");
    view.setDefaultTimeout(15_000);
    return view;
  };
  const chooseInHeader = async (view, label) => {
    await view.locator(".main-header-task-menu-btn").click();
    await view.getByRole("menuitem", { name: label }).click();
  };
  const closed = (view) =>
    view.isClosed() ? Promise.resolve() : view.waitForEvent("close", { timeout: 15_000 });

  // The open session, with a draft typed a moment ago, moves to its own window.
  await row(first.id).click();
  await composer(page).fill("Written in the main window");
  await page.locator(".main-header-task-menu-btn").click();
  await page.getByRole("menuitem", { name: "Open in own window" }).waitFor();
  await shot("1-menu");
  await page.getByRole("menuitem", { name: "Open in own window" }).click();
  const own = await windowOf(first.id);
  await own.getByText(first.title).first().waitFor();
  await own.waitForFunction(() =>
    [
      ...document.querySelectorAll(".main-content textarea, .main-content [contenteditable=true]"),
    ].some((box) => (box.value ?? box.textContent).includes("Written in the main window")),
  );
  assert.equal(await own.locator(".sidebar, .sidebar-rail, .title-bar-search").count(), 0);
  await shot("2-main-after");
  const pictures = process.argv.find((value) => value.startsWith("--shots="))?.slice(8);
  if (pictures) await own.screenshot({ path: `${pictures}/3-own-window.png` });

  // The main window has let go of it. Its row leads to the window instead of a second copy.
  const inMain = () => page.locator(".main-header-title", { hasText: first.title }).count();
  assert.equal(await inMain(), 0);
  await row(first.id).click();
  await page.waitForTimeout(500);
  assert.equal(await inMain(), 0);
  assert.equal(app.windows().filter((view) => view.url().includes("sessionWindow=")).length, 1);
  await page.reload();
  await row(second.id).waitFor();
  await row(first.id).click();
  await page.waitForTimeout(500);
  assert.equal(await inMain(), 0, "After a reload the main window opened a second copy");

  // A message sent there reaches the session.
  await composer(own).fill("Hello from its own window");
  await composer(own).press("Enter");
  await own.locator(".main-content").getByText("Hello from its own window").first().waitFor();

  // The rest of the app opens in the main window and leaves this one alone.
  await own.evaluate(() =>
    window.electronAPI.sessionWindows.showInMain({ view: "settings", settings: '"appearance"' }),
  );
  await page.locator(".settings-page, .settings-panel, .settings-view").first().waitFor();
  assert.equal(own.isClosed(), false);
  await page.keyboard.press("Escape");

  // A new look from Settings shows there too.
  const isLight = () =>
    own.evaluate(() => document.documentElement.classList.contains("theme-light"));
  const light = await isLight();
  await page.evaluate(
    (themeMode) => window.electronAPI.saveAppearanceSettings({ themeMode }),
    light ? "dark" : "light",
  );
  await own.waitForFunction(
    (was) => document.documentElement.classList.contains("theme-light") !== was,
    light,
  );

  // Back to the main window with what was typed last, without waiting for a save.
  await composer(own).fill("Typed just before closing");
  const gone = closed(own);
  await chooseInHeader(own, "Move to main window");
  await gone;
  await page.locator(".main-header-title", { hasText: first.title }).first().waitFor();
  await page.waitForFunction(() =>
    [
      ...document.querySelectorAll(".main-content textarea, .main-content [contenteditable=true]"),
    ].some((box) => (box.value ?? box.textContent).includes("Typed just before closing")),
  );
  await page.locator(".main-content").getByText("Hello from its own window").first().waitFor();
  await shot("4-back");

  // The app's browser lives in the main window: when an agent opens it, the session comes back.
  await chooseInHeader(page, "Open in own window");
  const again = await windowOf(first.id);
  await again.getByText(first.title).first().waitFor();
  const back = closed(again);
  await app.evaluate(({ BrowserWindow }, taskId) => {
    BrowserWindow.getAllWindows()
      .find((window) => /renderer\/index\.html$/.test(window.webContents.getURL()))
      .webContents.send("browserWorkbench:openRequest", {
        requestId: "check",
        taskId,
        sessionId: "default",
      });
  }, first.id);
  await back;
  await page.locator(".browser-workbench").first().waitFor();

  // A message found in the main window is shown there, so its session comes back for it.
  await chooseInHeader(page, "Open in own window");
  const searched = await windowOf(first.id);
  await searched.getByText(first.title).first().waitFor();
  await row(second.id).click();
  await page.locator(".title-bar-search").click();
  await page.locator("[role=dialog] input").first().fill("its own window");
  const returned = closed(searched);
  await page.locator("[role=option]", { hasText: "Hello from" }).first().click();
  await returned;
  await page.locator(".main-header-title", { hasText: first.title }).first().waitFor();

  // From the sidebar, and closed with the window's own button.
  await row(second.id).hover();
  await row(second.id)
    .getByRole("button", { name: /actions/i })
    .first()
    .click();
  await page.locator('.sidebar-session-menu [data-menu-option="session-window"]').click();
  const other = await windowOf(second.id);
  await other.getByText(second.title).first().waitFor();
  const shut = closed(other);
  await app.evaluate(({ BrowserWindow }, id) => {
    BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().includes(`sessionWindow=${id}`))
      .close();
  }, second.id);
  await shut;
  await row(second.id).click();
  await page.locator(".main-header-title", { hasText: second.title }).first().waitFor();
  // Archiving the session there ends its window, and the main one drops the row.
  await chooseInHeader(page, "Open in own window");
  const last = await windowOf(second.id);
  await last.getByText(second.title).first().waitFor();
  const ended = closed(last);
  await chooseInHeader(last, "Archive task");
  await ended;
  await row(second.id).waitFor({ state: "detached" });
  console.log("A session moved to its own window and back with its draft and messages.");
}
