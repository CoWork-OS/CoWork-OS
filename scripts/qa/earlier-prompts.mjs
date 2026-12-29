// node scripts/qa/drive-desktop.mjs scripts/qa/earlier-prompts.mjs --sessions=3 --theme=calm --shots=/tmp/cowork-earlier-prompts
import assert from "node:assert/strict";

export default async function run({ page, shot, seeded }) {
  const box = () => page.getByRole("textbox", { name: "Message", exact: true });
  const text = async () => (await box().innerText()).replace(/\u200b/g, "").trim();
  const press = async (key, expected) => {
    await box().press(key);
    const matches = typeof expected === "string" ? (now) => now === expected : expected;
    for (let i = 0; i < 40; i++) {
      if (matches(await text())) return text();
      await page.waitForTimeout(50);
    }
    assert.fail(`${key} left ${JSON.stringify(await text())} in the message box`);
  };
  const saved = await page.evaluate(() => window.electronAPI.listTasks({ limit: 150 }));
  assert.ok(saved.length >= 3 && seeded.tasks.length >= 3);
  const prompts = [
    ...new Set(
      saved
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((task) => (task.userPrompt || task.rawPrompt || task.prompt).trim()),
    ),
  ];
  assert.ok(prompts.length >= 2, "The sample sessions need different prompts");

  // Home: up from an empty box, on to an older one, and down to the empty box again.
  await box().click();
  await press("ArrowUp", prompts[0]);
  await shot("1-home");
  await press("ArrowUp", prompts[1]);
  await press("ArrowDown", prompts[0]);
  await press("ArrowDown", "");

  // Typed words pick the prompts that contain them, and are not lost.
  const word = prompts[1].split(/\s+/).find((part) => !prompts[0].includes(part));
  await box().pressSequentially(word);
  await press("Alt+ArrowUp", (now) => now !== word && now.includes(word));
  await press("Alt+ArrowDown", word);
  // An edited prompt is the person's own: the arrow moves the cursor again.
  await press("Alt+ArrowUp", (now) => now !== word);
  await box().pressSequentially("!");
  const edited = await text();
  await box().press("ArrowUp");
  await page.waitForTimeout(300);
  assert.equal(await text(), edited);
  await box().press("ControlOrMeta+a");
  await box().press("Backspace");

  // A session: its own latest message comes first.
  await page.locator(`[data-task-id="${seeded.tasks[0].id}"]`).first().click();
  await page.locator(".assistant-message").first().waitFor();
  await box().click();
  await box().pressSequentially("Add the totals too");
  await box().press("Enter");
  await page.getByText("Add the totals too").first().waitFor();
  await press("Alt+ArrowUp", "Add the totals too");
  await shot("2-session");
  await press("ArrowDown", "");

  // An earlier command comes back without its menu, so the arrow goes on to older messages.
  const command = await page.evaluate(
    (workspaceId) =>
      window.electronAPI.createTask({ title: "Command", prompt: "/doctor", workspaceId }),
    saved[0].workspaceId,
  );
  assert.ok(command.id);
  await box().pressSequentially("/doc");
  await page.locator(".mention-autocomplete-dropdown").waitFor();
  await box().press("Escape");
  await press("Alt+ArrowUp", "/doctor");
  await page.waitForTimeout(400);
  assert.equal(await page.locator(".mention-autocomplete-dropdown").count(), 0);
  await press("ArrowDown", "/doc");
  console.log("Earlier prompts came back at Home and in a session.");
}
