import assert from "node:assert/strict";

export const keys = process.env.QA_RELEASE_KEYS === "1";
export async function tabTo(page, control) {
  await control.waitFor();
  const trace = [];
  for (let i = 0; i < 128; i++) {
    const active = await control.evaluate((el) => document.activeElement === el);
    if (active) return;
    await page.keyboard.press("Tab");
    trace.push(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 90)));
  }
  throw Error(
    "Tab could not reach " +
      (await control.evaluate((el) => el.outerHTML.slice(0, 120))) +
      " via " +
      JSON.stringify(trace.slice(-12)),
  );
}
export async function enter(page, control, key = "Enter") {
  if (!keys) return control.click();
  await tabTo(page, control);
  await page.keyboard.press(key);
}
export async function fits(root) {
  const overflow = await root.evaluate((container) => {
    const bounds = container.getBoundingClientRect();
    const issues = [];
    for (const control of container.querySelectorAll("button, summary, input, select, textarea")) {
      if (!control.getClientRects().length || control.closest("[hidden]")) continue;
      const rect = control.getBoundingClientRect();
      if (
        rect.left < Math.max(0, bounds.left) - 1 ||
        rect.right > Math.min(innerWidth, bounds.right) + 1 ||
        (control.tagName === "BUTTON" && control.scrollWidth > control.clientWidth + 1) ||
        (!control.disabled && control.tabIndex < 0)
      )
        issues.push([
          control.tagName,
          control.textContent.slice(0, 45),
          rect.left,
          rect.right,
          bounds.left,
          bounds.right,
          control.tabIndex,
        ]);
    }
    return issues;
  });
  assert.deepEqual(overflow, []);
}
export async function enlarge(app, page) {
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes("/renderer/index.html"),
    );
    window.webContents.setZoomFactor(1.2);
  });
  await page.waitForFunction(() => Math.abs(innerWidth - 1000) <= 2);
}
