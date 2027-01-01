// node scripts/qa/drive-desktop.mjs scripts/qa/run-app.mjs --sessions=0 --theme=calm --shots=/tmp/cowork-run-app
// Every server here listens on 127.0.0.1, and the one package is installed from a folder.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import assert from "node:assert/strict";
import { makeCheckoutFixture } from "./checkout-fixture.mjs";

const page200 = (title, listen) => `require("node:http").createServer((_request, response) => {
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.end("<!doctype html><title>${title}</title><body style='font:28px system-ui;padding:32px'>${title}");
}).listen(${listen});`;
const previewScript = page200("Hello from Run", 'Number(process.env.PORT), "127.0.0.1"');

async function freePort() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export default async function ({ relaunch, seeded, profile, shot }) {
  const { app, page, sessions, ws } = await makeCheckoutFixture(
    { relaunch, seeded, profile },
    { previewScript },
  );
  const [main, a, b] = sessions;
  const button = page.locator(".run-app-button");
  const panel = page.locator(".run-app-panel");
  const select = (session) => page.locator(`[data-task-id="${session.id}"]`).first().click();
  const label = (text, timeout = 30_000) =>
    button.filter({ hasText: text }).waitFor({ timeout });
  const latest = async (session) =>
    (await page.evaluate((id) => window.electronAPI.listLocalPreviews(id), ws.id))
      .filter((preview) => preview.taskId === session.id)
      .at(-1);
  const stop = async () => {
    await button.click();
    await panel.getByRole("button", { name: "Stop", exact: true }).click();
    await page.getByRole("button", { name: "Run this project’s app" }).waitFor();
  };
  /** What the browser beside the session really shows. */
  const shows = async (text) => {
    let seen = "";
    for (let i = 0; i < 40; i++) {
      seen = await app.evaluate(async ({ webContents }) => {
        const pages = webContents.getAllWebContents().filter((c) => c.getURL().startsWith("http:"));
        const texts = pages.map(async (c) =>
          [c.getURL(), await c.executeJavaScript("document.body?.innerText ?? ''")].join(" "),
        );
        return (await Promise.all(texts)).join("\n");
      });
      if (seen.includes(text)) return;
      await page.waitForTimeout(250);
    }
    assert.fail(`The browser should show "${text}", not: ${seen}`);
  };
  const project = (session, manifest, files) => {
    fs.writeFileSync(path.join(session.wt, "package.json"), JSON.stringify(manifest));
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(session.wt, name)), { recursive: true });
      fs.writeFileSync(path.join(session.wt, name), text);
    }
  };

  await select(main);
  await page.waitForTimeout(1_000);
  assert.equal(await button.count(), 0, "a project without an app has no Run button");

  await select(a);
  await label(/^Run$/);
  await shot("1-run");
  await button.click();
  await label("Running");
  await page.getByRole("button", { name: "Visual checks", exact: true }).waitFor();
  let info = await latest(a);
  assert.equal(fs.realpathSync(info.workingDirectory), a.wt, "it runs in the session's checkout");
  assert.ok((await (await fetch(info.url)).text()).includes("Hello from Run"));
  await shows("Hello from Run");
  await page.waitForTimeout(1_000);
  await shot("2-running");
  await button.click();
  await panel.getByText(info.url.slice(7, -1)).waitFor();
  await shot("3-panel");
  await panel.getByRole("button", { name: "Restart" }).click();
  await label("Starting");
  await label("Running");
  assert.notEqual((await latest(a)).id, info.id);
  info = await latest(a);
  // Its page opens in this session first.
  await page.waitForTimeout(2_000);
  // Another session has its own state, and coming back finds the app still running.
  await select(b);
  await label(/^Run$/);
  await select(a);
  await label("Running");
  // Two sessions run their own at the same time, each in its own tab.
  const first = info.url;
  await select(b);
  await button.click();
  await label("Running");
  const second = (await latest(b)).url;
  await shows(`${second} Hello from Run`);
  await stop();
  await select(a);
  await label("Running");
  // The page stays alive unseen, and Open brings it back.
  const browser = page.locator(".browser-workbench");
  if (await browser.count()) await browser.getByRole("button", { name: /^Close browser/ }).click();
  await browser.waitFor({ state: "detached" });
  await button.click();
  await panel.getByRole("button", { name: "Open", exact: true }).click();
  await browser.waitFor();
  await shows(`${first} Hello from Run`);
  await stop();
  await assert.rejects(fetch(info.url), "nothing listens after Stop");
  console.log("Run, restart and stop work in the session's own checkout.");

  const fixed = await freePort();
  project(a, { scripts: { dev: "node server.cjs" } }, {
    "server.cjs": page200("Own port", `${fixed}, "127.0.0.1"`),
  });
  await button.click();
  await label("Running");
  assert.equal((await latest(a)).port, fixed);
  await shows("Own port");
  await stop();
  console.log("An app that fixes its own port is found there.");

  project(a, { scripts: { dev: "node server.cjs" } }, {
    "server.cjs": 'console.error("Error: DATABASE_URL is not set"); process.exit(1);',
  });
  await button.click();
  await label("Run failed");
  await panel.getByText("DATABASE_URL is not set").waitFor();
  await shot("4-failed");
  await panel.getByRole("button", { name: "Ask the agent to fix it" }).click();
  await page.getByText("I pressed Run and the app didn't start.").first().waitFor();
  console.log("A failed start goes to the agent with its output.");

  await select(b);
  project(
    b,
    { name: "shop", scripts: { dev: "node server.cjs" }, dependencies: { dep: "file:./dep" } },
    {
      "dep/package.json": JSON.stringify({ name: "dep", version: "1.0.0", main: "index.js" }),
      "dep/index.js": 'module.exports = "With its packages";',
      "server.cjs": `require("dep");${page200("Installed", 'Number(process.env.PORT), "127.0.0.1"')}`,
    },
  );
  // The button looks again when the session is opened.
  await select(a);
  await label("Run failed");
  await select(b);
  await label(/^Run$/);
  await page.waitForTimeout(1_000);
  await button.click();
  await panel.getByText("aren’t installed").waitFor();
  await shot("5-install");
  await panel.getByRole("button", { name: "Install and run" }).click();
  await label("Running", 60_000);
  // The page opens by itself, which closes the panel.
  await page.locator(".browser-workbench").waitFor();
  await panel.waitFor({ state: "detached" });
  assert.ok(fs.existsSync(path.join(b.wt, "node_modules", "dep")));
  await stop();
  console.log("Missing packages are installed after one click.");

  // Two apps: after a failure, and with the session opened again, both can still be started.
  const two = (folder, files) =>
    project(b, {}, {
      [`apps/${folder}/package.json`]: JSON.stringify({ scripts: { dev: "node server.cjs" } }),
      [`apps/${folder}/server.cjs`]: files,
    });
  two("admin", 'console.error("No admin today"); process.exit(1);');
  two("web", page200("The other app", 'Number(process.env.PORT), "127.0.0.1"'));
  await select(a);
  await label("Run failed");
  await select(b);
  await label(/^Run$/);
  await page.waitForTimeout(1_000);
  await button.click();
  const choice = (name) => panel.locator(".run-app-choice").filter({ hasText: name });
  await choice("apps/admin").getByRole("button", { name: "Run", exact: true }).click();
  await label("Run failed");
  await select(a);
  await page.waitForTimeout(500);
  await select(b);
  await label("Run failed");
  await page.waitForTimeout(1_000);
  await button.click();
  await panel.getByText("No admin today").waitFor();
  await panel.getByRole("button", { name: "Run again" }).waitFor();
  await shot("7-two-apps");
  await choice("apps/web").getByRole("button", { name: "Run", exact: true }).click();
  await label("Running");
  await shows("The other app");
  await stop();
  for (const name of ["admin", "web"])
    fs.unlinkSync(path.join(b.wt, "apps", name, "package.json"));
  console.log("With several apps, a failed one leaves the others to choose.");

  // The real Vite of this repository, which takes the address as options.
  const modules = path.join(b.wt, "node_modules");
  const ours = fs.realpathSync(path.join(process.cwd(), "node_modules"));
  fs.mkdirSync(path.join(modules, ".bin"), { recursive: true });
  fs.symlinkSync(path.join(ours, "vite"), path.join(modules, "vite"));
  fs.symlinkSync(path.join(ours, "vite/bin/vite.js"), path.join(modules, ".bin/vite"));
  const index = { "index.html": "<!doctype html><title>Vite</title><h1>Vite page</h1>" };
  project(b, { scripts: { dev: "vite" }, devDependencies: { vite: "*" } }, index);
  await select(a);
  await label("Run failed");
  await select(b);
  await page.getByTitle("Run this project’s app (npm run dev)").waitFor();
  await button.click();
  await label("Running");
  info = await latest(b);
  assert.ok(info.url.startsWith("http://127.0.0.1:"));
  assert.ok((await (await fetch(info.url)).text()).includes("Vite page"));
  await shows("Vite page");
  await stop();
  // Behind another program Vite gets no options and may listen on IPv6's loopback only.
  project(b, { scripts: { dev: "node start.cjs" } }, {
    "start.cjs": `require("node:child_process").spawn("vite", ["--port", "${await freePort()}"], { stdio: "inherit" });`,
  });
  await button.click();
  await label("Running");
  info = await latest(b);
  assert.ok((await (await fetch(info.url)).text()).includes("Vite page"), info.url);
  await shows("Vite page");
  await page.waitForTimeout(1_000);
  await shot("6-vite");
  await stop();
  console.log("Vite runs, also when another program starts it:", info.url);
}
