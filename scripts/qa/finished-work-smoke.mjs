// Called from desktop-journey-smoke.mjs with a disposable profile and empty workspace.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const samples = new URL("../../src/renderer/components/finished-work/samples/", import.meta.url);

async function verifyDownload(app, page, base, file, text) {
  const saved = path.join(base, file);
  await app.evaluate(({ session }, location) => {
    session.defaultSession.once("will-download", (_, item) => item.setSavePath(location));
  }, saved);
  await page.getByRole("link", { name: "Download " + file, exact: true }).click();
  const original = text ? null : await readFile(new URL(file, samples));
  for (let attempt = 0; attempt < 50; attempt++) {
    const actual = await readFile(saved).catch(() => null);
    if (original ? actual?.equals(original) : actual?.toString("utf8").includes(text)) return;
    await delay(100);
  }
  assert.fail("Saved copy did not match " + file);
}

export async function verifyFinishedWork({ app, page, base, capture, resize, press, revisedHome }) {
  await resize(1200, 800);
  const open = page.getByRole("button", {
    name: revisedHome ? "Browse examples" : "See how people use CoWork OS",
    exact: true,
  });
  const gallery = page.getByRole("dialog", { name: "Examples" });
  const button = (name) => gallery.getByRole("button", { name, exact: true });
  const tab = (name) => gallery.getByRole("tab", { name, exact: true });
  const format = (name) => gallery.getByRole("radio", { name, exact: true });
  const preview = (name) => gallery.getByRole("region", { name: name + " example" });
  const focused = (locator) => locator.evaluate((el) => el.contains(document.activeElement));
  const promptRoundTrip = async () => {
    await press(button("View prompt"));
    await gallery.getByRole("region", { name: "Prompt", exact: true }).waitFor();
    await press(button("Back to example"));
  };
  const select = async (name) => {
    await gallery.locator("label").filter({ hasText: name }).click();
    assert(await format(name).isChecked());
    await preview(name).waitFor();
    if (name === "Website") await gallery.frameLocator("iframe").locator(".saturday").waitFor();
    if (name === "Document")
      await preview(name)
        .locator("img")
        .evaluate((image) => image.decode());
    assert(await preview(name).evaluate((el) => el.scrollWidth <= el.clientWidth + 1), name);
    await capture(page, name);
  };

  await press(open);
  await format("Presentation").waitFor();
  assert(await focused(tab("Finished work")));
  await page.keyboard.press("ArrowRight");
  await gallery.locator(".use-cases-card").first().waitFor();
  assert(await focused(tab("Tasks")));
  await page.keyboard.press("Home");
  await page.keyboard.press("Tab");
  assert(await focused(gallery), "Focus left the examples dialog");
  await page.keyboard.press("Escape");
  await gallery.waitFor({ state: "hidden" });
  assert(await focused(open), "Escape did not restore the opener");

  await open.click();
  await preview("Presentation")
    .locator("img")
    .evaluate((image) => image.decode());
  await capture(page, "Presentation");
  await verifyDownload(app, page, base, "april-order.pptx");
  for (const [slide, alt] of [
    [2, "€228"],
    [3, "expire"],
  ]) {
    await press(button("Next slide"));
    const image = preview("Presentation").locator("img");
    await image.evaluate((img) => img.decode());
    assert((await image.getAttribute("alt")).includes(alt));
    await capture(page, "Presentation-" + slide);
  }
  await press(button("Previous slide"));
  await promptRoundTrip();
  assert((await preview("Presentation").innerText()).includes("2 / 3"));
  const normalWidth = (await preview("Presentation").locator("img").boundingBox()).width;
  await press(button("Expand example"));
  assert((await preview("Presentation").locator("img").boundingBox()).width > normalWidth);
  await capture(page, "Presentation-expanded");
  await page.keyboard.press("Escape");
  assert(await focused(button("Expand example")));
  assert.match(await preview("Presentation").innerText(), /2 \/ 3/);

  await select("Spreadsheet");
  await verifyDownload(app, page, base, "studio-sales.xlsx");
  const sales = preview("Spreadsheet");
  assert.match(await sales.innerText(), /11.0%/);
  await sales.getByRole("checkbox", { name: "Include linen" }).uncheck();
  await promptRoundTrip();
  assert.match(await sales.innerText(), /fell 3.5%/);
  assert.match(await sales.locator("tfoot").innerText(), /-570/);
  await capture(page, "Sales-without-linen");

  await select("Website");
  const site = gallery.frameLocator("iframe");
  await site.locator(".saturday").waitFor();
  await site.getByText("Sat 17 April", { exact: true }).click();
  await page.keyboard.press("ArrowLeft");
  await site.locator(".friday").waitFor();
  await promptRoundTrip();
  await site.locator(".friday").waitFor();
  assert.match(await site.locator(".friday").innerText(), /street/);
  await site.locator("#friday").focus();
  await page.keyboard.press("ArrowRight");
  await site.locator(".saturday").waitFor();
  assert.match(await site.locator(".saturday").innerText(), /blue courtyard gate/);
  assert(
    await site
      .locator(".saturday .access")
      .evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
    "The Saturday entrance instructions should be visible",
  );
  await verifyDownload(app, page, base, "ondas.html");
  await site.locator("#saturday").focus();
  await page.keyboard.press("Escape");
  await gallery.waitFor({ state: "hidden" });
  assert(await focused(open));
  await open.click();

  await select("Research");
  const research = preview("Research");
  for (const summary of await research.locator("summary").all()) await press(summary);
  assert.equal(await research.locator("tbody tr").count(), 4);
  assert.match(await research.innerText(), /56 did not reply/);
  await verifyDownload(app, page, base, "workshop.md", "Booking ledger");

  await select("Document");
  await press(button("Text view"));
  assert.match(await preview("Document").innerText(), /Leonor on channel 2/);
  await verifyDownload(app, page, base, "door-team.docx");

  await select("Email");
  await verifyDownload(app, page, base, "delivery-quote.txt", "Hi Filipa,");
  assert.equal(await preview("Email").getByRole("button").count(), 0);

  await select("Software");
  const bill = preview("Software");
  const total = bill.getByLabel("Bill in euros");
  assert.deepEqual(await bill.locator("dd").allTextContents(), [
    "€42.69",
    "€42.68",
    "€42.68",
    "€128.05",
  ]);
  await total.fill("1.234");
  assert.equal(await total.getAttribute("aria-invalid"), "true");
  assert.equal(await bill.locator("dd").count(), 0);
  await total.fill("0,02");
  await promptRoundTrip();
  assert.deepEqual(await bill.locator("dd").allTextContents(), [
    "€0.01",
    "€0.01",
    "€0.00",
    "€0.02",
  ]);
  await verifyDownload(app, page, base, "split-bill.ts");

  await select("Automation");
  const log = preview("Automation");
  await press(button("Replay Friday"));
  assert.equal(await log.locator("tbody tr").count(), 1);
  await press(button("Check Saturday"));
  await promptRoundTrip();
  assert.match(await log.innerText(), /Waiting/);
  await capture(page, "Automation-waiting");
  await press(button("Add the second count"));
  await press(button("Replay Saturday"));
  assert.equal(await log.getByText("Filed", { exact: true }).count(), 2);
  assert.match(await log.innerText(), /No change/);
  await press(button("Try a conflicting count"));
  assert.match(await log.innerText(), /Keep the original/);
  assert.equal(await log.locator("tbody tr").last().locator("td").nth(1).innerText(), "31");
  assert(await focused(button("Reset")));
  await press(button("Reset"));
  assert(await focused(button("Replay Friday")));
  assert.equal(await log.locator("tbody tr").count(), 1);
  await verifyDownload(app, page, base, "door-log.ts");

  // Use real zoom at the 1200 × 800 desktop minimum to exercise the compact layout.
  const zoom = (factor) =>
    app.evaluate(({ BrowserWindow }, scale) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().includes("/renderer/index.html"))
        .webContents.setZoomFactor(scale);
    }, factor);
  await zoom(1.3);
  const picker = gallery.getByRole("combobox", { name: "Format", exact: true });
  await picker.selectOption({ label: "Website" });
  await site.locator(".saturday").waitFor();
  assert(await site.locator("html").evaluate((el) => el.scrollWidth <= el.clientWidth));
  await capture(page, "Website-narrow");
  await picker.selectOption({ label: "Presentation" });
  await preview("Presentation")
    .locator("img")
    .evaluate((img) => img.decode());
  await capture(page, "Presentation-narrow");
  await zoom(1);
  await format("Presentation").waitFor();
  await press(button("View prompt"));
  const request = await gallery.locator(".fw-draft p").first().innerText();
  assert.doesNotMatch(request, /€|Maré|April/);
  await press(gallery.getByText("Original example brief", { exact: true }));
  assert.match(await gallery.locator(".fw-draft details").innerText(), /€240/);
  await capture(page, "Prompt");
  await press(button("Start a draft"));
  await gallery.waitFor({ state: "hidden" });
  const composer = page.locator(".welcome-input");
  await composer.filter({ hasText: request }).waitFor();
  assert.doesNotMatch(await composer.innerText(), /€240|Maré/);
  assert(await focused(composer));
  assert.equal(await page.locator("[data-task-id]").count(), 0);

  await page.evaluate(() => {
    window.__replaceDraft = [];
    window.confirm = (question) => {
      window.__replaceDraft.push(question);
      return false;
    };
  });
  // Home hides its ideas while there is a draft; the message box's menu still has the examples.
  const more = page.locator(".welcome-view").getByRole("button", { name: "More options" });
  if (revisedHome) {
    await press(more);
    await press(page.getByRole("menuitem", { name: "Browse examples" }));
    await gallery.waitFor();
    await page.keyboard.press("Escape");
    await gallery.waitFor({ state: "hidden" });
    assert(await focused(more), "Escape did not return to the menu button");
    await press(more);
    await press(page.getByRole("menuitem", { name: "Browse examples" }));
  } else await press(open);
  await press(format("Email"), "Space");
  await press(button("Start a draft"));
  await page.waitForFunction(() => window.__replaceDraft.length === 1);
  await composer.filter({ hasText: request }).waitFor();
  assert.equal(await page.locator("[data-task-id]").count(), 0);
  await capture(page, "Unsent");
}
