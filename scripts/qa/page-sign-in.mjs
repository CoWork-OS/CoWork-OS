// node scripts/qa/drive-desktop.mjs scripts/qa/page-sign-in.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-page-sign-in
//
// A site that asks for a name and password before it shows a page. The person signs in through
// the private window: a wrong password asks again, Cancel shows the site's own refusal, and an
// agent's navigation waits for the answer without the password reaching the model or the
// session's events. The site, the name and the password are made up and stay on 127.0.0.1.
import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const WORDS = "Nine boats cross the bay at dawn.";
const NAME = "fixture-reader";
const PASSWORD = "fixture-page-password-canary";

async function until(read, explain) {
  for (let i = 0; i < 150; i += 1) {
    const result = await read();
    if (result) return result;
    await delay(200);
  }
  throw new Error(`Timed out waiting for ${explain}`);
}

export default async function pageSignIn({ page, app, model, seeded, shot }) {
  const expected = `Basic ${Buffer.from(`${NAME}:${PASSWORD}`).toString("base64")}`;
  const site = http.createServer((request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    if (request.headers.authorization === expected) {
      response.end(
        `<!doctype html><title>Harbour log</title><body style="font:18px system-ui;padding:40px"><h1>Harbour log</h1><p>${WORDS}</p>`,
      );
      return;
    }
    response.writeHead(401, { "www-authenticate": 'Basic realm="Harbour staging"' });
    response.end("<!doctype html><title>Refused</title><h1>401 Authorization required</h1>");
  });
  site.listen(0, "127.0.0.1");
  await once(site, "listening");
  const origin = `http://127.0.0.1:${site.address().port}`;

  // The private window only opens in a visible app; these checks keep the window hidden.
  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows())
      if (window.webContents.getURL().includes("renderer/index.html"))
        window.isVisible = () => true;
  });
  const shown = () =>
    app.evaluate(async ({ webContents }, start) => {
      const tab = webContents.getAllWebContents().find((one) => one.getURL().startsWith(start));
      return tab ? await tab.executeJavaScript("document.body?.innerText || ''") : "";
    }, origin);
  const dialog = page.getByRole("dialog", { name: /^Sign in to 127\.0\.0\.1/ });
  const answer = async (password) => {
    await dialog.waitFor();
    await dialog.getByLabel("Name", { exact: true }).fill(NAME);
    await dialog.getByLabel("Password", { exact: true }).fill(password);
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  };
  const go = async (route) => {
    const address = page.getByLabel("Browser URL");
    await address.click();
    await delay(100); // The first click selects the whole address.
    await address.fill(`${origin}${route}`);
    await address.press("Enter");
  };
  const forget = (workspaceId) =>
    page.evaluate(
      (id) => window.electronAPI.clearBrowserData({ workspaceId: id, types: ["cookies"] }),
      workspaceId,
    );

  try {
    model.plan = "Read the harbour log";
    model.reply = () => "Ready.";
    const task = await page.evaluate((options) => window.electronAPI.createTask(options), {
      workspaceId: seeded.workspace.id,
      title: "Read the harbour log",
      prompt: "Say that you are ready.",
      generateTitle: false,
      agentConfig: { accessProfileId: "full_access", executionMode: "execute" },
    });
    const finished = () =>
      until(async () => {
        const { status } = await page.evaluate((id) => window.electronAPI.getTask(id), task.id);
        return ["completed", "failed", "paused", "blocked"].includes(status);
      }, "the session to finish");
    await page.getByText("Read the harbour log").first().click();
    await finished();
    await page
      .locator(".title-bar-more")
      .getByRole("button", { name: "More", exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Open browser", exact: true }).click();
    await page.getByLabel("Browser URL").waitFor();

    await go("/log");
    await dialog.waitFor();
    await shot("page-sign-in");
    await answer("a wrong password");
    await dialog.getByText("did not accept that name and password").waitFor();
    await shot("page-sign-in-again");
    await answer(PASSWORD);
    await until(async () => (await shown()).includes(WORDS), "the page behind the sign-in");
    await dialog.waitFor({ state: "detached" });
    await shot("page-signed-in");

    // Signing out of all sites forgets the password; Cancel shows the site's own refusal.
    assert.equal((await forget(seeded.workspace.id)).success, true);
    await go("/log?cancel");
    await dialog.waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await until(async () => (await shown()).includes("401"), "the site's refusal");
    await delay(500);
    assert.equal(await dialog.count(), 0, "A cancelled sign-in is not asked again");

    const from = model.requests.length;
    model.reply = ({ messages }) => {
      const results = JSON.stringify(
        messages.slice(messages.findLastIndex(({ role }) => role === "user")),
      );
      if (results.includes(WORDS)) return `The log says: ${WORDS}`;
      const step = messages.filter(({ role }) => role === "tool").length;
      const [name, args] =
        step === 0
          ? ["browser_navigate", { url: `${origin}/log?agent` }]
          : ["browser_get_content", {}];
      if (step > 3) return "I could not read the log.";
      return {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: `call-${model.requests.length}`,
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      };
    };
    // A fresh answer from the person, so that the agent may ask for this site.
    await go("/log?again");
    await answer(PASSWORD);
    await until(async () => (await shown()).includes(WORDS), "the page after a new sign-in");
    await forget(seeded.workspace.id);
    // sendMessage settles only when the turn is over, and this turn waits for the answer below.
    const turn = page.evaluate(({ id, text }) => window.electronAPI.sendMessage(id, text), {
      id: task.id,
      text: `Open ${origin}/log?agent in the browser and tell me what it says.`,
    });
    await dialog.waitFor();
    await shot("page-sign-in-agent");
    await answer(PASSWORD);
    await page.getByText(`The log says: ${WORDS}`).first().waitFor();
    await turn;
    await shot("page-sign-in-agent-done");

    const events = await page.evaluate((id) => window.electronAPI.getTaskEvents(id), task.id);
    assert(model.requests.length > from, "The agent worked");
    const secrets = [PASSWORD, expected.slice("Basic ".length)];
    for (const [where, kept] of [
      ["the model's requests", model.requests],
      ["the session's events", events],
    ])
      for (const secret of secrets)
        assert(!JSON.stringify(kept).includes(secret), `The password is not in ${where}`);
    console.log("The person signed in to a password-protected page; the agent never saw how.");
  } finally {
    site.close();
  }
}
