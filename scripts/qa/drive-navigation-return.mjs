/**
 * node scripts/qa/drive-desktop.mjs scripts/qa/drive-navigation-return.mjs --sessions=0 --theme=calm --mode=dark --size=1200x820 --shots=output/playwright/navigation
 * Reuse the isolated Work database fixture. Don't send the draft or run an agent.
 */
import assert from "node:assert/strict";
import triage from "./drive-work-triage.mjs";

export default async function navigation(context) {
  return triage({ ...context, checkNavigation });
}

async function checkNavigation({ app, page, visit, shot, outputTaskId, otherTaskId }) {
  const apple = process.platform === "darwin";
  const back = apple ? "Meta+[" : "Alt+ArrowLeft";
  const forward = apple ? "Meta+]" : "Alt+ArrowRight";
  const primary = page.locator(".work-view-actions .primary");
  const history = page.locator(".work-view-history[open]");
  const input = page
    .locator(".main-content")
    .getByRole("textbox", { name: "Message", exact: true });
  const selected = page.locator('[data-task-id="' + outputTaskId + '"].task-item-selected').first();
  const assertFocus = async (control, label) => {
    await control.waitFor();
    await page
      .waitForFunction((el) => document.activeElement === el, await control.elementHandle(), {
        timeout: 2500,
      })
      .catch(async () => {
        const active = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200));
        assert.fail(label + " should have focus, found " + active);
      });
  };
  const zoom = async (factor) => {
    await app.evaluate(({ BrowserWindow }, zoomFactor) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().includes("/renderer/index.html"))
        .webContents.setZoomFactor(zoomFactor);
    }, factor);
    await page.waitForFunction(
      (zoomFactor) => Math.abs(window.innerWidth * zoomFactor - 1200) < 4,
      factor,
    );
  };
  const settle = () => page.waitForTimeout(240); // Wait for useSessionTabs' coalesced navigation entry.
  const checkDraft = async (label) => {
    await selected.waitFor();
    await assertFocus(input, label);
    assert.equal(await input.innerText(), "Retain the planting date", label);
    const selection = await page.evaluate(() => {
      const s = window.getSelection();
      return { text: s.toString(), backward: s.anchorOffset > s.focusOffset };
    });
    assert.deepEqual(selection, { text: "date", backward: true }, label);
  };
  await assertFocus(primary, "Original Work action");
  await zoom(1.6);
  await page.waitForSelector(".work-view-body.compact");
  await assertFocus(primary, "Work action after narrowing");
  await history.waitFor();
  await shot("09-narrow-work");
  await zoom(1);
  await page.waitForSelector(".work-view-body:not(.compact)");
  await assertFocus(primary, "Work action after widening");
  await history.waitFor();
  await settle();
  await page.keyboard.press("Enter");
  await selected.waitFor();
  await input.fill("Retain the planting date");
  await input.press(apple ? "Meta+ArrowRight" : "End");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowLeft");
  await settle();
  await checkDraft("Original selection");
  await page.keyboard.press(apple ? "Meta+K" : "Control+K");
  const menu = page.getByRole("dialog", { name: "Command menu" });
  await menu.waitFor();
  await page.keyboard.press(back);
  await zoom(1.2);
  await menu.waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await checkDraft("After dismissing command menu");
  await zoom(1);
  await checkDraft("After restoring width");
  await shot("10-draft");
  await page.keyboard.press(back);
  await assertFocus(primary, "Returning from conversation to Work");
  await history.waitFor();
  await page.keyboard.press(forward);
  await checkDraft("After going forward to conversation");
  await settle();
  await visit("Library");
  const library = page.locator(".calm-library-card");
  const search = library.getByRole("searchbox");
  await assertFocus(search, "First entry to Library");
  await library.getByRole("button", { name: "Artifacts", exact: true }).click();
  await search.fill("orders.csv");
  const preview = library.locator(".library-output-preview");
  await preview.waitFor();
  assert.match(await preview.getAttribute("aria-label"), /review\/filter.*Claude Code/);
  await search.press("ArrowDown");
  await assertFocus(preview, "Library preview");
  await settle();
  await page.keyboard.press("Enter");
  const modal = page.getByRole("dialog");
  await modal.waitFor();
  await page.keyboard.press(back);
  await modal.waitFor();
  await page.keyboard.press("Escape");
  await modal.waitFor({ state: "detached" });
  await assertFocus(preview, "After dismissing preview");
  await page.keyboard.press("Tab");
  const source = library.getByRole("button", { name: "Open source task", exact: true });
  await assertFocus(source, "Open source task");
  await page.keyboard.press("Enter");
  await checkDraft("After choosing an artifact's source");
  await settle();
  await page.keyboard.press(back);
  await assertFocus(source, "Return to Library source");
  assert.equal(await search.inputValue(), "orders.csv");
  await shot("11-library-return");
  await page.keyboard.press(back);
  await checkDraft("Back through Library to the original conversation");
  await shot("12-conversation-return");

  // Keep the second branch in its own tab and return with the system shortcuts.
  await settle();
  const other = page.locator('[data-task-id="' + otherTaskId + '"]');
  await other
    .locator(".cli-task-select-btn")
    .first()
    .click({ modifiers: [apple ? "Meta" : "Control"] });
  const tablist = page.getByRole("tablist", { name: "Open tabs" });
  await tablist.getByRole("tab", { name: /review\/filter.*Claude Code/ }).waitFor();
  await tablist.getByRole("tab", { name: /review\/set.*Codex/ }).waitFor();
  const next = apple ? "Meta+Alt+ArrowRight" : "Control+PageDown";
  const previous = apple ? "Meta+Alt+ArrowLeft" : "Control+PageUp";
  await page.keyboard.press(next);
  await page
    .locator('[data-task-id="' + otherTaskId + '"].task-item-selected')
    .first()
    .waitFor();
  await input.fill("Keep branch two");
  await input.press(apple ? "Meta+ArrowRight" : "End");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowLeft");
  await settle();
  await page.keyboard.press(apple ? "Meta+K" : "Control+K");
  await menu.waitFor();
  await page.keyboard.press(previous);
  await menu.waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await assertFocus(input, "Second tab draft after menu");
  assert.equal(await input.innerText(), "Keep branch two");
  await page.keyboard.press(previous);
  await checkDraft("Original selection after switching session tabs");
  await shot("13-duplicate-tabs");
  await page.keyboard.press(next);
  await page
    .locator('[data-task-id="' + otherTaskId + '"].task-item-selected')
    .first()
    .waitFor();
  await assertFocus(input, "Second tab on return");
  assert.equal(await input.innerText(), "Keep branch two");
  assert.equal(await page.evaluate(() => window.getSelection().toString()), "two");
  console.log(
    "Passed distinct same-title tab labels, independent draft selections and modal tab guard.",
  );
  console.log(
    "Passed Work reflow, dialog guards, backward draft selection and exact Library source round-trip with two same-title tasks.",
  );
}
