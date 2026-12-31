// Build the desktop renderer and main process first, then run with Node 24.
// Default: a scripted OpenAI-compatible endpoint. --live-local: use a local-only
// Ollama server (COWORK_QA_LOCAL_URL and COWORK_QA_LOCAL_MODEL).
// --folder-import runs folder acceptance. Add --live-local to extract a receipt with Ollama.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { _electron as electron } from "playwright";
import { PDFDocument } from "pdf-lib";
import { launchCoworkDesktop } from "./electron-launch.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const { returnsTrackerDefinition, lendingDeskDefinition, projectTrackerDefinition } = require(
  path.join(root, "dist/electron/shared/personal-app-examples.js"),
);
const live = process.argv.includes("--live-local");
const folderImport = process.argv.includes("--folder-import");
const recordReminders = process.argv.includes("--record-reminders");
const sourceRefresh = process.argv.includes("--source-refresh");
const richViews = process.argv.includes("--rich-views");
const calculatedViews = process.argv.includes("--charts-formulas-attachments");
const schemaMigration = process.argv.includes("--schema-migration");
const revisionDiff = process.argv.includes("--revision-diff");
const templateUpdate = process.argv.includes("--template-update");
const executablePath = process.env.COWORK_QA_DESKTOP_EXECUTABLE;
const visualTheme = process.argv.find((arg) => arg.startsWith("--theme="))?.slice(8) ?? "warm";
assert(["warm", "calm"].includes(visualTheme), "Use --theme=warm or --theme=calm.");
const model = live ? process.env.COWORK_QA_LOCAL_MODEL : "personal-apps-fixture";
const localURL = new URL(process.env.COWORK_QA_LOCAL_URL || "http://127.0.0.1:11434");
if (live) {
  assert(
    model && !/cloud/i.test(model),
    "Choose a locally installed model with COWORK_QA_LOCAL_MODEL.",
  );
  assert(
    localURL.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(localURL.hostname) &&
      !localURL.username &&
      !localURL.password,
    "Use a loopback model server.",
  );
}
const output = await mkdtemp(path.join(os.tmpdir(), "cowork-personal-apps-smoke-"));
const workspace = path.join(output, "Fixtures");
const recipient = path.join(output, "Recipient");
const downloads = path.join(output, "downloads");
await Promise.all([workspace, recipient, downloads].map((dir) => mkdir(dir)));
const profile = path.join(output, "profile");
const report = {
  mode: templateUpdate ? "template-update" : revisionDiff ? "revision-diff" : schemaMigration ? "schema-migration" : calculatedViews
    ? live
      ? "charts-formulas-live-local"
      : "charts-formulas-attachments"
    : richViews
      ? live
        ? "rich-views-live-local"
        : "rich-views"
      : sourceRefresh
        ? "source-refresh"
        : recordReminders
          ? "record-reminders"
          : folderImport
            ? live
              ? "folder-import-live-local"
              : "folder-import"
            : live
              ? "live-local-model"
              : "scripted-provider",
  model,
  visualTheme,
  packaged: !!executablePath,
  checks: [],
  snapshots: [],
};
console.log("Personal Apps smoke artifacts:", output);
const calls = [];
const sampleItem = "QA canvas bag";
const sampleMerchant = "QA cotton shop";
const sampleSource = `Item: ${sampleItem}\nStore: ${sampleMerchant}\nPurchased: 2026-11-25`;
const refreshedReceipt = {
  item: "QA corrected canvas bag",
  merchant: "QA corrected store",
  purchased: "2026-11-25",
  deadline: "2026-12-19",
};
const folderFiles = [
  {
    name: "01-table-lamp.txt",
    item: "Small table lamp",
    merchant: "Maple Home",
    purchased: "2026-11-03",
  },
  {
    name: "02-travel-kettle.pdf",
    item: "Blue travel kettle",
    merchant: "Juniper Goods",
    purchased: "2026-11-19",
  },
  {
    name: "03-canvas-roll.txt",
    item: "Primed canvas roll",
    merchant: "Rowan Art",
    purchased: "2026-11-17",
    deadline: "2026-12-10",
  },
  {
    name: "04-paper-pad.md",
    item: "Watercolor paper pad",
    merchant: "Cypress Paper",
    purchased: "2026-11-21",
  },
];
const brokenSource = "05-corrupt.pdf";
const excludedSource = "06-private-receipt.txt";
const excludedText =
  "Item: Cedar bookmark\nStore: Fir Books\nReceipt: SYNTHETIC_UNSELECTED_PRIVATE_NOTE";
const importFolder = path.join(workspace, "Receipt samples");
const folderRequests = [];
const folderModelInputs = [];
const receiptText = (file) =>
  `Item: ${file.item}\nStore: ${file.merchant}\nPurchased: ${file.purchased}` +
  (file.deadline ? "\nReturn by: " + file.deadline : "");
const updated = {
  ...returnsTrackerDefinition,
  fields: [
    ...returnsTrackerDefinition.fields,
    { id: "refund", label: "Refund amount", type: "currency", currency: "EUR" },
  ],
  actions: [
    ...returnsTrackerDefinition.actions,
    {
      id: "gmail_return",
      label: "Draft in Gmail",
      type: "gmail_draft",
      subjectTemplate: "Return {{item}}",
      template: "Please help me return {{item}}.",
    },
  ],
};
const migrationTracker = {
  formatVersion: 1,
  name: "Score tracker",
  description: "Track submitted scores and notes.",
  fields: [
    { id: "title", label: "Entry", type: "text", required: true },
    { id: "score", label: "Score", type: "text" },
    { id: "note", label: "Note", type: "text" },
  ],
  views: [{ id: "all", name: "All scores", fields: ["title", "score", "note"] }],
  actions: [],
};
const diffTracker = {
  ...migrationTracker,
  name: "Review tracker",
  fields: [
    { id: "title", label: "Entry", type: "text", required: true },
    { id: "email", label: "Primary email", type: "text" },
    { id: "backup", label: "Backup email", type: "text" },
    { id: "status", label: "Status", type: "enum", options: ["Open", "Closed"] },
  ],
  views: [
    { id: "all", name: "All reviews", fields: ["title", "status"] },
    { id: "old", name: "Old reviews", fields: ["title"] },
  ],
  actions: [{
    id: "reply", type: "gmail_draft", label: "Draft reply", toFieldId: "email",
    subjectTemplate: "Review {{title}}", template: "Status is {{status}}",
  }],
};
const changedDiffTracker = {
  ...diffTracker,
  views: [
    { ...diffTracker.views[0], sort: { fieldId: "title", direction: "desc" } },
    { id: "board", name: "Review board", fields: ["title", "status"], layout: { type: "board", fieldId: "status" } },
  ],
  actions: [{
    ...diffTracker.actions[0], toFieldId: "backup", template: "Please review {{title}}",
  }],
};
let server;
let desktop;
let page;
let nextFolder;
let log;
function step(label) {
  report.checks.push(label);
  console.log("PASS", label);
}
async function snapshot(name) {
  await page.screenshot({ path: path.join(output, name + ".png") });
  report.snapshots.push(name + ".png");
}
function button(name) {
  return page.getByRole("button", { name, exact: true });
}

async function writeReceiptPdf(target, text) {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage();
  text
    .split("\n")
    .forEach((line, index) => sheet.drawText(line, { x: 40, y: 700 - index * 30, size: 12 }));
  await writeFile(target, await pdf.save());
}

async function fixtureProvider() {
  const server = createServer(async (req, res) => {
    try {
      res.setHeader("Content-Type", "application/json");
      if (req.url?.endsWith("/models")) {
        res.end(JSON.stringify({ data: [{ id: model }] }));
        return;
      }
      assert.equal(req.method, "POST");
      assert(req.url?.endsWith("/chat/completions"));
      let raw = "";
      for await (const part of req) raw += part;
      if (folderImport) folderRequests.push(raw);
      const body = JSON.parse(raw);
      const data = JSON.parse(body.messages.find((message) => message.role === "user").content);
      assert(!body.tools?.length, "The authoring and extraction requests must be toolless.");
      let result;
      if (data.sourceText) {
        if (folderImport) folderModelInputs.push(data.sourceText);
        const file = folderImport
          ? folderFiles.find((candidate) => receiptText(candidate) === data.sourceText)
          : sourceRefresh
            ? refreshedReceipt
            : { item: sampleItem, merchant: sampleMerchant, purchased: "2026-11-25" };
        assert(
          file && receiptText(file) === data.sourceText,
          "Only the selected, readable receipts may reach extraction.",
        );
        result = {
          values: { item: file.item, merchant: file.merchant, purchased: file.purchased },
          evidence: {
            item: "Item: " + file.item,
            merchant: "Store: " + file.merchant,
            purchased: "Purchased: " + file.purchased,
          },
        };
        if (file.deadline) {
          result.values.deadline = file.deadline;
          result.evidence.deadline = "Return by: " + file.deadline;
        }
        calls.push("extract");
      } else {
        assert(
          !raw.includes(sampleMerchant) && !raw.includes(sampleItem),
          "An authoring call included row values.",
        );
        if (revisionDiff) {
          assert.deepEqual(data.currentDefinition, diffTracker);
          assert(!raw.includes("QA saved review"));
          result = changedDiffTracker;
          calls.push("revision-diff");
        } else if (schemaMigration) {
          assert.deepEqual(data.currentDefinition, migrationTracker);
          assert(!raw.includes("QA hidden memo") && !raw.includes("QA awaiting score"));
          const required = data.prompt.includes("required");
          result = {
            ...migrationTracker,
            fields: [migrationTracker.fields[0], { id: "score", label: "Score", type: "number", required }],
            views: [{ ...migrationTracker.views[0], fields: ["title", "score"] }],
          };
          calls.push(required ? "required" : "optional");
        } else if (data.currentDefinition) {
          assert.deepEqual(data.currentDefinition, returnsTrackerDefinition);
          result = updated;
          calls.push("revise");
        } else if (data.prompt.includes("project tracker")) {
          result = projectTrackerDefinition;
          calls.push("project_tracker");
        } else if (data.prompt.includes("lending")) {
          result = lendingDeskDefinition;
          calls.push("lend");
        } else {
          assert(data.prompt.includes("returns tracker"));
          result = returnsTrackerDefinition;
          calls.push("returns");
        }
      }
      res.end(
        JSON.stringify({
          id: "smoke",
          object: "chat.completion",
          model,
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: { role: "assistant", content: JSON.stringify(result) },
            },
          ],
          usage: { prompt_tokens: 40, completion_tokens: 70, total_tokens: 110 },
        }),
      );
    } catch (error) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: { message: String(error) } }));
    }
  });
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  return server;
}

const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !/^(?:COWORK_|OPENAI_|ANTHROPIC_|GEMINI_|NODE_OPTIONS|ELECTRON_RUN_AS_NODE)|TOKEN|API_KEY|SECRET|PASSWORD|CREDENTIAL/i.test(
        key,
      ),
  ),
);
Object.assign(env, {
  NODE_ENV: "production",
  COWORK_USER_DATA_DIR: profile,
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_IMPORT_ENV_SETTINGS: "0",
  COWORK_SKIP_ENV_FILE: "1",
  COWORK_BACKGROUND_AUTOSTART: "0",
  COWORK_PROFILE: "default",
});
async function launch() {
  desktop = executablePath
    ? await electron.launch({ executablePath, env, timeout: 180000 })
    : await launchCoworkDesktop(electron, { root, env, timeout: 180000 });
  log = createWriteStream(path.join(output, "desktop.log"), { flags: "a" });
  desktop.process().stdout?.pipe(log, { end: false });
  desktop.process().stderr?.pipe(log, { end: false });
  const end = Date.now() + 120000;
  while (Date.now() < end) {
    page = desktop.windows().find((candidate) => candidate.url().includes("/renderer/index.html"));
    if (page) break;
    await delay(200);
  }
  assert(page, "The desktop renderer did not open.");
  page.setDefaultTimeout(20000);
  await page.waitForFunction(() => !!window.electronAPI?.personalApps);
  await desktop.evaluate(({ app }, dir) => app.setPath("downloads", dir), downloads);
}
async function stop() {
  if (desktop) {
    const app = desktop;
    desktop = undefined;
    page = undefined;
    await app.close();
    log?.end();
  }
}
async function chooseFolder(dir) {
  await desktop.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  }, dir);
  const folderMenu = page
    .getByRole("navigation", { name: "Personal apps navigation" })
    .getByTitle("Choose workspace");
  await button("Choose workspace").or(folderMenu).first().click();
  nextFolder = dir;
  await page
    .getByRole("navigation", { name: "Personal apps navigation" })
    .getByRole("button", { name: path.basename(dir) })
    .waitFor();
}
async function library(dir) {
  const more = page
    .getByRole("navigation", { name: "Main", exact: true })
    .getByRole("button", { name: "More", exact: true });
  const apps = page.getByRole("menuitem", { name: "My apps", exact: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.bringToFront();
    if (!(await apps.isVisible())) await more.click();
    try {
      await apps.click({ timeout: 3500 });
      break;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
  await chooseFolder(dir);
  await button("Create app").waitFor();
}
async function generate(prompt, isRevision = false) {
  if (!isRevision) await button("Create app").click();
  else await button("Change app").click();
  await page
    .getByRole("textbox", {
      name: isRevision ? "What would you like to change?" : "What would you like to build?",
    })
    .fill(prompt);
  await button("Generate preview").click();
  const preview = page.getByRole("region", { name: "App definition preview" });
  await Promise.race([
    preview.waitFor({ timeout: live ? 315000 : 135000 }),
    page
      .locator(".pa-error")
      .waitFor({ timeout: live ? 315000 : 135000 })
      .then(async () => {
        throw new Error(await page.locator(".pa-error").innerText());
      }),
  ]);
  const name = await preview.getByRole("heading").innerText();
  if (folderImport) {
    const interactive = page.getByRole("region", { name: "Interactive preview" });
    await interactive.getByRole("button", { name: "Add record" }).click();
    assert.equal(
      await button("Import folder").count(),
      0,
      "Preview must not offer a native folder import.",
    );
    await interactive
      .getByRole("textbox", { name: "Item", exact: true })
      .fill("Unsaved preview item");
    await interactive.getByRole("button", { name: "Save record" }).click();
    await interactive.getByText("Unsaved preview item", { exact: true }).waitFor();
    assert.equal((await installedData()).length, 0);
    step(
      "The interactive preview exposed no folder import. Saving a preview-only record left the workspace installations empty.",
    );
  }
  if (isRevision && (await button("Review record changes").count())) {
    await button("Review record changes").click();
    await button("Apply migration").click();
  } else {
    await button(isRevision ? "Apply revision" : "Install app").click();
  }
  await button("Add record").waitFor();
  return name;
}
async function installedData() {
  return page.evaluate(async (folder) => {
    const ws = (await window.electronAPI.listWorkspaces()).find((w) => w.path === folder);
    if (!ws) throw new Error("No saved workspace for the selected folder.");
    const api = window.electronAPI.personalApps;
    return Promise.all(
      (await api.list({ workspaceId: ws.id })).map(async (app) => ({
        ...app,
        rows: await api.listRows({ workspaceId: ws.id, appId: app.id }),
      })),
    );
  }, nextFolder);
}

async function openImportFolder() {
  await desktop.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async (...args) => {
      const options = args.at(-1);
      if (
        options.title !== "Import records from a folder" ||
        !options.properties.includes("openDirectory")
      )
        throw new Error(
          "The folder-import test only grants the explicitly chosen fixture directory.",
        );
      return { canceled: false, filePaths: [folder] };
    };
  }, importFolder);
  await button("Import folder").click();
  await page.getByRole("heading", { name: "Import from " + path.basename(importFolder) }).waitFor();
}

async function checkLiveFolderImport() {
  const file = "artist-supplies.txt";
  const expectedItem = "Blue ceramic mug";
  const expectedMerchant = "Aster Stationery";
  const source = `Item: ${expectedItem}\nMerchant: ${expectedMerchant}`;
  await mkdir(importFolder);
  await writeFile(path.join(importFolder, file), source);
  await page.getByRole("button", { name: /^Returns tracker\b/ }).click();
  await page
    .getByRole("region", { name: "Interactive preview" })
    .getByRole("button", { name: "Add record" })
    .waitFor();
  assert.equal(await button("Import folder").count(), 0);
  await button("Install app").click();
  await openImportFolder();
  const picked = page.getByRole("checkbox", { name: file, exact: true });
  assert.equal(await picked.isChecked(), false);
  await picked.check();
  await button("Review selected files").click();
  await page.getByText("Ready", { exact: true }).waitFor();
  assert.equal(await page.getByRole("textbox", { name: "Source text" }).inputValue(), source);
  assert.deepEqual((await installedData())[0].rows, []);
  await button("Extract selected with model").click();
  await Promise.race([
    page.getByText("Extracted", { exact: true }).waitFor({ timeout: 615000 }),
    page
      .getByText("Extraction failed", { exact: true })
      .waitFor({ timeout: 615000 })
      .then(async () => {
        throw new Error(
          await page
            .getByRole("region", { name: "Folder import" })
            .getByRole("alert")
            .first()
            .innerText(),
        );
      }),
  ]);
  const candidate = page.getByRole("region", { name: "File review for " + file });
  assert.equal(
    await candidate.getByRole("textbox", { name: /^Item(?:\s|$)/ }).inputValue(),
    expectedItem,
  );
  assert.equal(
    await candidate.getByRole("textbox", { name: /^Merchant(?:\s|$)/ }).inputValue(),
    expectedMerchant,
  );
  assert.equal(await candidate.getByLabel("Return by", { exact: true }).inputValue(), "");
  const excerpts = (await candidate.locator(".pa-evidence").allTextContents()).map((label) => {
    const match = /^Source: “([\s\S]+)”$/u.exec(label);
    assert(match, "Each inferred value should display its original source excerpt.");
    return match[1];
  });
  assert(
    excerpts.some((excerpt) => excerpt.includes(expectedItem)) &&
      excerpts.some((excerpt) => excerpt.includes(expectedMerchant)),
  );
  assert(excerpts.every((excerpt) => excerpt.length && source.includes(excerpt)));
  assert.deepEqual((await installedData())[0].rows, []);
  await snapshot("01-local-model-extraction");
  await button("Save record").click();
  await page.getByText("Saved", { exact: true }).waitFor();
  const rows = (await installedData())[0].rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sourceName, file);
  assert.equal(rows[0].values.item, expectedItem);
  assert.equal(rows[0].values.merchant, expectedMerchant);
  assert.equal(rows[0].values.deadline, null);
  assert.equal(rows[0].values.purchased, null);
  report.folderImport = {
    fixture: file,
    reviewedValues: rows[0].values,
    sourceExcerpts: excerpts,
    saved: rows.length,
  };
  step(
    "The installed Returns tracker used the selected local model to extract a synthetic receipt with verbatim source evidence. Missing dates stayed blank. Saving the reviewed candidate created precisely one row.",
  );
}

async function checkFolderImport(appName) {
  const [textReceipt, pdfReceipt, datedReceipt, heldReceipt] = folderFiles;
  await mkdir(importFolder);
  await Promise.all([
    writeFile(path.join(importFolder, textReceipt.name), receiptText(textReceipt)),
    writeReceiptPdf(path.join(importFolder, pdfReceipt.name), receiptText(pdfReceipt)),
    writeFile(path.join(importFolder, datedReceipt.name), receiptText(datedReceipt)),
    writeFile(path.join(importFolder, heldReceipt.name), receiptText(heldReceipt)),
    writeFile(path.join(importFolder, brokenSource), "%PDF-1.6\nBroken synthetic receipt"),
    writeFile(path.join(importFolder, excludedSource), excludedText),
  ]);
  const selected = [...folderFiles.map((file) => file.name), brokenSource];
  const checkbox = (name) => page.getByRole("checkbox", { name, exact: true });
  const review = (name) => button("Review " + name).click();
  const rows = async () =>
    (await installedData()).find((app) => app.definition.name === appName).rows;
  async function selectFiles(names) {
    for (const name of names) {
      assert.equal(await checkbox(name).isChecked(), false);
      await checkbox(name).check();
    }
    assert.equal(await checkbox(excludedSource).isChecked(), names.includes(excludedSource));
    await button("Review selected files").click();
  }

  await openImportFolder();
  for (const name of [...selected, excludedSource])
    assert.equal(await checkbox(name).isChecked(), false);
  assert.equal(await button("Review selected files").isDisabled(), true);
  assert.deepEqual(folderModelInputs, []);
  await selectFiles([textReceipt.name, pdfReceipt.name, brokenSource]);
  await button("Extract selected with model").waitFor();
  await page.getByText("Read failed", { exact: true }).waitFor();
  await review(pdfReceipt.name);
  assert.equal(
    await page.getByRole("textbox", { name: "Source text" }).inputValue(),
    receiptText(pdfReceipt),
  );
  assert.deepEqual(folderModelInputs, []);
  assert.deepEqual(await rows(), []);
  await snapshot("01-folder-source-review");
  step(
    "The native picker listed five receipts and a corrupt PDF with no preselection. Local review showed selectable PDF text and isolated the unreadable file before any source reached the model.",
  );

  async function extractValid(files) {
    const previousInputs = folderModelInputs.length;
    await button("Extract selected with model").click();
    await page
      .getByText("Extracted", { exact: true })
      .nth(files.length - 1)
      .waitFor();
    assert.deepEqual(folderModelInputs.slice(previousInputs).sort(), files.map(receiptText).sort());
  }
  await extractValid([textReceipt, pdfReceipt]);
  assert.deepEqual(await rows(), []);
  await button("Close folder import").click();
  await button("Import folder").waitFor();
  assert.deepEqual(await rows(), []);
  step(
    "Extracting two candidates and closing the review wrote zero records. The corrupt PDF and the unselected text never reached extraction.",
  );

  await openImportFolder();
  // Open the extra source for local inspection this time, then exclude it from the model.
  await selectFiles([...selected, excludedSource]);
  await review(excludedSource);
  assert.equal(await page.getByRole("textbox", { name: "Source text" }).inputValue(), excludedText);
  await page
    .getByRole("checkbox", { name: "Include " + excludedSource + " in extraction" })
    .uncheck();
  await extractValid(folderFiles);
  await review(pdfReceipt.name);
  assert.equal(
    await page.getByRole("textbox", { name: /^Item(?:\s|$)/ }).inputValue(),
    pdfReceipt.item,
  );
  assert.equal(await page.getByLabel("Return by", { exact: true }).inputValue(), "");
  assert(
    (await page.locator(".pa-evidence").allTextContents()).some((line) =>
      line.includes("Store: " + pdfReceipt.merchant),
    ),
  );
  await button("Mark reviewed").click();
  await review(datedReceipt.name);
  assert.equal(
    await page.getByLabel("Return by", { exact: true }).inputValue(),
    datedReceipt.deadline,
  );
  assert(
    (await page.locator(".pa-evidence").allTextContents()).some((line) =>
      line.includes("Return by: " + datedReceipt.deadline),
    ),
  );
  await button("Mark reviewed").click();
  assert.deepEqual(await rows(), []);
  await button("Save reviewed records").click();
  await page.getByText("Saved", { exact: true }).nth(1).waitFor();
  const approved = await rows();
  assert.equal(approved.length, 2);
  assert.equal(approved.find((row) => row.sourceName === pdfReceipt.name).values.deadline, null);
  assert.equal(
    approved.find((row) => row.sourceName === datedReceipt.name).values.deadline,
    datedReceipt.deadline,
  );
  await review(textReceipt.name);
  const edited = "Desk lamp with corrected product name";
  await page.getByRole("textbox", { name: /^Item(?:\s|$)/ }).fill(edited);
  await snapshot("02-folder-candidate-review");
  await button("Save record").click();
  await page.getByText("Saved", { exact: true }).nth(2).waitFor();
  const beforeRestart = await rows();
  assert.equal(beforeRestart.length, 3);
  assert(!beforeRestart.some((row) => row.sourceName === heldReceipt.name));
  const corrected = beforeRestart.find((row) => row.sourceName === textReceipt.name);
  assert.equal(corrected.values.item, edited);
  assert.equal(corrected.values.merchant, textReceipt.merchant);
  assert.equal(corrected.values.deadline, null);
  await button("Close folder import").click();
  await button("Import folder").waitFor();
  step(
    "Four selected receipts reached extraction. Batch save wrote the two marked reviewed, preserving the explicit return deadline and the PDF's blank deadline. A separate save persisted the corrected third receipt. The fourth candidate stayed unsaved, and the fifth receipt stayed local.",
  );

  const renamed = "07-renamed-lamp.txt";
  await writeFile(
    path.join(importFolder, renamed),
    receiptText(textReceipt).replaceAll("\n", "\r\n") + "\r\n",
  );
  await stop();
  await launch();
  await library(workspace);
  await page.locator(".pa-card").getByRole("button", { name: appName, exact: true }).click();
  await openImportFolder();
  await selectFiles([renamed, pdfReceipt.name]);
  await page.getByText("Duplicate", { exact: true }).nth(1).waitFor();
  for (const name of [renamed, pdfReceipt.name]) {
    await review(name);
    await page.getByText("Already imported into this app.", { exact: true }).waitFor();
  }
  await snapshot("03-folder-duplicates-after-restart");
  assert.deepEqual(await rows(), beforeRestart);
  assert.deepEqual(calls, ["returns", ...Array(6).fill("extract")]);
  assert.equal(folderRequests.length, calls.length);
  for (const raw of folderRequests) {
    for (const marker of [
      "Cedar bookmark",
      "SYNTHETIC_UNSELECTED_PRIVATE_NOTE",
      excludedSource,
      brokenSource,
      importFolder,
    ]) {
      assert(
        !raw.includes(marker),
        "The provider received an unapproved filename, file contents or absolute path.",
      );
    }
  }
  report.folderImport = {
    extractedFiles: folderModelInputs.map(
      (text) => folderFiles.find((file) => receiptText(file) === text).name,
    ),
    saved: beforeRestart.map(({ id, sourceName }) => ({ id, sourceName })),
    duplicatesAfterRestart: [renamed, pdfReceipt.name],
  };
  step(
    "After restarting Electron, the original PDF and a renamed CRLF copy of the text receipt were detected as duplicates before the model. The same three stored row IDs and reviewed values survived.",
  );
}

async function checkGmailDraft(copy) {
  const item = "Acceptance desk lamp";
  const accountEmail = "reviewed@example.invalid";
  const defaultAccount = "default@example.invalid";
  const readonlyAccount = "reader@example.invalid";
  const recipientEmail = "returns@example.invalid";
  const subject = "Reviewed return paperwork";
  const body = "Please reserve a collection for the desk lamp.\nThank you.";
  const draftId = "fixture-draft-1";
  const accessToken = "synthetic-reviewed-mailbox-token";
  const endpoint =
    "https://gmail.googleapis.com/gmail/v1/users/" + encodeURIComponent(accountEmail) + "/drafts";

  // In this disposable Electron process, intercept the production main-process adapter at fetch.
  // Fail closed on every other non-loopback HTTP request, including Google auth and send endpoints.
  const interceptTransport = () =>
    desktop.evaluate(
      (_electron, fixture) => {
        const realFetch = globalThis.fetch;
        globalThis.personalAppSmokeGmail = [];
        globalThis.fetch = async (input, init = {}) => {
          const url = new URL(input instanceof Request ? input.url : String(input));
          if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
            return realFetch(input, init);
          if (url.hostname.endsWith(".googleapis.com") || url.hostname.endsWith(".google.com")) {
            const authorized =
              new Headers(init.headers).get("authorization") === "Bearer " + fixture.accessToken;
            globalThis.personalAppSmokeGmail.push({
              method: init.method,
              url: url.href,
              authorized,
              redirect: init.redirect,
              payload: init.body,
            });
            if (url.href === fixture.endpoint && init.method === "POST" && authorized) {
              if (globalThis.personalAppSmokeGmail.length === 2)
                throw new TypeError("Fixture lost the provider response");
              return Response.json({ id: fixture.draftId, message: { id: "fixture-message-1" } });
            }
          }
          return Response.json(
            { error: { message: "Blocked by the desktop acceptance fixture" } },
            { status: 403 },
          );
        };
      },
      { accessToken, draftId, endpoint },
    );
  await interceptTransport();
  const captured = () => desktop.evaluate(() => globalThis.personalAppSmokeGmail);

  await button("Add record").click();
  await page.getByRole("textbox", { name: "Item", exact: true }).fill(item);
  await button("Save record").click();
  const [row] = (await installedData())[0].rows;
  const scope = {
    workspaceId: copy.workspaceId,
    appId: copy.id,
    rowId: row.id,
    actionId: "gmail_return",
  };
  await button("Draft in Gmail").click();
  await button("Open Google Workspace settings").waitFor();
  assert.equal(await button("Create Gmail draft").count(), 0);

  // Simulate OAuth grants via the normal settings IPC. Every address and token is synthetic.
  await page.evaluate(
    async ({ accountEmail, defaultAccount, readonlyAccount, accessToken }) => {
      const accounts = [
        [defaultAccount, "synthetic-default-token", "gmail.compose"],
        [accountEmail, accessToken, "gmail.compose"],
        [readonlyAccount, "synthetic-read-token", "gmail.readonly"],
      ].map(([email, token, scope]) => ({
        email,
        accessToken: token,
        tokenExpiresAt: Date.now() + 3600000,
        connectionMode: "gmail",
        scopes: ["https://www.googleapis.com/auth/" + scope],
      }));
      await window.electronAPI.saveGoogleWorkspaceSettings({
        enabled: true,
        connectionMode: "gmail",
        activeAccountEmail: defaultAccount,
        accounts,
      });
    },
    { accountEmail, defaultAccount, readonlyAccount, accessToken },
  );
  await button("Check again").click();
  const account = page.getByRole("combobox", { name: "Gmail account" });
  await account.waitFor();
  assert.deepEqual(
    (await account.locator("option").allTextContents()).sort(),
    ["Choose account…", defaultAccount, accountEmail].sort(),
  );
  assert.equal(await account.inputValue(), "");
  const ensureSubject = page.getByRole("textbox", { name: "Subject", exact: true });
  assert.equal(await ensureSubject.inputValue(), "Return " + item);
  await account.selectOption(accountEmail);
  await button("Review Gmail draft").click();
  const review = page.getByRole("region", { name: "Gmail draft review" });
  await review.waitFor();
  const original = await page.evaluate(
    (input) => window.electronAPI.personalApps.prepareGmailDraft(input),
    {
      ...scope,
      expectedRevision: copy.revision,
      rowRevision: row.revision,
      accountEmail,
      to: "",
      subject: "Return " + item,
      body: "Please help me return " + item + ".",
    },
  );
  await review.getByRole("button", { name: "Cancel" }).click();
  await button("Draft in Gmail").waitFor();
  assert.equal(
    await page.evaluate((ref) => window.electronAPI.personalApps.latestGmailReceipt(ref), {
      ...scope,
      reviewId: original.reviewId,
    }),
    null,
  );
  assert.deepEqual(await captured(), []);

  await button("Draft in Gmail").click();
  await account.selectOption(accountEmail);
  await page.getByRole("textbox", { name: "Recipient" }).fill(recipientEmail);
  await ensureSubject.fill(subject);
  await page.getByRole("region", { name: "Prepare Gmail draft" }).getByLabel("Message").fill(body);
  await button("Review Gmail draft").click();
  for (const value of [accountEmail, recipientEmail, subject, body])
    await review.getByText(value, { exact: true }).waitFor();
  assert.deepEqual(await captured(), []);
  await snapshot("04-gmail-review");
  await button("Create Gmail draft").click();
  await review.getByText("Draft created in Gmail.", { exact: true }).waitFor();
  await review.getByText(draftId, { exact: true }).waitFor();
  const requests = await captured();
  assert.equal(requests.length, 1);
  const [{ method, url, authorized, redirect, payload }] = requests;
  assert.deepEqual(
    { method, url, authorized, redirect },
    { method: "POST", url: endpoint, authorized: true, redirect: "error" },
  );
  const envelope = JSON.parse(payload);
  assert.deepEqual(Object.keys(envelope), ["message"]);
  assert.deepEqual(Object.keys(envelope.message), ["raw"]);
  const [headers, content] = Buffer.from(envelope.message.raw, "base64url")
    .toString("utf8")
    .split("\r\n\r\n");
  const lines = headers.split("\r\n");
  assert(lines.includes("To: " + recipientEmail));
  assert(lines.includes("Subject: " + subject));
  assert(lines.includes("Content-Transfer-Encoding: base64"));
  assert(!lines.some((line) => /^(?:cc|bcc):/i.test(line)));
  assert.equal(Buffer.from(content, "base64").toString("utf8"), body);

  const receipt = await page.evaluate(
    (p) => window.electronAPI.personalApps.latestGmailReceipt(p),
    scope,
  );
  assert.equal(receipt.draftId, draftId);
  assert.deepEqual(
    await page.evaluate(
      ({ workspaceId, appId, reviewId }) =>
        window.electronAPI.personalApps.createGmailDraft({ workspaceId, appId, reviewId }),
      { ...scope, reviewId: receipt.reviewId },
    ),
    { status: "created", draftId },
  );
  assert.equal((await captured()).length, 1);
  step(
    "An exported Gmail action required a local compose grant. Preview and cancellation made zero Google requests. Confirmation and replay produced one draft POST for the selected mailbox with the edited MIME content.",
  );

  const secondItem = "Uncertain response parcel";
  await button("Back to records").click();
  await button("Add record").click();
  await page.getByRole("textbox", { name: "Item", exact: true }).fill(secondItem);
  await button("Save record").click();
  await button("Draft in Gmail").click();
  await account.selectOption(accountEmail);
  await button("Review Gmail draft").click();
  await button("Create Gmail draft").click();
  await review.getByText(/Gmail may have created this draft/).waitFor();
  await button("Check draft status").click();
  assert.equal(await button("Create Gmail draft").count(), 0);
  assert.equal((await captured()).length, 2);

  await page.evaluate(() =>
    window.electronAPI.saveGoogleWorkspaceSettings({ enabled: false, accounts: [] }),
  );
  await stop();
  await launch();
  await interceptTransport();
  await library(recipient);
  await page
    .locator(".pa-card")
    .getByRole("button", { name: copy.definition.name, exact: true })
    .click();
  const openRow = (name) =>
    page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name, exact: true }) })
      .getByRole("button")
      .click();
  await openRow(item);
  await button("Draft in Gmail").click();
  const restored = page.getByRole("region", { name: "Gmail draft review" });
  await restored.getByText("Draft created in Gmail.", { exact: true }).waitFor();
  for (const value of [accountEmail, recipientEmail, subject, body, draftId])
    await restored.getByText(value, { exact: true }).waitFor();
  assert.equal(await button("Create Gmail draft").count(), 0);
  await snapshot("05-gmail-receipt-after-restart");
  step(
    "After disconnecting Google Workspace and restarting Electron, the original record reopened the edited receipt with its reviewed mailbox, recipient, subject, body and provider draft ID.",
  );
  await button("Back to records").click();
  await openRow(secondItem);
  await button("Draft in Gmail").click();
  await restored.getByText(/Gmail may have created this draft/).waitFor();
  await button("Check draft status").click();
  await restored.getByText("Record what I found in Gmail").click();
  await restored.getByRole("combobox").selectOption("not_found");
  await button("Record my check").click();
  await restored.getByText("You reported that the draft was missing in Gmail.").waitFor();
  assert.equal(await button("Create Gmail draft").count(), 0);
  assert.deepEqual(await captured(), []);
  step(
    "A lost transport response remained uncertain after restart. Status checks and the user's recorded mailbox check completed without a resend.",
  );
}
const prompt1 =
  "Make a returns tracker with fields for item, merchant, purchase date, return deadline and status. Show unknown deadlines and draft an editable return request.";
const prompt2 =
  "Build an equipment lending desk with equipment, borrower and due date fields and an overdue view. Include a local reminder draft.";
async function checkRecordReminders() {
  await page.evaluate(() => window.electronAPI.saveTraySettings({ showNotifications: false }));
  const title = "Equipment lending desk";
  const item = "Fixture projector";
  const primary = "Return the fixture projector";
  const cancelled = "Call about the fixture projector";
  const start = new Date(Date.now() + 10 * 60_000);
  const moved = new Date(start.getTime() + 5 * 60_000);
  const day = (date) =>
    [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  const time = (date) =>
    [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
  const section = () => page.getByRole("region", { name: "Record reminders" });
  const populate = async (date, message) => {
    await section().getByLabel("Date", { exact: true }).fill(day(date));
    await section().getByLabel("Time", { exact: true }).fill(time(date));
    await section().getByLabel("Reminder message").fill(message);
  };

  await library(workspace);
  await page.getByRole("button", { name: /^Equipment lending desk\b/ }).click();
  const preview = page.getByRole("region", { name: "Interactive preview" });
  await preview.getByRole("button", { name: "Add record" }).click();
  await preview.getByRole("textbox", { name: "Equipment" }).fill("Preview projector");
  await preview.getByRole("button", { name: "Save record" }).click();
  await preview.getByRole("button", { name: "Remind me about this loan" }).click();
  assert.equal(await button("Schedule reminder").count(), 0);
  assert.deepEqual(await installedData(), []);
  await button("Install app").click();
  await button("Add record").click();
  await page.getByRole("textbox", { name: "Equipment" }).fill(item);
  await page.getByLabel("Due date", { exact: true }).fill(day(start));
  await button("Save record").click();

  const [installed] = await installedData();
  const record = {
    workspaceId: installed.workspaceId,
    appId: installed.id,
    rowId: installed.rows[0].id,
  };
  const reminders = () =>
    page.evaluate((scope) => window.electronAPI.personalApps.listReminders(scope), record);
  await button("Remind me about this loan").click();
  assert.equal(await section().getByLabel("Date", { exact: true }).inputValue(), day(start));
  assert.match(await section().getByLabel("Reminder message").inputValue(), /Fixture projector/);
  await populate(start, primary);
  await button("Discard changes").click();
  assert.deepEqual(await reminders(), []);
  step(
    "The reminder template prefilled the record's date and text. Preview and discard created zero reminders.",
  );

  await button("Add reminder").click();
  await populate(start, primary);
  await button("Schedule reminder").click();
  await button("Edit reminder: " + primary).waitFor();
  await button("Add reminder").click();
  await populate(start, cancelled);
  await button("Schedule reminder").click();
  await button("Cancel reminder: " + cancelled).waitFor();
  assert.equal((await reminders()).filter((value) => value.status === "scheduled").length, 2);
  await button("Cancel reminder: " + cancelled).click();
  await section()
    .getByText(/Cancelled ·/)
    .waitFor();
  await button("Edit reminder: " + primary).click();
  await populate(moved, primary);
  await button("Save changes").click();
  await section().getByText("Reminder updated.", { exact: true }).waitFor();
  const before = await reminders();
  const pending = before.find((value) => value.status === "scheduled");
  assert(pending?.dueAt > start.getTime());
  await snapshot("01-reminder-schedule");
  step(
    "Two independent reminders were scheduled. Cancelling one and moving the other persisted the correct statuses and time.",
  );

  const template = await page.evaluate(async (scope) => {
    const { workspaceId, appId } = scope;
    return window.electronAPI.personalApps.exportDefinition({ workspaceId, appId });
  }, record);
  assert(!JSON.stringify(template).includes(primary));
  assert(!JSON.stringify(template).includes(cancelled));
  await button("Back to personal apps").click();
  await chooseFolder(recipient);
  const [other] = await page.evaluate(
    async (dir) => (await window.electronAPI.listWorkspaces()).filter((ws) => ws.path === dir),
    recipient,
  );
  const copy = await page.evaluate(
    async ({ workspaceId, definition }) => {
      const api = window.electronAPI.personalApps;
      const app = await api.importDefinition({ workspaceId, definition });
      const row = await api.saveRow({
        workspaceId,
        appId: app.id,
        values: { equipment: "Imported projector" },
      });
      return api.listReminders({ workspaceId, appId: app.id, rowId: row.id });
    },
    { workspaceId: other.id, definition: template },
  );
  assert.deepEqual(copy, []);

  await stop();
  await launch();
  await library(recipient);
  // Advance only the test's Electron main process after restart.
  const passDueTime = () =>
    desktop.evaluate((_electron, dueAt) => {
      const original = Date.now.bind(Date);
      const advance = dueAt + 1000 - original();
      Date.now = () => original() + advance;
    }, pending.dueAt);
  await passDueTime();
  const inbox = () =>
    page.evaluate(
      async (messages) =>
        (await window.electronAPI.listNotifications()).filter((note) =>
          messages.includes(note.message),
        ),
      [primary, cancelled],
    );
  let arrived = await inbox();
  for (let attempt = 0; !arrived.length && attempt < 30; attempt++) {
    await delay(500);
    arrived = await inbox();
  }
  const [first, ...duplicates] = arrived;
  assert(first, "The overdue reminder did not arrive in the notification inbox.");
  assert.deepEqual(duplicates, []);
  assert.equal(first.message, primary);
  assert.equal(first.personalAppRowId, record.rowId);
  await page
    .getByRole("button", { name: /^Notifications(?:,|$)/ })
    .first()
    .click();
  await page.getByText(primary, { exact: true }).click();
  await page.getByRole("heading", { name: "Record details" }).waitFor();
  await page.getByText(item, { exact: true }).waitFor();
  await section()
    .getByText(/Delivered ·/)
    .waitFor();
  await snapshot("02-reminder-opened-record");
  step(
    "After restart, one overdue notification appeared. Clicking it from another workspace opened the correct record. The template copy had no scheduled reminders.",
  );

  await stop();
  await launch();
  await passDueTime();
  await delay(5500);
  assert.deepEqual(
    (await inbox()).map((value) => value.id),
    [first.id],
  );
  step("A second restart produced no duplicate notification.");
}

async function checkSourceRefresh() {
  await library(workspace);
  const title = await generate(prompt1);
  const app = (await installedData())[0];
  const scope = { workspaceId: app.workspaceId, appId: app.id };
  const existing = await page.evaluate(
    async (data) => {
      const api = window.electronAPI.personalApps;
      const row = await api.saveRow({
        ...data.scope,
        sourceText: data.source,
        sourceName: "older.txt",
        values: { item: data.item, merchant: "Reviewed manually", status: "Return requested" },
      });
      await api.saveRow({
        ...data.scope,
        sourceText: "Other receipt",
        values: { item: "Other purchase" },
      });
      return row;
    },
    { scope, source: sampleSource, item: sampleItem },
  );

  const reopen = async (item) => {
    await page.getByRole("row").filter({ hasText: item }).getByRole("button").first().click();
    await button("Refresh from source").click();
  };
  const enter = async (text) => {
    await page.getByLabel("Updated source text").fill(text);
    await button("Check source").click();
  };
  const current = async () =>
    (await installedData())[0].rows.find((item) => item.id === existing.id);
  await page.reload();
  await library(workspace);
  await page.locator(".pa-card").getByRole("button", { name: title, exact: true }).click();
  await reopen(sampleItem);
  await enter(sampleSource.replaceAll("\n", "\r\n") + " ");
  await page.getByText("This matches the current source.", { exact: false }).waitFor();
  await enter("Other receipt");
  await page
    .getByText("This source belongs to another record in this app.", { exact: true })
    .waitFor();
  assert.deepEqual(await current(), existing);
  assert.deepEqual(calls, ["returns"]);
  step(
    "Unchanged and already-imported sources made no provider calls and left the record unchanged.",
  );

  const source = receiptText(refreshedReceipt);
  const file = path.join(workspace, "amended.pdf");
  await writeReceiptPdf(file, source);
  await page.getByLabel("Updated source file").setInputFiles(file);
  await button("Check source").click();
  await button("Extract with configured model").click();
  await page.getByText("Review field changes").waitFor();
  assert.deepEqual(await current(), existing);
  assert.equal(await button("Apply selected changes").isEnabled(), false);
  await page.getByLabel("Update Item", { exact: true }).check();
  await page.getByLabel("Update Return by", { exact: true }).check();
  await snapshot("01-review-field-changes");
  await button("Apply selected changes").click();
  await page.getByText("Record refreshed from source.", { exact: true }).waitFor();
  const saved = await current();
  assert.equal(saved.id, existing.id);
  assert.equal(saved.revision, existing.revision + 1);
  assert.equal(saved.values.item, refreshedReceipt.item);
  assert.equal(saved.values.deadline, refreshedReceipt.deadline);
  assert.equal(saved.values.merchant, "Reviewed manually");
  assert.equal(saved.values.status, "Return requested");
  assert.equal(saved.sourceName, "amended.pdf");
  assert.deepEqual(calls, ["returns", "extract"]);
  step(
    "An updated PDF produced reviewable field suggestions. Only checked fields were applied to the same record.",
  );

  await stop();
  await launch();
  await library(workspace);
  await page.locator(".pa-card").getByRole("button", { name: title, exact: true }).click();
  await reopen(refreshedReceipt.item);
  await enter(source);
  await page.getByText("This matches the current source.", { exact: false }).waitFor();
  await enter("An updated source for manual entry");
  await button("Enter changes manually").click();
  await page.getByLabel("Update Merchant", { exact: true }).check();
  await page.getByRole("textbox", { name: "Merchant", exact: true }).fill("Manual refresh");
  await button("Cancel refresh").click();
  await page.getByRole("heading", { name: "Record details" }).waitFor();
  assert.deepEqual(await current(), saved);
  const receipts = await page.evaluate(
    async ({ scope, inputs, revision }) =>
      Promise.all(
        inputs.map((sourceText) =>
          window.electronAPI.personalApps.findImportedSource({
            ...scope,
            expectedRevision: revision,
            sourceText,
          }),
        ),
      ),
    { scope, inputs: [sampleSource, source], revision: app.revision },
  );
  assert(receipts.every((row) => row.id === existing.id));
  assert.deepEqual(calls, ["returns", "extract"]);
  step(
    "The refreshed record and both source fingerprints survived restart. Cancelling manual edits made no writes or model calls.",
  );

  await button("Refresh from source").click();
  await enter("Amendment that withdraws the return deadline");
  await button("Enter changes manually").click();
  await page.getByLabel("Update Return by", { exact: true }).check();
  await page.getByLabel("Return by", { exact: true }).fill("");
  await button("Apply selected changes").click();
  await page.getByText("Record refreshed from source.", { exact: true }).waitFor();
  const manual = await current();
  assert.equal(manual.values.deadline, null);
  assert.equal(manual.values.merchant, "Reviewed manually");
  assert.deepEqual(calls, ["returns", "extract"]);
  step(
    "A manual refresh cleared a selected date and retained the other fields without a model call.",
  );
}

async function checkRichViews() {
  const title = "Project tracker";
  const project = "Gallery launch";
  const task = "Review the catalogue";
  const noDate = "Review press list";
  const calendarTask = "Confirm delivery";
  const date = new Date();
  const day = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
  const collectionNav = () => page.getByRole("navigation", { name: "Collections" });
  const switchCollection = (name) =>
    collectionNav().getByRole("button", { name, exact: true }).click();
  const openRow = (title) =>
    page.getByRole("row").filter({ hasText: title }).getByRole("button").click();
  const view = (name) =>
    page.getByRole("combobox", { name: /^View/ }).selectOption({ label: name });

  await library(workspace);
  if (live) {
    await generate(
      "Build a project tracker with exactly two collections, Projects and Tasks. Projects have a project name. " +
        "Tasks have a task name, a relationship to one project, an enum status (To do, In progress, Done), " +
        "and a due date. Include a task table, a board grouped by status, and a monthly calendar by due date.",
    );
    const [generated] = await installedData();
    const collections = [
      { id: "records", fields: generated.definition.fields, views: generated.definition.views },
      ...(generated.definition.collections ?? []),
    ];
    assert.equal(collections.length, 2, "Projects and Tasks are the only requested collections.");
    const taskCollection = collections.find(
      (candidate) =>
        candidate.views.some((item) => item.layout?.type === "board") &&
        candidate.views.some((item) => item.layout?.type === "calendar"),
    );
    assert(
      taskCollection?.fields.some(
        (field) =>
          field.type === "relation" &&
          field.targetCollectionId !== taskCollection.id &&
          collections.some((candidate) => candidate.id === field.targetCollectionId),
      ),
    );
    await writeFile(
      path.join(output, "generated-project-tracker.cowork-app.json"),
      JSON.stringify(generated.definition, null, 2),
    );
    await snapshot("01-generated-app");
    step(
      "The configured model generated and installed related collections with both board and calendar layouts.",
    );
    return;
  }

  await page.getByRole("button", { name: /^Project tracker\b/ }).click();
  const preview = page.getByRole("region", { name: "Interactive preview" });
  await preview.getByRole("button", { name: "Tasks", exact: true }).click();
  await preview.getByRole("combobox", { name: /^View/ }).selectOption({ label: "Task board" });
  await preview.getByLabel("Record board", { exact: true }).waitFor();
  assert.deepEqual(await installedData(), []);
  await button("Install app").click();
  await button("Add record").click();
  await page.getByRole("textbox", { name: "Project name", exact: true }).fill(project);
  await button("Save record").click();
  await page.getByText("Record saved.", { exact: true }).waitFor();
  await switchCollection("Tasks");
  await button("Add record").click();
  await page.getByRole("textbox", { name: "Task", exact: true }).fill(task);
  await page.getByRole("searchbox", { name: "Search Project records" }).fill("Gallery");
  const projectSelect = page.getByRole("combobox", { name: "Project", exact: true });
  await projectSelect.selectOption({ label: project });
  await page.getByLabel("Due date", { exact: true }).fill(day);
  await button("Save record").click();
  await button(project).click();
  const backlinks = () => page.getByRole("region", { name: "Linked records" });
  await backlinks().getByRole("button", { name: task, exact: true }).click();
  await page.getByRole("region", { name: "Record reminders" }).waitFor();
  await button("Back to records").click();
  await page.getByRole("searchbox", { name: "Search records", exact: true }).fill(project);
  await page.getByRole("cell", { name: task, exact: true }).waitFor();
  await page.getByRole("searchbox", { name: "Search records", exact: true }).fill("");
  step(
    "The preview stayed local. A saved task linked to a project, supported navigation in both directions, and was searchable by project name.",
  );

  await view("Task board");
  const top = page.getByRole("region", { name: "To do", exact: true });
  await top.getByRole("button", { name: task, exact: true }).waitFor();
  await page.getByRole("combobox", { name: "Move " + task }).selectOption("In progress");
  await page
    .getByRole("region", { name: "In progress", exact: true })
    .getByRole("button", { name: task, exact: true })
    .waitFor();
  await snapshot("01-task-board");

  await view("Due dates");
  const calendar = page.getByRole("region", { name: "Record calendar" });
  const dayCell = calendar
    .locator(".pa-calendar-day")
    .filter({ has: page.locator(`time[datetime="${day}"]`) });
  await dayCell.getByRole("button", { name: task, exact: true }).waitFor();
  await dayCell.getByRole("button", { name: /^Add record on / }).click();
  assert.equal(await page.getByLabel("Due date", { exact: true }).inputValue(), day);
  await page.getByRole("textbox", { name: "Task", exact: true }).fill(calendarTask);
  await button("Save record").click();
  await button("Back to records").click();
  await dayCell.getByRole("button", { name: calendarTask, exact: true }).waitFor();
  await button("Add record").click();
  await page.getByRole("textbox", { name: "Task", exact: true }).fill(noDate);
  await button("Save record").click();
  await button("Back to records").click();
  await calendar.getByRole("button", { name: "Undated", exact: true }).click();
  await calendar.getByRole("button", { name: noDate, exact: true }).waitFor();
  await calendar.getByRole("button", { name: "Next month" }).click();
  await calendar.getByRole("button", { name: /Review the catalogue/ }).waitFor({ state: "hidden" });
  await calendar.getByRole("button", { name: "Today", exact: true }).click();
  await dayCell.getByRole("button", { name: task, exact: true }).waitFor();
  await snapshot("02-task-calendar");
  step(
    "Board moves changed the saved status. The calendar handled month navigation, a new record prefilled with a day, and a separate undated list.",
  );

  await stop();
  await launch();
  await library(workspace);
  await page.locator(".pa-card").getByRole("button", { name: title, exact: true }).click();
  await switchCollection("Tasks");
  await openRow(task);
  await page.getByText("In progress", { exact: true }).waitFor();
  await button(project).click();
  await backlinks().getByRole("button", { name: task, exact: true }).waitFor();
  assert.deepEqual(calls, []);

  await button("Back to personal apps").click();
  await chooseFolder(recipient);
  const generated = await generate(
    "Build a project tracker with two related collections, a task board and a due-date calendar.",
  );
  assert.equal(generated, title);
  const [fresh] = await installedData();
  assert.deepEqual(fresh.definition, projectTrackerDefinition);
  assert.deepEqual(fresh.rows, []);
  await switchCollection("Tasks");
  await page.getByRole("heading", { name: "Add your first record" }).waitFor();
  assert.deepEqual(calls, ["project_tracker"]);
  step(
    "Links and status survived restart. Prompt authoring produced a fresh installation with the same layouts and empty collections.",
  );
}

async function checkCalculatedViews() {
  const title = "Work estimates";
  const firstItem = "Prepare layout";
  const secondItem = "Check measurements";
  const view = (name) =>
    page.getByRole("combobox", { name: /^View/ }).selectOption({ label: name });
  const chart = () => page.getByRole("region", { name: "Record chart" });
  const attachments = () => page.getByRole("region", { name: "Record attachments" });
  const fill = (name, value) => page.getByLabel(name, { exact: true }).fill(String(value));

  await library(workspace);
  if (live) {
    await generate(
      "Build a work estimates app. Each record has Work item (text), Status (choice Proposed or Approved), " +
        "Hours (number), Hourly rate (number), and a computed Labor estimate formula that multiplies Hours by Hourly rate. " +
        "Add a chart showing the sum of Labor estimate grouped by Status.",
    );
    const [app] = await installedData();
    const computed = app.definition.fields.find((field) => field.type === "formula");
    assert(computed && computed.formula.op === "multiply");
    assert(
      app.definition.views.some(
        (item) =>
          item.layout?.type === "chart" &&
          item.layout.aggregate === "sum" &&
          item.layout.valueFieldId === computed.id,
      ),
    );
    await writeFile(
      path.join(output, "generated-estimates.cowork-app.json"),
      JSON.stringify(app.definition, null, 2),
    );
    step(
      "The configured model generated and installed an app with an arithmetic formula and a chart summing that formula.",
    );
    return;
  }

  await page.getByRole("button", { name: /^Work estimates\b/ }).click();
  const preview = page.getByRole("region", { name: "Interactive preview" });
  await preview.getByRole("combobox", { name: /^View/ }).selectOption({ label: "Cost by status" });
  await preview
    .getByRole("region", { name: "Record chart" })
    .getByRole("cell", { name: "100", exact: true })
    .waitFor();
  assert.equal(await preview.getByLabel("Attach a file").count(), 0);
  assert.deepEqual(await installedData(), []);
  await button("Install app").click();

  await button("Add record").click();
  await fill("Work item", firstItem);
  await fill("Hours", 3);
  assert.equal(await page.getByLabel("Labor estimate", { exact: true }).textContent(), "—");
  await fill("Hourly rate", 40);
  await page.getByText("120", { exact: true }).waitFor();
  await button("Save record").click();
  const [app] = await installedData();
  const first = app.rows.find((row) => row.values.work === firstItem);
  assert.equal(first.values.estimate, 120);

  const filename = "supporting-estimate.bin";
  const material = Buffer.alloc(2 * 1024 * 1024);
  for (let i = 0; i < material.length; i++) material[i] = i % 251;
  const source = path.join(workspace, filename);
  await writeFile(source, material);
  await attachments().getByLabel("Attach a file").setInputFiles(source);
  await attachments().getByText("Attachment saved.", { exact: true }).waitFor();
  await attachments()
    .getByRole("button", { name: "Download " + filename, exact: true })
    .waitFor();
  step(
    "The formula recalculated in the form and persisted on save. A 2 MiB file was copied to the saved record through the desktop worker.",
  );

  await button("Back to records").click();
  await button("Add record").click();
  await fill("Work item", secondItem);
  await fill("Hours", 2);
  await fill("Hourly rate", 15);
  await button("Save record").click();
  await button("Back to records").click();
  await button("Add record").click();
  await fill("Work item", "Approve fixture quote");
  await page.getByRole("combobox", { name: "Status", exact: true }).selectOption("Approved");
  await fill("Hours", 2);
  await fill("Hourly rate", 40);
  await button("Save record").click();
  await button("Back to records").click();
  await view("Cost by status");
  await chart().getByRole("cell", { name: "150", exact: true }).waitFor();
  await chart().getByRole("cell", { name: "80", exact: true }).waitFor();
  await page.getByRole("searchbox", { name: "Search records", exact: true }).fill("measurements");
  await chart().getByRole("cell", { name: "30", exact: true }).waitFor();
  await page.getByRole("searchbox", { name: "Search records", exact: true }).fill("");
  await chart().getByRole("cell", { name: "150", exact: true }).waitFor();
  assert.equal(await page.getByRole("region", { name: "Record reminders" }).count(), 0);
  assert.equal(await attachments().count(), 0);
  await snapshot("01-cost-chart");
  await view("Work by status");
  await chart().getByRole("rowheader", { name: "Proposed", exact: true }).waitFor();
  assert.equal(await chart().getByRole("cell", { name: "2", exact: true }).count(), 1);
  step(
    "The chart grouped three records across two statuses, search recomputed the matching total, and the count chart showed two proposed records.",
  );

  await stop();
  await launch();
  await library(workspace);
  await page.locator(".pa-card").getByRole("button", { name: title, exact: true }).click();
  const open = () =>
    page.getByRole("row").filter({ hasText: firstItem }).getByRole("button").click();
  await open();
  assert.equal(await page.getByRole("region", { name: "Record reminders" }).count(), 1);
  const savedCopy = path.join(downloads, filename);
  await desktop.evaluate(({ session }, target) => {
    session.defaultSession.once("will-download", (_event, item) => item.setSavePath(target));
  }, savedCopy);
  await attachments()
    .getByRole("button", { name: "Download " + filename, exact: true })
    .click();
  let bytes;
  for (let i = 0; i < 60; i++) {
    bytes = await readFile(savedCopy).catch(() => null);
    if (bytes?.length === material.length) break;
    await delay(200);
  }
  assert(bytes?.equals(material), "The saved attachment must match the original bytes.");
  await snapshot("02-saved-attachment");
  await attachments()
    .getByRole("button", { name: "Remove " + filename, exact: true })
    .click();
  const confirm = page.getByRole("alertdialog", { name: "Remove this attachment?" });
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await attachments()
    .getByRole("button", { name: "Download " + filename, exact: true })
    .waitFor();
  await attachments()
    .getByRole("button", { name: "Remove " + filename, exact: true })
    .click();
  await confirm.getByRole("button", { name: "Remove attachment", exact: true }).click();
  await attachments()
    .getByRole("button", { name: "Download " + filename, exact: true })
    .waitFor({ state: "hidden" });
  assert((await readFile(source)).equals(material));
  const [after] = await installedData();
  assert.equal(after.rows.find((item) => item.id === first.id).values.estimate, 120);
  assert.deepEqual(calls, []);
  step(
    "After restart the download matched the original bytes. Cancelling removal kept the saved copy, confirming removed it, and the source file remained intact.",
  );
}

async function checkSchemaMigration() {
  await library(workspace);
  const scope = await page.evaluate(async ({ folder, definition }) => {
    const electron = window.electronAPI;
    const { id: workspaceId } = (await electron.listWorkspaces()).find((item) => item.path === folder);
    const { id: appId } = await electron.personalApps.save({ workspaceId, definition });
    const target = { workspaceId, appId };
    await electron.personalApps.saveRow({ ...target, values: { title: "Green entry", score: "00012", note: "QA hidden memo" } });
    await electron.personalApps.saveRow({ ...target, values: { title: "Blue entry", score: "QA awaiting score" } });
    return target;
  }, { folder: workspace, definition: migrationTracker });

  const openApp = () => page.locator(".pa-card").getByRole("button", { name: migrationTracker.name, exact: true }).click();
  await page.reload();
  await library(workspace);
  await openApp();
  const preview = () => page.getByRole("region", { name: "Schema migration preview" });
  const propose = async (prompt) => {
    await button("Change app").click();
    await page.getByRole("textbox", { name: "What would you like to change?" }).fill(prompt);
    await button("Generate preview").click();
    await button("Review record changes").click();
    await preview().waitFor();
  };

  await propose("Make Score a required number and remove Note.");
  await preview().getByText("1 record needs a valid required value.", { exact: false }).waitFor();
  assert.equal(await button("Apply migration").isEnabled(), false);
  assert.equal((await installedData())[0].revision, 1);
  await button("Cancel").click();
  step("A record without a valid required value blocked the migration. Cancelling preserved the installed app.");

  await propose("Make Score an optional number and remove Note.");
  await preview().getByRole("status").filter({ hasText: "2 records checked. 2 affected." }).waitFor();
  for (const value of ["00012", "12", "QA awaiting score", "QA hidden memo", "Field removed"]) {
    await preview().getByRole("cell", { name: value, exact: true }).first().waitFor();
  }
  assert.equal((await installedData())[0].rows.find(({ values }) => values.title === "Green entry").values.score, "00012");
  await snapshot("01-migration-preview");
  step("The generated proposal showed conversion, clearing and removal examples before writing. The model received no example record values.");

  await page.evaluate(async (scope) => {
    await window.electronAPI.personalApps.saveRow({ ...scope, values: { title: "Late entry", score: "20" } });
  }, scope);
  await button("Apply migration").click();
  await page.getByRole("alert").filter({ hasText: /Review the migration again/ }).waitFor();
  assert.equal((await installedData())[0].revision, 1);
  await button("Review record changes").click();
  await preview().getByRole("status").filter({ hasText: "3 records checked. 3 affected." }).waitFor();
  await button("Apply migration").click();
  await button("Add record").waitFor();
  const [applied] = await installedData();
  assert.equal(applied.revision, 2);
  assert.equal(applied.rows.find(({ values }) => values.title === "Green entry").values.score, 12);
  assert.equal(applied.rows.find(({ values }) => values.title === "Blue entry").values.score, null);
  assert(applied.rows.every(({ values }) => !Object.hasOwn(values, "note")));
  step("A concurrent addition invalidated the preview. A fresh confirmation applied all reviewed changes.");

  await stop();
  await launch();
  await library(workspace);
  await openApp();
  assert.equal((await installedData())[0].revision, 2);
  await button("Manage app").click();
  await button("History").click();
  await page.getByLabel("Version", { exact: true }).selectOption("1");
  const setGreenScore = (score) => page.evaluate(async ({ scope, score }) => {
    const api = window.electronAPI.personalApps;
    const row = (await api.listRows(scope)).find(({ values }) => values.title === "Green entry");
    await api.saveRow({ ...scope, rowId: row.id, expectedRevision: row.revision, values: { ...row.values, score } });
  }, { scope, score });
  await setGreenScore(13);
  await button("Review record changes").click();
  await preview().getByText("Edited since the migration (1)", { exact: true }).waitFor();
  assert.equal(await button("Restore this version").isEnabled(), false);
  await button("Review schema only").click();
  await button("Restore schema only").waitFor();
  await preview().getByText("Converted to the new type (2)", { exact: true }).waitFor();
  assert.equal((await installedData())[0].rows.find(({ values }) => values.title === "Green entry").values.score, 13);
  assert.equal((await installedData())[0].revision, 2);
  step("History blocked recovery over a later edit and offered a separate preview using today's value.");
  await setGreenScore(12);
  await button("Review with original values").click();
  await preview().getByText("Restored to the current app (1)", { exact: true }).waitFor();
  await preview().getByText("Original values recovered (3)", { exact: true }).waitFor();
  await snapshot("02-version-restore-preview");
  await button("Restore this version").click();
  await button("Add record").waitFor();
  const [restored] = await installedData();
  assert.equal(restored.revision, 3);
  assert.equal(restored.rows.find(({ values }) => values.title === "Green entry").values.note, "QA hidden memo");
  assert.equal(restored.rows.find(({ values }) => values.title === "Green entry").values.score, "00012");
  assert.equal(restored.rows.find(({ values }) => values.title === "Blue entry").values.score, "QA awaiting score");
  assert.deepEqual(calls, ["required", "optional"]);
  step("After restart, Version history recovered the removed field and the exact values overwritten by conversion and clearing.");
}

async function checkRevisionDiff() {
  await library(workspace);
  const scope = await page.evaluate(async ({ folder, definition }) => {
    const electron = window.electronAPI;
    const { id: workspaceId } = (await electron.listWorkspaces()).find((item) => item.path === folder);
    const { id: appId } = await electron.personalApps.save({ workspaceId, definition });
    const target = { workspaceId, appId };
    await electron.personalApps.saveRow({ ...target, values: { title: "QA saved review", status: "Open" } });
    return target;
  }, { folder: workspace, definition: diffTracker });
  await page.reload();
  await library(workspace);
  await page.locator(".pa-card").getByRole("button", { name: diffTracker.name, exact: true }).click();
  await button("Change app").click();
  await page.getByRole("textbox", { name: "What would you like to change?" })
    .fill("Create a review board, remove Old reviews, sort All reviews descending and update the Gmail draft to use Backup email.");
  await button("Generate preview").click();
  const diff = page.getByRole("region", { name: "View and action changes" });
  for (const label of ["Changed · Records · All reviews", "Removed · Records · Old reviews", "Added · Records · Review board", "Changed · Records · Draft reply"])
    await diff.getByText(label, { exact: true }).waitFor();
  const mapping = diff.getByRole("table", { name: "Draft reply changes" });
  for (const label of ["Primary email (email)", "Backup email (backup)", "Status is {{status}}", "Please review {{title}}"])
    await mapping.getByRole("cell", { name: label, exact: true }).waitFor();
  await diff.scrollIntoViewIfNeeded();
  await snapshot("revision-diff");
  const [unapplied] = await installedData();
  assert.equal(unapplied.revision, 1);
  assert.deepEqual(unapplied.definition, diffTracker);
  await button("Apply revision").click();
  await button("Add record").waitFor();
  const [applied] = await installedData();
  assert.equal(applied.revision, 2);
  assert.deepEqual(applied.definition, changedDiffTracker);
  step("The desktop showed added, removed and changed views and the exact Gmail mappings before installing the revision.");
  await button("Manage app").click();
  await button("History").click();
  await page.getByLabel("Version", { exact: true }).selectOption("1");
  await diff.getByText("Removed · Records · Review board", { exact: true }).waitFor();
  await mapping.getByRole("cell", { name: "Primary email (email)", exact: true }).waitFor();
  await button("Close").click();
  step("History showed the reverse change before a possible restore.");

  await server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  server = undefined;
  await page.getByRole("row").filter({ hasText: "QA saved review" }).getByRole("button").first().click();
  await button("Edit").click();
  await page.getByLabel("Entry", { exact: true }).fill("QA offline edit");
  await button("Save record").click();
  await page.getByText("QA offline edit", { exact: true }).first().waitFor();
  await stop();
  await launch();
  await library(workspace);
  await page.locator(".pa-card").getByRole("button", { name: diffTracker.name, exact: true }).click();
  await page.getByText("QA offline edit", { exact: true }).waitFor();
  const [saved] = await page.evaluate((scope) => window.electronAPI.personalApps.listRows(scope), scope);
  assert.equal(saved.values.title, "QA offline edit");
  assert.deepEqual(calls, ["revision-diff"]);
  step("With the model server stopped, a saved record could still be edited and reopened after restart.");
}

async function checkTemplateUpdate() {
  await library(workspace);
  const scope = await page.evaluate(async ({ folder, definition }) => {
    const electron = window.electronAPI;
    const { id: workspaceId } = (await electron.listWorkspaces()).find((item) => item.path === folder);
    const { id: appId } = await electron.personalApps.importDefinition({ workspaceId, definition });
    const target = { workspaceId, appId };
    const row = await electron.personalApps.saveRow({
      ...target, values: { title: "Existing template record", status: "Open", email: "saved@example.test" },
    });
    return { ...target, rowId: row.id };
  }, { folder: workspace, definition: diffTracker });

  const published = {
    ...changedDiffTracker,
    name: "Template author’s review tracker",
    description: "Track the priority of reviews.",
    fields: [...changedDiffTracker.fields, { id: "priority", label: "Priority", type: "text", default: "Normal" }],
    views: changedDiffTracker.views.map((view) => ({
      ...view, fields: [...view.fields, "priority"],
    })),
  };
  const file = path.join(workspace, "review-tracker-update.cowork-app.json");
  await writeFile(file, JSON.stringify(published));
  const openApp = () => page.locator(".pa-card").getByRole("button", { name: diffTracker.name, exact: true }).click();
  const selectUpdate = async () => {
    await button("Manage app").click();
    await button("Update from template").waitFor();
    await page.getByLabel("Choose template update file", { exact: true }).setInputFiles(file);
    await page.getByRole("heading", { name: "Update from template" }).waitFor();
  };
  await page.reload();
  await library(workspace);
  await openApp();
  await selectUpdate();
  const diff = page.getByRole("region", { name: "View and action changes" });
  await page.getByRole("region", { name: "Template app details changes" })
    .getByText(published.description, { exact: true }).waitFor();
  await diff.getByText("Added · Records · Review board", { exact: true }).waitFor();
  await diff.getByText("Changed · Records · Draft reply", { exact: true }).waitFor();
  assert.equal(await button("Apply template update").count(), 0);
  assert.equal((await installedData())[0].revision, 1);
  await button("Cancel").click();
  await page.getByText("Existing template record", { exact: true }).waitFor();
  assert.equal((await installedData())[0].revision, 1);
  step("Selecting a template showed the affected views and actions. Cancelling preserved the installed revision.");

  await selectUpdate();
  await button("Review record changes").click();
  const preview = page.getByRole("region", { name: "Schema migration preview" });
  await preview.getByRole("status").filter({ hasText: "1 record checked. 1 affected." }).waitFor();
  await preview.getByText("Filled with the default (1)", { exact: true }).waitFor();
  assert.equal(await button("Apply template update").isEnabled(), false);
  await page.getByRole("checkbox", { name: /I reviewed and approve the Gmail draft changes/ }).check();
  await preview.scrollIntoViewIfNeeded();
  await snapshot("template-update-review");
  await button("Apply template update").click();
  await page.getByText("Version 2", { exact: true }).waitFor();
  const [applied] = await installedData();
  assert.equal(applied.id, scope.appId);
  assert.equal(applied.revision, 2);
  assert.equal(applied.definition.name, diffTracker.name);
  assert.deepEqual(applied.definition.actions, published.actions);
  assert.deepEqual(applied.rows.map(({ id, values }) => ({ id, values })), [{
    id: scope.rowId,
    values: { title: "Existing template record", status: "Open", email: "saved@example.test", backup: null, priority: "Normal" },
  }]);
  step("The record preview showed the added default. Applying the reviewed Gmail mapping kept the original app and record identities.");

  await stop();
  await launch();
  await library(workspace);
  await openApp();
  await page.getByText("Existing template record", { exact: true }).waitFor();
  await page.getByText("Normal", { exact: true }).waitFor();
  await button("Manage app").click();
  await button("History").click();
  await page.getByLabel("Version", { exact: true }).selectOption("1");
  await page.getByRole("region", { name: "View and action changes" })
    .getByText("Removed · Records · Review board", { exact: true }).waitFor();
  assert.deepEqual(calls, []);
  step("The updated record and previous revision were available after restart. The update used no model calls or Gmail connection.");
}

async function runSmoke() {
  if (!live) server = await fixtureProvider();
  const baseUrl = live ? localURL.origin : `http://127.0.0.1:${server.address().port}/v1`;
  await launch();
  await page.evaluate(
    async ({ model, baseUrl, live, visualTheme }) => {
      const api = window.electronAPI;
      await api.saveAppearanceSettings({ onboardingCompleted: true, disclaimerAccepted: true, visualTheme });
      const result = await api.saveLLMSettings({
        providerType: live ? "ollama" : "openai-compatible",
        modelKey: model,
        ...(live ? { ollama: { baseUrl, model } } : { openaiCompatible: { baseUrl, model } }),
      });
      if (!result?.success) throw new Error("Could not configure the test provider.");
    },
    { model, baseUrl, live, visualTheme },
  );
  await page.reload();
  if (templateUpdate) {
    await checkTemplateUpdate();
    return;
  }
  if (revisionDiff) {
    await checkRevisionDiff();
    return;
  }
  if (schemaMigration) {
    await checkSchemaMigration();
    return;
  }
  if (calculatedViews) {
    await checkCalculatedViews();
    return;
  }
  if (richViews) {
    await checkRichViews();
    return;
  }
  if (sourceRefresh) {
    await checkSourceRefresh();
    return;
  }
  if (recordReminders) {
    await checkRecordReminders();
    return;
  }
  if (folderImport) {
    await library(workspace);
    if (live) await checkLiveFolderImport();
    else await checkFolderImport(await generate(prompt1));
    return;
  }
  if (live) {
    await library(workspace);
  } else {
    const initialTaskCount = await page.evaluate(
      async () => (await window.electronAPI.listTasks()).length,
    );
    const request = "Track the artwork I loan to local exhibitions.";
    await page.getByRole("textbox", { name: "Message", exact: true }).fill("/app " + request);
    await button("Send message").click();
    await chooseFolder(workspace);
    const editor = page.getByRole("textbox", { name: "What would you like to build?" });
    await editor.waitFor();
    assert.equal(await editor.inputValue(), request);
    await editor.fill(request + " Include return dates.");
    assert.equal(
      await page.evaluate(async () => (await window.electronAPI.listTasks()).length),
      initialTaskCount,
    );
    assert.deepEqual(calls, []);
    await button("Cancel").click();
    step(
      "The /app composer command preserved an editable request through workspace selection without starting a task or calling a model.",
    );
  }
  const firstName = await generate(prompt1);
  step("First request generated and installed an app from its reviewed preview.");
  if (!live) {
    await button("Add record").click();
    await page.locator("summary").filter({ hasText: "Fill from" }).click();
    const receipt = path.join(workspace, "fixture-receipt.pdf");
    await writeReceiptPdf(receipt, sampleSource);
    await page.getByLabel(/^Source file/).setInputFiles(receipt);
    await page.getByText("fixture-receipt.pdf", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Source text").inputValue(), sampleSource);

    await button("Extract with configured model").click();
    await page
      .getByText("Review the extracted values and source excerpts before saving.")
      .waitFor();
    assert.equal((await installedData())[0].rows.length, 0);
    await button("Save record").click();
    await button("Draft return request").click();
    assert((await page.getByLabel("Local draft").inputValue()).includes(sampleItem));
    await snapshot("01-draft");
    step(
      "Opened a real PDF receipt and extracted its fields with visible evidence and an unknown deadline, saved it on review, and produced a local draft.",
    );
    const row = (await installedData())[0].rows[0];
    assert.equal(row.values.deadline, null);
    assert.equal(row.values.merchant, sampleMerchant);
    assert.equal(row.sourceName, "fixture-receipt.pdf");
    await generate(
      "Add a EUR refund amount to each return and create a Gmail draft for the selected item.",
      true,
    );
    const revised = (await installedData())[0];
    assert.equal(revised.revision, 2);
    assert.equal(revised.rows[0].id, row.id);
    assert(revised.definition.fields.some((f) => f.id === "refund"));
    step("Activated a generated revision with the original record intact.");
    await button("Pin to sidebar").click();
    await button("Unpin").waitFor();
  }
  await button("Back to personal apps").click();
  const secondName = await generate(prompt2);
  assert.notEqual(firstName, secondName);
  const saved = await installedData();
  assert.equal(saved.length, 2);
  const second = saved.find((item) => item.definition.name === secondName);
  assert(
    second.definition.fields.some((field) =>
      /borrower|lent to|borrowed by/i.test(field.id + " " + field.label),
    ),
  );
  assert(second.definition.views.some((view) => view.filters?.some((f) => f.op === "beforeToday")));
  assert(second.definition.actions.length > 0);
  assert(
    saved
      .find((item) => item.definition.name === firstName)
      .definition.fields.some((field) =>
        /merchant|store|seller|retailer/i.test(field.id + " " + field.label),
      ),
  );
  await writeFile(
    path.join(output, "definitions.json"),
    JSON.stringify(
      saved.map((item) => item.definition),
      null,
      2,
    ),
  );
  await snapshot("02-second-app");
  step("Generated and installed a distinct lending app with an overdue view and local action.");
  if (live) {
    await button("Back to personal apps").click();
    const newName = await generate(
      "Build a gallery loan tracker with artwork title, curator contact email, and return date. " +
        "Include an action to create a Gmail draft addressed to the curator about returning the selected artwork. " +
        "Put the artwork title in the subject and the return date in the message.",
    );
    const gallery = (await installedData()).find((app) => app.definition.name === newName);
    const action = gallery?.definition.actions.find((item) => item.type === "gmail_draft");
    assert(action, "The model must implement the explicitly requested Gmail draft action.");
    assert(
      gallery.definition.fields.some(
        (field) => field.id === action.toFieldId && field.type === "text",
      ),
    );
    assert(/\{\{\w+\}\}/.test(action.subjectTemplate) && /\{\{\w+\}\}/.test(action.template));
    await writeFile(
      path.join(output, "gallery-loans.cowork-app.json"),
      JSON.stringify(gallery.definition, null, 2),
    );
    step(
      "Generated and installed a gallery loan app with a Gmail action bound to record fields, without connecting a mailbox.",
    );
  }
  if (!live) {
    await stop();
    await launch();
    await library(workspace);
    await page.locator(".pa-card").getByRole("button", { name: firstName, exact: true }).click();
    await page.getByRole("cell", { name: sampleItem, exact: true }).waitFor();
    await button("Unpin").waitFor();
    await snapshot("03-relaunch");
    step(
      "After a full desktop restart, the installed app, updated definition, pin and original row were available.",
    );
    const file = path.join(downloads, "qa-template.json");
    await desktop.evaluate(({ session }, target) => {
      session.defaultSession.once("will-download", (_event, item) => item.setSavePath(target));
    }, file);
    await button("Export template").click();
    await button("Download template").click();
    let exported;
    for (let i = 0; i < 60; i++) {
      try {
        exported = JSON.parse(await readFile(file, "utf8"));
        break;
      } catch {
        await delay(200);
      }
    }
    assert.deepEqual(exported, updated);
    await button("Back to personal apps").click();
    await chooseFolder(recipient);
    await page.getByLabel("Choose template file").setInputFiles(file);
    await button("Install app").click();
    await page.getByRole("heading", { name: "Add your first record" }).waitFor();
    const [copy] = await installedData();
    assert.equal(copy.rows.length, 0);
    assert.notEqual(copy.id, saved.find((a) => a.definition.name === firstName).id);
    assert.deepEqual(copy.definition, updated);
    step(
      "Exported the definition to disk and reinstalled it into a second workspace with a fresh ID and zero records.",
    );
    await checkGmailDraft(copy);
    assert.deepEqual(calls, ["returns", "extract", "revise", "lend"]);
  }
}
try {
  await runSmoke();
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failure = String(error);
  if (page) {
    await snapshot("failure").catch(() => {});
    await writeFile(
      path.join(output, "failure.txt"),
      await page
        .locator("body")
        .innerText({ timeout: 3000 })
        .catch(() => ""),
    );
  }
  process.exitCode = 1;
  console.error(error);
} finally {
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2));
  await stop();
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
