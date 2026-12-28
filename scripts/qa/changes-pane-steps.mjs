import assert from "node:assert/strict";
import { keys, enter, fits } from "./branch-review-input.mjs";

const shortcut = process.platform === "darwin" ? "Meta+Shift+d" : "Control+Shift+d";
const pane = (page) => page.locator(".br-pane");
const input = (page) => page.locator(".input-textarea").last();
async function readInput(page) {
  return input(page).evaluate((el) => el.value ?? el.innerText);
}
export async function inspectBesideChat({ page, shot, model, head }) {
  const panel = pane(page);
  const actions = page.locator(".message-actions").last();
  const more = actions.getByRole("button", { name: "More answer actions", exact: true });
  await more.click();
  for (const name of ["Reply", "Ask aside", "Select text"]) {
    assert.equal(
      await actions.getByRole("button", { name, exact: true }).count(),
      1,
      name + " should appear once after the task finishes",
    );
  }
  await more.click();
  const old = "Is the file order stable?";
  await input(page).fill(old);
  const requests = model.requests.length;
  if (keys) await page.keyboard.press(shortcut);
  else await page.getByRole("button", { name: "Show changes beside conversation" }).click();
  const region = panel.getByRole("region", { name: "Difference in export.mjs" });
  await region.waitFor();
  await panel.getByText(head.slice(0, 8), { exact: true }).waitFor();
  await fits(panel);
  const split = panel.getByRole("button", { name: "Split", exact: true });
  await enter(page, split);
  await panel.locator(".br-split").first().waitFor();
  await shot("02d-beside");
  const button = panel.getByRole("button", { name: "Reference export.mjs in your draft" });
  if (!keys) {
    // Select actual displayed source lines, including a search-independent mixed hunk.
    await region.evaluate((el) => {
      const start = el.querySelector('code[data-after="2"]');
      const end = el.querySelector('code[data-after="4"]');
      const range = document.createRange();
      range.setStart(start, 0);
      range.setEndAfter(end);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
  }
  await enter(page, button);
  await panel.getByText(/Added to your draft/).waitFor();
  const text = await readInput(page);
  assert.ok(text.startsWith(old), text);
  assert.ok(
    text.includes('"export.mjs"' + (keys ? "" : ":2-4") + " (branch at " + head.slice(0, 8) + ")"),
    text,
  );
  assert.doesNotMatch(text, /seen\.add|rows\.filter|35\.00/);
  assert.equal(model.requests.length, requests);
  console.log(
    "The reference preserved existing draft text without copying source or sending a message.",
    text,
  );
  await shot("02e-reference");
  await input(page).fill("");
  await enter(page, panel.getByRole("button", { name: "Branch review", exact: true }));
  const modal = page.getByRole("dialog", { name: "Review branches" });
  await modal.locator(".br-file").first().waitFor();
  await page.keyboard.press(shortcut);
  await modal.locator(".br-file").first().waitFor();
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  await panel.locator(".br-split").first().waitFor();
  await page.keyboard.press(shortcut);
  await panel.waitFor({ state: "detached" });
  assert.ok(await page.locator(".br-dock-button").evaluate((el) => el === document.activeElement));
}
export async function watchLive(page) {
  await page.keyboard.press(shortcut);
  await pane(page).locator(".br-file").first().waitFor();
  await pane(page)
    .getByText(/Merge blocked/)
    .waitFor();
}
export async function checkChanged(page, shot) {
  const panel = pane(page);
  await panel.getByText(/Changed after check/).waitFor({ timeout: 9500 });
  await panel.locator(".br-file").filter({ hasText: "customer.csv" }).waitFor();
  assert.equal(await panel.locator(".br-file").count(), 1);
  await panel.getByText("+2,35.00", { exact: true }).waitFor();
  await shot("04c-live-preview");
  await page.keyboard.press(shortcut);
  await panel.waitFor({ state: "detached" });
  console.log("The visible side diff refreshed the late CSV row and withdrew the pass.");
}
