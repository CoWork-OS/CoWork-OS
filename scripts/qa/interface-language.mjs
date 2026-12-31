// The interface language in the real app. What it can check depends on the renderer build:
// - a normal build has only English, so there is nothing to choose and an old saved value is ignored
// - a development build also has the made-up test language, so switching can be tried:
//     NODE_ENV=development npx vite build --mode development
//
// node scripts/qa/drive-desktop.mjs scripts/qa/interface-language.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-interface-language
import assert from "node:assert/strict";

const PAGES = ["General", "Appearance", "Notifications", "Keyboard shortcuts"];

export default async function run({ app, page, relaunch, seeded, shot }) {
  const language = (view) => view.evaluate(() => document.documentElement.lang);
  const openSettings = async (view, name) => {
    if (!(await view.getByRole("button", { name: "Appearance", exact: true }).count())) {
      await view.getByRole("button", { name: "Settings", exact: true }).first().click();
    }
    await view.getByRole("button", { name, exact: true }).first().click();
  };
  const picker = (view) => view.locator("select", { has: view.locator('option[value="en"]') });

  await openSettings(page, "General");
  await page.getByRole("heading", { name: "Setup and support" }).waitFor();
  assert.equal(await language(page), "en");
  for (const [index, name] of PAGES.entries()) {
    await openSettings(page, name);
    await page.waitForTimeout(500);
    await shot(`${index + 1}-${name.toLowerCase().replace(" ", "-")}`);
  }
  await openSettings(page, "General");

  if (!(await picker(page).count())) {
    // Earlier versions offered Japanese, so some people still have it saved.
    await page.evaluate(() => window.electronAPI.saveAppearanceSettings({ language: "ja" }));
    await page.reload();
    await openSettings(page, "General");
    await page.getByRole("heading", { name: "Setup and support" }).waitFor();
    assert.equal(await language(page), "en");
    console.log("Only English in this build: no picker, and a saved Japanese shows English");
    return;
  }

  // A choice shows at once, here and in a session's own window.
  await page.evaluate((id) => window.electronAPI.sessionWindows.open(id), seeded.task.id);
  const deadline = Date.now() + 20_000;
  const isOwn = (view) => view.url().includes("sessionWindow=");
  while (!app.windows().some(isOwn) && Date.now() < deadline) await page.waitForTimeout(100);
  const own = app.windows().find(isOwn);
  await own.getByText(seeded.task.title).first().waitFor();
  assert.equal(await picker(page).inputValue(), "en");
  await picker(page).selectOption("en-XA");
  await page.getByRole("heading", { name: "[Šétüp áñd šüppört~~~~~~]" }).waitFor();
  assert.equal(await picker(page).inputValue(), "en-XA");
  assert.equal(await language(page), "en-XA");
  await own.waitForFunction(() => document.documentElement.lang === "en-XA");
  for (const [index, name] of PAGES.entries()) {
    await openSettings(page, name);
    await page.waitForTimeout(500);
    await shot(`${index + 5}-${name.toLowerCase().replace(" ", "-")}-translated`);
  }

  // The next start is in that language from the first render on.
  const next = await relaunch();
  assert.equal(await language(next.page), "en-XA");
  await next.page.addInitScript(() => {
    new MutationObserver((_changes, observer) => {
      if (!document.getElementById("root")?.childElementCount) return;
      window.languageOfFirstRender = document.documentElement.lang;
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await next.page.reload();
  await openSettings(next.page, "General");
  await next.page.getByRole("heading", { name: "[Šétüp áñd šüppört~~~~~~]" }).waitFor();
  assert.equal(await next.page.evaluate(() => window.languageOfFirstRender), "en-XA");

  // Back to English, for good.
  await picker(next.page).selectOption("en");
  await next.page.getByRole("heading", { name: "Setup and support" }).waitFor();
  const last = await relaunch();
  assert.equal(await language(last.page), "en");
}
