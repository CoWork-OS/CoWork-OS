// node scripts/qa/drive-desktop.mjs scripts/qa/color-themes.mjs --sessions=3 --theme=calm --shots=/tmp/cowork-color-themes
import assert from "node:assert/strict";

const NIGHT = `{
  // As VS Code writes it
  "name": "Night Garden",
  "colors": {
    "editor.background": "#16211c",
    "editor.foreground": "#d7e6dc",
    "sideBar.background": "#101915",
    "editorWidget.background": "#203029",
    "button.background": "#6fd3a0",
  },
}`;

export default async function run({ page: firstPage, relaunch, shot, seeded }) {
  let page = firstPage;
  const themes = () => page.getByRole("region", { name: "Color themes" });
  const theme = (name) => themes().getByRole("button", { name, exact: true });
  const openSettings = async () => {
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    await themes().waitFor();
  };
  const shows = async (background, what) => {
    for (let i = 0; i < 80; i++) {
      const color = await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--color-bg-primary").trim(),
      );
      if (color === background) return;
      await page.waitForTimeout(50);
    }
    assert.fail(`${what}: the background is not ${background}`);
  };
  const choose = (file) => themes().locator('input[type="file"]').setInputFiles(file);
  const file = (name, text) => ({ name, mimeType: "application/json", buffer: Buffer.from(text) });
  const openSession = async () => {
    await page.locator(`[data-task-id="${seeded.tasks[0].id}"]`).first().click();
    await page.locator(".assistant-message").first().waitFor();
  };

  await openSettings();
  await page.getByRole("button", { name: "Light", exact: true }).click();
  const standard = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--color-bg-primary").trim(),
  );
  await shot("1-settings");
  await theme("Paper").click();
  await shows("#fbf7ef", "Paper");
  await shot("2-paper");

  // A file that is no theme changes nothing and says so; a dark theme also turns dark mode on.
  await choose(file("package.json", '{"name": "x"}'));
  await themes().getByRole("alert").getByText("no VS Code color theme").waitFor();
  await shows("#fbf7ef", "After a wrong file");
  await choose(file("night-color-theme.json", NIGHT));
  await shows("#16211c", "The imported theme");
  assert.equal(await theme("Night Garden").getAttribute("aria-pressed"), "true");
  await shot("3-imported");

  // Each mode keeps its own theme, also after a restart.
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await shows("#fbf7ef", "Back in light mode");

  // In Modern the theme sets the accent color, and the note follows light and dark.
  const note = page.getByText("Your color theme sets this.");
  const style = page.locator('.look-option[aria-pressed="true"]').filter({ hasText: /^(Calm|Modern)$/ });
  const before = (await style.innerText()).trim();
  await page.getByRole("button", { name: "Modern", exact: true }).click();
  await note.waitFor();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await shows("#16211c", "Dark in Modern");
  await theme("Standard").click();
  await note.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await note.waitFor();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await note.waitFor({ state: "detached" });
  await theme("Night Garden").click();
  await page.getByRole("button", { name: before, exact: true }).click();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await shows("#16211c", "Back in dark mode");
  ({ page } = await relaunch());
  await shows("#16211c", "After a restart");
  await openSession();
  const box = page.locator(".input-container").first();
  const border = () => box.evaluate((element) => getComputedStyle(element).borderTopColor);
  await box.locator("textarea, [contenteditable]").first().blur();
  const resting = await border();
  await box.locator("textarea, [contenteditable]").first().focus();
  await page.waitForTimeout(400);
  assert.notEqual(await border(), resting, "The message box does not show the focus");
  await shot("4-session");

  await openSettings();
  await themes().getByRole("button", { name: "Remove Night Garden" }).click();
  assert.equal(await theme("Night Garden").count(), 0);
  assert.equal(await theme("Standard").getAttribute("aria-pressed"), "true");
  await theme("High contrast").click();
  await shows("#000000", "High contrast");
  await shot("5-high-contrast");
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await theme("Standard").click();
  await shows(standard, "The standard colors");
  console.log("Color themes can be chosen, imported, kept over a restart and removed.");
}
