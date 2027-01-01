// node scripts/qa/drive-desktop.mjs scripts/qa/full-access-browser.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-full-access-browser
//
// A session with Full access opens a link in CoWork's own browser and reads the page, without a
// card and without a refusal. Needs Playwright's browser (`npx playwright install chromium`).
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const WORDS = "Nine boats cross the bay at dawn.";

async function until(read, explain) {
  for (let i = 0; i < 300; i += 1) {
    const result = await read();
    if (result) return result;
    await delay(200);
  }
  throw new Error(`Timed out waiting for ${explain}`);
}

/** The test app has a home folder of its own; the browser is in the person's. */
function lendBrowser(profile) {
  const cache = process.platform === "darwin" ? "Library/Caches" : ".cache";
  const installed = path.join(os.userInfo().homedir, cache, "ms-playwright");
  assert(fs.existsSync(installed), "Run `npx playwright install chromium` first");
  const folder = path.join(profile, "home", cache);
  fs.mkdirSync(folder, { recursive: true });
  fs.symlinkSync(installed, path.join(folder, "ms-playwright"));
}

export default async function fullAccessBrowser({ page, model, profile, seeded, shot }) {
  lendBrowser(profile);
  let visits = 0;
  const site = http.createServer((request, response) => {
    if (request.url === "/reel") visits += 1;
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(`<!doctype html><title>Harbour reel</title><h1>${WORDS}</h1>`);
  });
  site.listen(0, "127.0.0.1");
  await once(site, "listening");
  const url = `http://127.0.0.1:${site.address().port}/reel`;

  const call = (name, args) => ({
    role: "assistant",
    content: "",
    tool_calls: [
      {
        id: `call-${model.requests.length}`,
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  });
  const steps = [
    ["browser_navigate", { url }],
    ["browser_get_content", {}],
  ];
  model.plan = "Open the link in the browser and describe the page";
  model.reply = ({ messages, tools }) => {
    if (!tools.includes("browser_navigate")) return "Harbour reel";
    const results = messages.filter(({ role }) => role === "tool");
    const next = steps[results.length];
    if (next) return call(...next);
    const read = JSON.stringify(results).includes(WORDS);
    return read ? `The page says: ${WORDS}` : "I could not open the page.";
  };

  try {
    const task = await page.evaluate((options) => window.electronAPI.createTask(options), {
      workspaceId: seeded.workspace.id,
      title: "Describe the harbour reel",
      prompt: `Open ${url} in the browser and tell me what the page says.`,
      generateTitle: false,
      agentConfig: { accessProfileId: "full_access", executionMode: "execute" },
    });
    await page.getByText("Describe the harbour reel").first().click();
    let events = [];
    await until(async () => {
      events = await page.evaluate((id) => window.electronAPI.getTaskEvents(id), task.id);
      const { status } = await page.evaluate((id) => window.electronAPI.getTask(id), task.id);
      return ["completed", "failed", "paused", "blocked"].includes(status);
    }, "the session to finish");
    await delay(800);
    await shot("full-access-browser");

    const ofType = (name) =>
      events.filter((event) => [event.type, event.legacyType].includes(name));
    const refused = ofType("tool_error").map(({ payload }) => payload.error);
    assert.deepEqual(refused, [], "No tool was refused");
    assert.equal(ofType("approval_requested").length, 0, "Nobody was asked");
    assert.equal(visits, 1, "The browser opened the link once");
    await page.getByText(`The page says: ${WORDS}`).first().waitFor();
    console.log("A session with Full access opened a link and read the page without a question.");
  } finally {
    site.close();
  }
}
