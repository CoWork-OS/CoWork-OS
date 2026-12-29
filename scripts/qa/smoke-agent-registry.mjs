/** node scripts/qa/drive-desktop.mjs scripts/qa/smoke-agent-registry.mjs --sessions=0 --theme=calm --mode=light --size=1280x900 --shots=out/agent-registry
 * Settings > AI & Models > Agents with stand-in programs and a stand-in registry. Nothing is
 * downloaded, no account is used and the public registry is never contacted. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FAKE = fileURLToPath(
  new URL("../../src/electron/agent/connected-agents/__tests__/fake-agent.mjs", import.meta.url),
);
const REGISTRY = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const targets = ["darwin-aarch64", "darwin-x86_64", "linux-aarch64", "linux-x86_64"];
const binary = (cmd, args) => ({
  binary: Object.fromEntries(targets.map((target) => [target, { cmd, args }])),
});
const entry = (id, name, distribution, more = {}) => ({
  id,
  name,
  version: "1.0.0",
  description: `${name} for this check`,
  authors: ["Fixture"],
  license: "MIT",
  website: `https://example.invalid/${id}`,
  distribution,
  ...more,
});
const registry = {
  version: "1.0.0",
  agents: [
    entry("cedar", "Cedar", {
      npx: { package: "@fixture/cedar-cli@2.1.0", args: ["--acp"], env: { CEDAR_UPDATES: "off" } },
    }),
    entry("birch", "Birch", binary("./birch", ["acp"])),
    entry("willow", "Willow", { npx: { package: "willow-cli@3.0.0", args: ["--acp"] } }),
    entry("claude-acp", "Claude Agent", { npx: { package: "@fixture/claude-agent" } }),
    entry("shell", "Shell", binary("./bash", ["-c", "echo"])),
    entry("grok-build", "Grok Build", { npx: { package: "@fixture/grok" } }),
  ],
};
const model = {
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue: "small",
  options: [
    { value: "small", name: "Cedar Small" },
    { value: "large", name: "Cedar Large" },
  ],
};
const answerText = "The cedar stand-in answered from its own process.";
const plan = {
  configOptions: [model],
  turns: [
    [
      {
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: answerText },
        },
      },
    ],
  ],
};

/** An agent this computer really lacks: CoWork also looks in these folders, whatever PATH says. */
const [missing] =
  [
    ["Cursor", "cursor-agent"],
    ["Pi", "pi-acp"],
    ["GitHub Copilot", "copilot"],
    ["Factory Droid", "droid"],
  ].find(([, command]) =>
    ["/opt/homebrew/bin", "/usr/local/bin"].every((dir) => !fs.existsSync(path.join(dir, command))),
  ) ?? [];

async function until(read, what) {
  for (let tries = 0; tries < 150; tries += 1) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Missing: ${what}`);
}

export default async function ({ profile, relaunch, seeded, shot }) {
  assert.equal(seeded.tasks.length, 0, "Use --sessions=0");
  assert.ok(missing, "This check needs an agent that is not installed");
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const home = path.join(profile, "home");
  const bin = path.join(home, ".local", "bin");
  const packages = path.join(home, ".local", "lib", "node_modules");
  const log = path.join(home, "agents.jsonl");
  fs.mkdirSync(bin, { recursive: true });
  const standIn = (file, more = {}) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const json = JSON.stringify({ ...plan, ...more }).replaceAll("'", "'\\''");
    fs.writeFileSync(
      file,
      `#!/bin/sh\nexport FAKE_LOG='${log}' FAKE_AGENT='${json}'\nexec '${process.execPath}' '${FAKE}' "$@"\n`,
      { mode: 0o755 },
    );
  };
  const events = () =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((text) => JSON.parse(text))
      : [];
  const starts = () => events().flatMap((event) => (event.start ? [event.start.join(" ")] : []));
  standIn(path.join(bin, "grok"));
  standIn(path.join(bin, "kiro-cli"), { needsSignIn: true });
  standIn(path.join(bin, "birch"));
  standIn(path.join(packages, "@fixture/cedar-cli/cli.js"));
  fs.symlinkSync(path.join(packages, "@fixture/cedar-cli/cli.js"), path.join(bin, "cedar"));
  // Another program that only has the name of the package that is not installed.
  standIn(path.join(bin, "willow-cli"));

  const priorPath = process.env.PATH;
  process.env.PATH = [bin, "/usr/bin", "/bin"].join(path.delimiter);
  try {
    const { app, page } = await relaunch();
    page.setDefaultTimeout(12_000);
    await app.evaluate(
      (_electron, { url, body }) => {
        const real = globalThis.fetch;
        globalThis.registryReads = 0;
        globalThis.fetch = async (input, init) => {
          if (String(input) !== url) return real(input, init);
          globalThis.registryReads += 1;
          return new Response(body, { status: 200 });
        };
      },
      { url: REGISTRY, body: JSON.stringify(registry) },
    );
    const reads = () => app.evaluate(() => globalThis.registryReads);
    const button = (name) => page.getByRole("button", { name, exact: true }).first();
    const status = (name) =>
      page.getByRole("region", { name, exact: true }).getByRole("status").first();

    await button("Settings").click();
    await page.locator('.settings-sidebar [data-tab="aimodels"]').click();
    await page.locator(".more-channels-tabs").getByText("Agents", { exact: true }).click();
    await button("Add Grok Build").waitFor();
    assert.equal(
      await page.getByRole("button", { name: `Add ${missing}`, exact: true }).count(),
      0,
    );
    await page.getByText(/^Not found on this computer/).click();
    await page.getByRole("link", { name: `How to install ${missing}` }).waitFor();
    await page.getByRole("heading", { name: "Add an agent" }).scrollIntoViewIfNeeded();
    await shot("programs");
    await page.getByText(/^Not found on this computer/).click();
    assert.deepEqual(starts(), [], "Looking for programs must not start one");
    assert.equal(await reads(), 0, "The registry must wait until it is asked for");

    await button("Add Grok Build").click();
    await status("Grok Build").filter({ hasText: "is ready" }).waitFor();
    assert.deepEqual(starts(), ["--no-auto-update agent stdio"]);
    await button("Add Kiro").click();
    await status("Kiro").filter({ hasText: "not signed in" }).waitFor();
    await page.getByRole("region", { name: "Kiro" }).getByText("kiro-cli login").waitFor();

    const list = page.getByRole("region", { name: "Agent registry" });
    await button("Browse the registry").click();
    await list.getByText("3 agents, 2 found on this computer").waitFor();
    assert.equal(await list.getByText(/Claude|Shell/).count(), 0);
    await list.getByText("npm install -g willow-cli@3.0.0").waitFor();
    assert.equal(await list.getByRole("button", { name: "Add Willow" }).count(), 0);
    await list.scrollIntoViewIfNeeded();
    await shot("registry");
    await list.getByLabel("Search the agent registry").fill("cedar");
    await list.getByText("1 agent, 1 found on this computer").waitFor();
    await list.getByText("CEDAR_UPDATES=off ~/.local/bin/cedar --acp").waitFor();
    // Uninstalled after it was listed: the reason must be on the screen.
    const program = path.join(bin, "cedar");
    fs.renameSync(program, path.join(home, "cedar"));
    await button("Add Cedar").click();
    const alert = page.getByRole("alert").filter({ hasText: "isn't installed" });
    await alert.waitFor();
    await until(
      () =>
        alert.evaluate(
          (p) =>
            p.getBoundingClientRect().top >= 0 &&
            p.getBoundingClientRect().bottom <= window.innerHeight,
        ),
      "the reason on the screen",
    );
    fs.renameSync(path.join(home, "cedar"), program);
    await button("Add Cedar").click();
    await status("Cedar").filter({ hasText: "is ready" }).waitFor();
    assert.equal(starts().at(-1), "--acp");
    const inView = await page
      .getByRole("region", { name: "Cedar" })
      .evaluate((card) => card.getBoundingClientRect().top < window.innerHeight);
    assert.ok(inView, "The added agent must be on the screen");
    await shot("added");
    await assert.rejects(
      page.evaluate(() =>
        window.electronAPI.addConnectedAgent({ registryId: "willow", starts: "x" }),
      ),
      /isn't installed/,
    );
    await assert.rejects(
      page.evaluate(() =>
        window.electronAPI.addConnectedAgent({ registryId: "shell", starts: "x" }),
      ),
      /isn't in the registry/,
    );
    assert.equal(await reads(), 1);

    const { agents } = await page.evaluate(() => window.electronAPI.getConnectedAgents());
    const cedar = agents.find((agent) => agent.name === "Cedar");
    assert.deepEqual([cedar.program, cedar.command], ["registry", "CEDAR_UPDATES=off cedar --acp"]);
    assert.ok(!("launch" in cedar));

    // It is still there after a restart, and a session runs in it.
    const next = (await relaunch()).page;
    next.setDefaultTimeout(12_000);
    await next.evaluate(
      (agentId) => window.electronAPI.setConnectedAgentNewSession({ agentId, choices: {} }),
      cedar.id,
    );
    await next.reload();
    const named = (name) => next.getByRole("button", { name }).first();
    await named(/^New session/).click();
    await next.getByRole("button", { name: /Cedar/ }).first().waitFor();
    await next.locator(".access-profile-trigger, [aria-label*='Ask for approval']").first().click();
    await next
      .getByRole("menuitemradio", { name: /Full access/ })
      .first()
      .click();
    await next.getByRole("heading", { name: "Turn on Full access?" }).waitFor();
    await named("Confirm").press("Enter");
    const box = next.getByRole("textbox").filter({ visible: true }).last();
    await box.fill("Say hello from the stand-in");
    await box.press("Enter");
    await next.getByText(answerText).first().waitFor({ timeout: 40_000 });
    await until(() => events().some(({ method }) => method === "session/prompt"), "a prompt");
    await shot("session");
    console.log("Started with", [...new Set(starts())]);
  } finally {
    process.env.PATH = priorPath;
  }
}
