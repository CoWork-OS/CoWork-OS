// node scripts/qa/drive-desktop.mjs scripts/qa/answers-as-written.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-answers-as-written
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const RANGES = "Months 1~3 are partial, so compare 4~9 instead.";

export default async function run({ page, shot, seeded, model }) {
  // A real picture and a real text file in a folder whose name has a space.
  const folder = path.join(seeded.workspace.path, "My Docs");
  fs.mkdirSync(folder);
  await page.screenshot({
    path: path.join(folder, "sales chart 1.png"),
    clip: { x: 0, y: 0, width: 480, height: 200 },
  });
  fs.writeFileSync(path.join(folder, "sales notes.txt"), "Totals by month\n");
  model.reply = () =>
    [
      RANGES,
      "~~Draft~~ Final numbers:",
      `![Sales chart](${folder}/sales chart 1.png)`,
      `The notes are in [Sales notes](${folder}/sales notes.txt).`,
    ].join("\n\n");

  await page.locator(`[data-task-id="${seeded.task.id}"]`).first().click();
  await page.locator(".assistant-message").first().waitFor();
  const box = page.getByRole("textbox", { name: "Message", exact: true });
  await box.click();
  await box.pressSequentially("Show me the sales numbers");
  await box.press("Enter");
  await page.getByText("Final numbers").first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(2500);
  await shot("1-answer");

  const answer = page.locator(".assistant-message").last();
  assert.ok((await answer.innerText()).includes(RANGES), "The tildes or the words are gone");
  assert.deepEqual(await answer.locator("del").allInnerTexts(), ["Draft"]);
  const picture = answer.locator('img[alt="Sales chart"]');
  await picture.waitFor();
  assert.ok(await picture.evaluate((image) => image.complete && image.naturalWidth > 0));

  await answer.getByRole("link", { name: "Sales notes" }).click();
  await page.getByText("Totals by month").first().waitFor();
  await shot("2-file");
}
