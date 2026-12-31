/** Offline browser checks for the real React controls. Host and provider calls are test doubles. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const { outputFiles } = await build({
  entryPoints: [
    fileURLToPath(new URL("./fixtures/onboarding-project-review.jsx", import.meta.url)),
  ],
  bundle: true,
  alias: {
    "pdfjs-dist": fileURLToPath(new URL("./fixtures/review-pdf-draw.mjs", import.meta.url)),
  },
  write: false,
  format: "esm",
  platform: "browser",
  jsx: "automatic",
  // Vite resolves import.meta.glob (the provider logos); esbuild doesn't, so they stay empty here.
  define: { "process.env.NODE_ENV": '"production"', "import.meta.glob": "noGlob" },
  banner: { js: "const noGlob = () => ({});" },
  outfile: "fixture.js",
});
const origin = "http://127.0.0.1:8189";
const browser = await chromium.launch({
  headless: true,
  channel: process.env.COWORK_QA_CHROME_CHANNEL,
});
const errors = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", (error) => errors.push(error.message));
  // Fulfill all requests in Playwright. No listening socket, desktop profile or external network.
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      errors.push("Unexpected external request to " + url.host);
      return route.abort();
    }
    const asset = outputFiles.find((file) => file.path.endsWith(url.pathname));
    if (asset)
      return route.fulfill({
        body: Buffer.from(asset.contents),
        contentType: url.pathname.endsWith(".css") ? "text/css" : "application/javascript",
      });
    return route.fulfill({
      contentType: "text/html",
      body: `<!DOCTYPE html>
      <html class="theme-light visual-calm"><meta charset="utf-8"><link rel="icon" href="data:,">
      <link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js" type="module"></script></html>`,
    });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const prompt = page.getByRole("textbox", { name: "Your first task" });
  await page.goto(origin + "/installed");
  await page.getByText(/Installed program · Signed in with your Claude account/).waitFor();
  await page.getByText(/86% used.*Resets.*Updated 2 minutes ago/).waitFor();
  await button("Connect ChatGPT").waitFor();
  await page.getByText("Installed helpers", { exact: true }).waitFor();
  await page.getByText(/Claude Code · Ask for approval/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.projectCalls), []);
  const text = "Write a project brief.\nKeep this formatting.";
  for (const action of ["Retry task", "Explore CoWork OS"]) {
    await page.goto(origin + "/lost");
    await prompt.fill(text);
    await button("Start task").dblclick();
    await button("Retry task").waitFor();
    assert.equal(await prompt.inputValue(), text);
    if (action === "Retry task") {
      await page.reload();
      await button("Retry task").waitFor();
      assert.equal(await prompt.inputValue(), text);
    }
    await button(action).click();
    const expected = action === "Retry task" ? "success attempts 2" : "explore attempts 1";
    await page.getByText(expected + ", submissions 1", { exact: true }).waitFor();
  }
  await page.goto(origin + "/slow");
  await prompt.fill(text);
  await button("Start task").click();
  await button("Cancel task").click();
  await page.keyboard.press("F8");
  await button("Explore CoWork OS").click();
  await page.getByText("explore attempts 0, submissions 0", { exact: true }).waitFor();

  // Without AI access the request stays on the page, which opens the ways to connect some.
  await page.goto(origin + "/setup");
  await prompt.fill(text);
  await button("Start task").click();
  await page.getByText("Connect AI access to run your task, then start it again.").waitFor();
  assert.equal(await prompt.inputValue(), text);
  await button("Connect OpenRouter").waitFor();
  await prompt.fill("");
  await button("Start without AI").click();
  await page.getByText("explore attempts 0, submissions 0", { exact: true }).waitFor();

  // Nothing is looked through before the click, and a folder that can't be added keeps the page.
  await page.goto(origin + "/projects");
  await button("Find my projects").waitFor();
  assert.equal(await page.evaluate(() => window.projectCalls.length), 0);
  await button("Find my projects").click();
  await page.getByText("1 of 2 chosen, added when you start.").waitFor();
  await page.getByText("weekly limit 40% used").waitFor();
  await button("Start").click();
  await page.getByText("That folder is gone.").waitFor();
  await button("Start").click();
  await page.getByText("explore attempts 0, submissions 0", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.projectCalls), [
    { includeUsage: true },
    { paths: ["/work/app"] },
    { paths: ["/work/app"] },
  ]);
  assert.deepEqual(
    await page.evaluate(
      () => JSON.parse(localStorage["cowork.sidebar.workspace-settings.v1"]).visibleWorkspaceIds,
    ),
    ["app"],
  );
  // The guided setup replaces this page, so the ticked folders are added before it opens.
  await page.goto(origin + "/projects");
  await button("Find my projects").click();
  await page.getByText("1 of 2 chosen, added when you start.").waitFor();
  await button("Personalize first").click();
  await page.getByText("That folder is gone.").waitFor();
  await button("Personalize first").click();
  await button("Skip onboarding").waitFor();
  assert.equal(await page.evaluate(() => window.projectCalls.length), 3);

  console.log(
    "PASS onboarding retry, lost reply, double click, explore, cancel, missing AI access and projects",
  );

  await page.goto(origin + "/project");
  await button("Preview").click();
  await page.getByText(/12 March/).waitFor();
  await button("Show source").click();
  await page.getByText(/\*\*Date\*\*/).waitFor();
  await button("Accept this revision").click();
  await page.getByText("Acceptance history (1)").waitFor();
  await button("Close").click();
  await button("Preview").click();
  await button("Review current revision").waitFor();
  assert.equal(await button("Accept this revision").count(), 0);
  assert.equal(await page.getByText(/13 March/).count(), 0);
  await button("Review current revision").click();
  await page.getByText(/13 March/).waitFor();
  await button("Accept this revision").click();
  await page.getByText("Acceptance history (2)").waitFor();
  await button("Close").click();
  await button("Edit plan").click();
  const kind = page.getByLabel("Output type");
  await kind.selectOption("external_receipt");
  const start = button("Start work");
  assert.ok(await start.isDisabled());
  await page.getByLabel("Receipt source").fill("mcp:Linear:create_issue");
  assert.ok(await start.isEnabled());
  await kind.selectOption("file");
  await page.getByLabel("Exact file path in this folder").fill("../private");
  assert.ok(await start.isDisabled());
  await kind.selectOption("text");
  assert.ok(await start.isEnabled());
  await start.click();
  await button("Starting…").waitFor();
  assert.ok(await kind.isDisabled());
  await button("Switch folder").click();
  await button("Create project").waitFor();
  await button("Return to Northwind").click();
  await button("Edit plan").waitFor();
  await button("Finish save").click();
  await page.getByText("0 starts after saving", { exact: true }).waitFor();
  for (const [extension, expected] of [
    ["docx", "Verified Word brief"],
    ["xlsx", "Sheet 1 · Budget\nA1\tWater\nB1\t15    =SUM(7,8)\nC1\tCurrent total"],
    ["pptx", "Slide 1\nVerified slide brief"],
  ]) {
    await page.goto(origin + "/" + extension);
    await button("Preview").click();
    const preview = page.getByRole("article", { name: "Revision contents" });
    await preview.waitFor();
    assert.equal((await preview.locator("pre").textContent()).trim(), expected);
    await button("Accept this revision").click();
    await page.getByText("Acceptance history (1)").waitFor();
    await button("Close").click();
  }
  await page.goto(origin + "/pdf");
  const accept = button("Accept this revision");
  const pendingPages = page.locator("canvas[data-drawing=waiting]");
  await button("Preview").click();
  await pendingPages.nth(1).waitFor();
  assert.ok(await accept.isDisabled(), "Page metadata alone must not enable PDF acceptance");
  await button("Close").click();
  await button("Preview").click();
  await pendingPages.nth(1).waitFor();
  await page.keyboard.press("F6");
  await page.keyboard.press("F6");
  assert.ok(await accept.isDisabled(), "Draws from the previous preview must not enable this one");
  await page.keyboard.press("F6");
  await page.locator("canvas[data-drawing=done]").waitFor();
  assert.ok(await accept.isDisabled(), "The other visible page has not rendered yet");
  await page.keyboard.press("F7");
  await button("Check file again").waitFor();
  assert.equal(await accept.count(), 0);
  await button("Check file again").click();
  await pendingPages.nth(1).waitFor();
  await page.keyboard.press("F6");
  await page.keyboard.press("F6");
  await accept.click();
  await page.getByText("Acceptance history (1)").waitFor();
  await page.goto(origin + "/pdf-large");
  await button("Preview").click();
  await pendingPages.first().waitFor();
  assert.equal(await pendingPages.count(), 1);
  await page.keyboard.press("F6");
  await page.locator("canvas[data-drawing=done]").waitFor();
  await button("Next page").click();
  await pendingPages.first().waitFor();
  assert.ok(await accept.isDisabled());
  await page.keyboard.press("F6");
  await accept.click();
  await page.getByText("Acceptance history (1)").waitFor();
  console.log("PASS PDF drawing, failed page, stale completion and paged large previews");
  assert.deepEqual(errors, []);
  console.log(
    "PASS project editor, stale save, inert Markdown, replacement warning, separate acceptances and Word, Excel and slide previews",
  );
} finally {
  await browser.close();
}
