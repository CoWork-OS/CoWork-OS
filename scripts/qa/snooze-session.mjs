// node scripts/qa/drive-desktop.mjs scripts/qa/snooze-session.mjs --sessions=3 --theme=calm --shots=/tmp/cowork-snooze-session
import assert from "node:assert/strict";

export default async function run({ page, shot, seeded }) {
  const [first, second] = seeded.tasks;
  const row = (id) => page.locator(`.sidebar [data-task-id="${id}"]`);
  const group = page.getByRole("button", { name: "Snoozed sessions" });
  const menu = async (id) => {
    await row(id).first().hover();
    await row(id)
      .first()
      .getByRole("button", { name: /actions/i })
      .first()
      .click();
  };

  await menu(first.id);
  await page.locator('[data-menu-option="snooze"]').click();
  await page.locator('[data-snooze="tomorrow"]').waitFor();
  await shot("1-times");
  await page.locator('[data-snooze="tomorrow"]').click();

  // It leaves the list for a closed group, also after a restart of the page.
  await group.waitFor();
  await row(first.id).waitFor({ state: "detached" });
  await page.reload();
  await group.waitFor();
  assert.equal(await row(first.id).count(), 0);
  await group.click();
  await row(first.id).first().waitFor();
  await shot("2-snoozed");
  await menu(first.id);
  await page.locator('[data-menu-option="wake"]').click();
  await group.waitFor({ state: "detached" });
  await row(first.id).first().waitFor();

  // From the open session's own menu. A minute's wait stands in for tomorrow.
  await row(second.id).first().click();
  await page.locator(".main-header-task-menu-btn").click();
  await page.locator('.main-header-task-menu-item[data-menu-option="snooze"]').click();
  await shot("3-session-menu");
  await page.locator('.main-header-task-menu-item[data-snooze="hour"]').click();
  await group.waitFor();
  await row(first.id).first().click();
  await page.evaluate((id) => {
    const key = "cowork.sessions.snoozed.v1";
    localStorage.setItem(key, JSON.stringify({ [id]: { until: Date.now() + 1500 } }));
    window.dispatchEvent(new StorageEvent("storage", { key }));
  }, second.id);
  await row(second.id).getByText("Back from snooze").waitFor();
  await group.waitFor({ state: "detached" });
  await shot("4-back");
  let notes = [];
  for (let i = 0; i < 40 && !notes.length; i++) {
    notes = (await page.evaluate(() => window.electronAPI.listNotifications())).filter(
      (note) => note.title === "Back from snooze",
    );
    if (!notes.length) await page.waitForTimeout(100);
  }
  assert.deepEqual(
    notes.map((note) => note.taskId),
    [second.id],
  );
  await row(second.id).first().click();
  await row(second.id).getByText("Back from snooze").waitFor({ state: "detached" });
  console.log("Snoozed sessions left the list, came back on time and were told once.");
}
