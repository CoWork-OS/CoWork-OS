// node scripts/qa/drive-desktop.mjs scripts/qa/open-in-editor.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-open-in-editor
// The app believes VS Code and Cursor are installed. Starting one is recorded, never done.
import path from "node:path";
import assert from "node:assert/strict";
import { makeCheckoutFixture } from "./checkout-fixture.mjs";

const summary = "The change is in [checkout.txt:1](checkout.txt:1).";

export default async function run(context) {
  const { shot } = context;
  const { app, page, sessions, root, ws } = await makeCheckoutFixture(context, { summary });
  const [base, a] = sessions;
  await app.evaluate(() => {
    const files = process.getBuiltinModule("node:fs/promises");
    const programs = process.getBuiltinModule("node:child_process");
    const access = files.access;
    const spawn = programs.spawn;
    const known =
      /^\/(?:Applications\/(?:Visual Studio Code|Cursor)\.app|usr\/bin\/(?:code|cursor))$/;
    files.access = async (file, ...rest) => {
      const editor = /\.app$|^\/(?:usr|snap)\/(?:local\/)?bin\/|\.local\/bin\//.test(String(file));
      if (!editor) return access(file, ...rest);
      if (!known.test(String(file))) throw new Error("not installed here");
    };
    globalThis.editorStarts = [];
    programs.spawn = (file, args, options) => {
      const all = [file, ...(args ?? [])].join(" ");
      if (!/Visual Studio Code|Cursor|\/bin\/(?:code|cursor)/.test(all))
        return spawn(file, args, options);
      globalThis.editorStarts.push([file, ...args]);
      return spawn(process.platform === "win32" ? "where" : "true", [], { stdio: "ignore" });
    };
  });
  await page.reload();
  const started = async (press) => {
    await app.evaluate(() => void (globalThis.editorStarts = []));
    await press();
    for (let i = 0; i < 60; i++) {
      const [first, ...more] = await app.evaluate(() => globalThis.editorStarts);
      if (first) {
        assert.equal(more.length, 0, "One press starts one editor");
        return first;
      }
      await page.waitForTimeout(100);
    }
    throw new Error("No editor was started");
  };
  const select = async (s) => {
    await page.locator(`[data-task-id="${s.id}"]`).first().click();
    await page.locator(".clickable-file-path").filter({ hasText: "checkout.txt:1" }).waitFor();
  };
  const sessionMenu = () => page.locator(".main-header-task-menu-btn").click();
  const primary = process.platform === "darwin" ? "Meta" : "Control";

  // Settings names the editors that were found and keeps the choice.
  // The app remembers for 20 s what it found before the stand-ins were in place.
  await page.waitForFunction(
    () =>
      window.electronAPI
        .getCodeEditors()
        .then(({ editors }) => editors.map(({ name }) => name).join() === "Cursor,VS Code"),
    undefined,
    { timeout: 30_000, polling: 1_000 },
  );
  await page.evaluate(() => window.electronAPI.chooseCodeEditor("cursor"));
  await page.reload();

  await select(a);
  await sessionMenu();
  const item = page.getByRole("menuitem", { name: "Open in Cursor", exact: true });
  await item.waitFor();
  await shot("1-session-menu");
  let call = await started(() => item.click());
  assert.match(call.join(" "), /Cursor/i);
  assert.equal(call.at(-1), a.wt, "A session opens its own checkout");
  assert.equal((await started(() => page.keyboard.press(`${primary}+Shift+E`))).at(-1), a.wt);

  // A link's line reaches the editor, and the preview opens the file without it.
  const link = page.locator(".clickable-file-path").filter({ hasText: "checkout.txt:1" }).last();
  await link.click({ button: "right" });
  await item.waitFor();
  await shot("2-file-menu");
  call = await started(() => item.click());
  assert.deepEqual(call.slice(-3), [a.wt, "--goto", `${path.join(a.wt, "checkout.txt")}:1`]);
  await link.click();
  const viewer = page
    .locator(".file-viewer-modal")
    .filter({ hasText: `checkout-file-${a.branch}` });
  await viewer.waitFor();
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });

  // From a diff: the first changed line of that file.
  await page.keyboard.press(`${primary}+Shift+D`);
  const fromDiff = page.getByRole("button", { name: "Open checkout.txt in Cursor", exact: true });
  await fromDiff.waitFor();
  await shot("3-diff");
  call = await started(() => fromDiff.click());
  assert.equal(call.at(-1), `${path.join(a.wt, "checkout.txt")}:1`);
  await page.keyboard.press(`${primary}+Shift+D`);

  await select(base);
  assert.equal((await started(() => page.keyboard.press(`${primary}+Shift+E`))).at(-1), root);

  // The menu stays inside the smallest window, and its last item can be reached.
  const resize = (width, height) =>
    app.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()
          .find((window) => window.webContents.getURL().includes("/renderer/index.html"))
          .setSize(...size),
      [width, height],
    );
  await resize(680, 560);
  await page.waitForFunction(() => window.innerWidth < 700);
  await sessionMenu();
  await item.waitFor();
  const last = page.locator(".main-header-task-menu-item").last();
  await last.scrollIntoViewIfNeeded();
  for (const part of [page.locator(".main-header-task-menu"), last]) {
    const box = await part.boundingBox();
    const [width, height] = await page.evaluate(() => [window.innerWidth, window.innerHeight]);
    assert.ok(box.x >= 0 && box.x + box.width <= width, "The menu is cut off at the side");
    assert.ok(box.y >= 0 && box.y + box.height <= height, "The menu is cut off at the bottom");
  }
  await shot("4-smallest-window");
  await page.keyboard.press("Escape");
  await resize(1440, 900);
  await page.waitForFunction(() => window.innerWidth > 1200);

  // The person sees why nothing opened.
  const refused = await page.evaluate(
    (folder) =>
      window.electronAPI.openInCodeEditor({ workspacePath: folder }).then(
        () => "",
        (error) => error.message,
      ),
    path.dirname(ws.path),
  );
  assert.match(refused, /doesn't know this project folder/);

  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  const choice = page.getByLabel("Code editor", { exact: true });
  await choice.scrollIntoViewIfNeeded();
  assert.equal(await choice.inputValue(), "cursor");
  await shot("5-settings");
  await choice.selectOption({ label: "VS Code" });
  await page.waitForFunction(() =>
    window.electronAPI.getCodeEditors().then(({ current }) => current.name === "VS Code"),
  );
  console.log("Opened sessions, files at a line and the project in the chosen editor.");
}
