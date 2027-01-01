// node scripts/qa/drive-desktop.mjs scripts/qa/kept-draft.mjs --sessions=3 --theme=calm --shots=/tmp/cowork-kept-draft
import assert from "node:assert/strict";

export default async function run({ page: firstPage, relaunch, shot, seeded }) {
  let page = firstPage;
  const open = (index) =>
    page.locator(`[data-task-id="${seeded.tasks[index].id}"]`).first().click();
  const box = () => page.getByRole("textbox", { name: "Message", exact: true });
  const text = async () => (await box().innerText()).replace(/\u200b/g, "").trim();
  const line = () => page.getByRole("group", { name: "Draft kept for later" });
  const until = async (what, check) => {
    for (let i = 0; i < 80; i++) {
      if (await check()) return;
      await page.waitForTimeout(50);
    }
    assert.fail(`${what}. Box: ${JSON.stringify(await text())}, lines: ${await line().count()}`);
  };
  const shows = (message, kept) =>
    until(`Expected ${JSON.stringify(message)} with ${JSON.stringify(kept)} kept`, async () => {
      const lines = await line().count();
      if ((await text()) !== message || lines !== (kept ? 1 : 0)) return false;
      return !kept || (await line().innerText()).includes(kept);
    });
  const file = (name) => page.locator(".attachment-panel").getByText(name);
  const attach = async (name) => {
    await box().evaluate((element, fileName) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File(["Totals by month"], fileName, { type: "text/csv" }));
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true }));
    }, name);
    await file(name).waitFor();
  };

  // Home: the button sets the message aside, the shortcut swaps, the line brings it back.
  const first = "Compare the March totals with the plan";
  const second = "Which files changed yesterday?";
  await box().click();
  await page.keyboard.press("ControlOrMeta+s");
  await shows("", "");
  await box().pressSequentially(first);
  await shot("1-home-button");
  await page.getByRole("button", { name: "Keep this draft for later" }).click();
  await shows("", first);
  await shot("2-home-kept");
  await box().pressSequentially(second);
  await line().getByRole("button", { name: "Swap" }).waitFor();
  await page.keyboard.press("ControlOrMeta+s");
  await shows(first, second);
  await page.keyboard.press("ControlOrMeta+s");
  await shows(second, first);

  // A session has its own, with a file, and sending leaves it alone.
  await open(0);
  await page.locator(".assistant-message").first().waitFor();
  await shows("", "");
  await box().click();
  await box().pressSequentially("Use this file for the chart");
  await attach("totals.csv");
  await until("The file was not saved with the draft", async () => {
    await page.keyboard.press("ControlOrMeta+s");
    await page.waitForTimeout(150);
    return (await line().count()) === 1;
  });
  await shows("", "Use this file for the chart");
  assert.equal(await file("totals.csv").count(), 0);
  await box().pressSequentially("First tell me the total");
  await shot("3-session-swap");
  await box().press("Enter");
  await page.getByText("First tell me the total").first().waitFor();
  await shows("", "Use this file for the chart");

  // Another session shows none of it; discarding asks first.
  await open(1);
  await shows("", "");
  await box().click();
  await box().pressSequentially("Not needed");
  await page.keyboard.press("ControlOrMeta+s");
  await shows("", "Not needed");
  await line().getByRole("button", { name: "Discard the kept draft" }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await shows("", "Not needed");
  await line().getByRole("button", { name: "Discard the kept draft" }).click();
  await shot("4-discard");
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await shows("", "");
  // After a restart the discarded one is gone; the other is still there and returns with its file.
  ({ page } = await relaunch());
  await open(1);
  await page.waitForTimeout(500);
  await shows("", "");
  await open(0);
  await shows("", "Use this file for the chart");
  await shot("5-session-kept");
  await line().getByRole("button", { name: "Bring back" }).click();
  await shows("Use this file for the chart", "");
  await file("totals.csv").waitFor();
  await shot("6-session-back");
  console.log("A kept draft came back at Home and in a session, with its file.");
}
