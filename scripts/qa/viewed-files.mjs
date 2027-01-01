// node scripts/qa/drive-desktop.mjs scripts/qa/viewed-files.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-viewed-files
//
// Ticks changed files off beside a session in the project folder and beside one with its own
// branch. A tick folds the file, survives a restart, and goes once that file changes, also when
// the file isn't open.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { branchFixture } from "./branch-review-fixture.mjs";

export default async function viewedFiles(context) {
  const { relaunch, seeded, shot } = context;
  let { page, ws, sessions, git, file } = await branchFixture(context);
  const notes = Array.from({ length: 90 }, (_, i) => `Line ${i + 1} of the notes`).join("\n");
  file(ws.path, "notes.md", "Start\n");
  git(ws.path, "add", "notes.md");
  git(ws.path, "commit", "-m", "Add notes");
  file(ws.path, "notes.md", `${notes}\n`);
  file(ws.path, "export.mjs", "export const rows = (ids) => [...new Set(ids)];\n");
  file(ws.path, "new.md", "A new file\n");

  // The seeded session says that it works in the project folder, as one started in the app does.
  ({ page } = await relaunch({
    whileClosed: () => {
      const req = createRequire(path.join(process.cwd(), "package.json"));
      const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
      const manager = new DatabaseManager();
      try {
        manager
          .getDatabase()
          .prepare(
            "UPDATE tasks SET agent_config = json_set(COALESCE(agent_config, '{}'), '$.worktreeMode', 'local') WHERE id = ?",
          )
          .run(seeded.task.id);
      } finally {
        manager.close();
      }
    },
  }));

  const pane = () => page.locator(".br-pane");
  const row = (name) =>
    pane()
      .locator("details")
      .filter({ has: page.getByRole("checkbox", { name: `Viewed ${name}` }) });
  const tick = (name) => pane().getByRole("checkbox", { name: `Viewed ${name}`, exact: true });
  const isOpen = (name) => row(name).evaluate((element) => element.open);
  const show = async (id) => {
    await page.locator(`[data-task-id="${id}"]`).first().click();
    await page.getByRole("button", { name: "Show changes beside conversation" }).click();
    await pane().locator("details").first().waitFor();
  };

  // A session that works in the project folder.
  await show(seeded.task.id);
  await pane().locator(".br-line").first().waitFor();
  assert.equal(
    await pane()
      .getByText(/viewed$/)
      .count(),
    0,
    "No count before the first tick",
  );
  await shot("1-none");
  // The heading stays in view at the end of a long file, and the tick with it.
  if (!(await isOpen("notes.md"))) await row("notes.md").locator("summary").click();
  await pane().getByText("Line 90 of the notes").scrollIntoViewIfNeeded();
  const [body, heading] = await Promise.all([
    pane().locator(".br-pane-body").boundingBox(),
    row("notes.md").locator("summary").boundingBox(),
  ]);
  assert(heading.y >= body.y - 1 && heading.y < body.y + body.height, "The heading stays in view");
  await shot("2-end-of-file");
  await tick("notes.md").click();
  await pane().getByText("1 of 3 viewed", { exact: true }).waitFor();
  assert.equal(await isOpen("notes.md"), false);
  await tick("new.md").focus();
  await page.keyboard.press("Space");
  await pane().getByText("2 of 3 viewed", { exact: true }).waitFor();
  assert.equal(await row("new.md").locator(".br-code").count(), 0, "A tick reads no new file");
  await shot("3-two-viewed");

  // After a restart both are still ticked. One then changes without being open.
  ({ page } = await relaunch({
    whileClosed: () => fs.appendFileSync(path.join(ws.path, "new.md"), "One more line\n"),
  }));
  await show(seeded.task.id);
  await pane().getByText("1 of 3 viewed", { exact: true }).waitFor();
  assert.equal(await tick("notes.md").getAttribute("aria-checked"), "true");
  assert.equal(await tick("new.md").getAttribute("aria-checked"), "false");
  await row("new.md").getByText("Changed since", { exact: true }).waitFor();
  await shot("4-changed-since");
  // Staging shows the same lines, so the tick stays.
  git(ws.path, "add", "notes.md");
  await pane().getByRole("button", { name: "Refresh project changes" }).click();
  await pane().getByText("1 of 3 viewed", { exact: true }).waitFor();
  // A ticked file still opens, and a second click takes the tick away.
  await row("notes.md").locator("summary").click();
  await row("notes.md").locator(".br-line").first().waitFor();
  await tick("notes.md").click();
  await pane()
    .getByText(/viewed$/)
    .waitFor({ state: "detached" });
  assert.equal(await isOpen("notes.md"), true);
  await pane().getByRole("button", { name: "Close side diff" }).click();

  // A session with its own branch: the tick holds in Branch review too, and a commit takes it.
  const [branch] = sessions;
  await show(branch.id);
  await tick("export.mjs").click();
  await pane().getByText("All viewed", { exact: true }).waitFor();
  assert.equal(await isOpen("export.mjs"), false);
  await shot("5-branch");
  await pane().getByRole("button", { name: "Branch review" }).click();
  const review = page.getByRole("dialog", { name: "Review branches" });
  await review.getByText("All viewed", { exact: true }).waitFor();
  await shot("6-branch-review");
  // Somebody who looks for a text finds it in a ticked file as well.
  await review.getByRole("button", { name: "Find in changes" }).click();
  await review.getByRole("searchbox", { name: "Find text or path" }).fill("new Set");
  await review.locator(".br-file mark").first().waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await review.waitFor({ state: "detached" });
  file(branch.wt, "export.mjs", "export const rows = (ids) => Array.from(new Set(ids));\n");
  git(branch.wt, "commit", "-am", "Write it out");
  await pane().getByRole("button", { name: "Refresh changes" }).click();
  await row("export.mjs").getByText("Changed since", { exact: true }).waitFor();
  assert.equal(await isOpen("export.mjs"), true, "A changed file opens again");
  await shot("7-branch-changed");
  console.log("Ticks fold files, survive a restart, and go once the file changes.");
}
