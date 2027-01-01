// node scripts/qa/drive-desktop.mjs scripts/qa/page-own-media.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-page-own-media
//
// A web page made in the workspace shows its own pictures, video and font in the preview, and
// still cannot read a file or reach the network.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FONT = path.resolve("resources/skills/kami/assets/fonts/Newsreader.woff2");
const PAGE = `<!doctype html><title>Harbour</title>
<link rel="stylesheet" href="css/site.css">
<header><h1>Harbour mornings</h1></header>
<main>
  <figure><img id="picture" src="images/sea view.svg" alt="Boats"><figcaption>Boats</figcaption></figure>
  <figure><video id="film" src="media/tide.webm" muted loop autoplay></video><figcaption>Tide</figcaption></figure>
  <figure><img id="made" alt="Gulls"><figcaption>Gulls</figcaption></figure>
</main>
<script>document.getElementById("made").src = "images/" + ["gulls", "svg"].join(".");</script>`;
const CSS = `@font-face { font-family: Title; src: url(../fonts/title.woff2) format("woff2"); }
body { margin: 0; font: 15px system-ui; color: #16324a; background: #f4f8fb; }
header { padding: 56px 24px; color: #fff; background: #16324a url(../images/band.svg) center / cover; }
h1 { margin: 0; font: 44px Title; }
main { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 16px; padding: 24px; }
figure { margin: 0; } img, video { width: 100%; height: 130px; object-fit: cover; border-radius: 10px; }`;

const drawing = (sky, shape) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200" width="300" height="200"><rect width="300" height="200" fill="${sky}"/>${shape}</svg>`;
const boats = drawing(
  "#bfe0f2",
  '<path d="M0 130h300v70H0z" fill="#2f7fa8"/><path d="M90 130h90l-16 26h-58z" fill="#b4472f"/><path d="M134 50v76h40z" fill="#fff"/>',
);
const gulls = drawing(
  "#fbe3c4",
  '<path d="M60 90q25-30 45 0q20-30 45 0M170 60q16-20 30 0q14-20 30 0" fill="none" stroke="#16324a" stroke-width="7"/>',
);

/** A real two-second film, recorded by the app's own browser engine. */
const recordFilm = () =>
  new Promise((resolve) => {
    const canvas = document.createElement("canvas");
    canvas.width = 300;
    canvas.height = 200;
    const paint = canvas.getContext("2d");
    const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: "video/webm" });
    const parts = [];
    recorder.ondataavailable = ({ data }) => parts.push(data);
    let frame = 0;
    const timer = setInterval(() => {
      paint.fillStyle = "#2a9d8f";
      paint.fillRect(0, 0, 300, 200);
      paint.fillStyle = "#e9f5f3";
      paint.fillRect(0, 110 + 20 * Math.sin(frame++ / 6), 300, 90);
    }, 40);
    recorder.onstop = async () => {
      clearInterval(timer);
      resolve([...new Uint8Array(await new Blob(parts).arrayBuffer())]);
    };
    recorder.start();
    setTimeout(() => recorder.stop(), 2000);
  });

export default async function run({ page, app, shot, seeded, model }) {
  const site = path.join(seeded.workspace.path, "harbour");
  const save = (name, content) => {
    const file = path.join(site, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  save("index.html", PAGE);
  save("css/site.css", CSS);
  save("images/sea view.svg", boats);
  save("images/gulls.svg", gulls);
  save("images/band.svg", drawing("#16324a", '<circle cx="240" cy="70" r="46" fill="#e8a33d"/>'));
  save("fonts/title.woff2", fs.readFileSync(FONT));
  save("media/tide.webm", Buffer.from(await page.evaluate(recordFilm)));
  save("notes.txt", "Not for the page\n");

  model.reply = () => `The page is ready: [Harbour page](${site}/index.html)`;
  await page.locator(`[data-task-id="${seeded.task.id}"]`).first().click();
  await page.locator(".assistant-message").first().waitFor();
  const box = page.getByRole("textbox", { name: "Message", exact: true });
  await box.click();
  await box.pressSequentially("Make the harbour page");
  await box.press("Enter");
  const link = page.getByRole("link", { name: "Harbour page" }).last();
  await link.waitFor({ timeout: 60_000 });
  await link.click();

  const element = await page.locator("iframe.web-artifact-frame").elementHandle();
  const frame = await element.contentFrame();
  await frame.getByText("Harbour mornings").waitFor();
  await page.waitForTimeout(2000);
  await shot("1-page");

  const seen = await frame.evaluate(async () => {
    const width = (id) => document.getElementById(id).naturalWidth;
    const film = document.getElementById("film");
    const refused = (attempt) =>
      Promise.resolve()
        .then(attempt)
        .then(
          () => false,
          () => true,
        );
    const paint = document.createElement("canvas").getContext("2d");
    paint.drawImage(document.getElementById("picture"), 0, 0);
    return {
      picture: width("picture"),
      made: width("made"),
      film: film.videoWidth,
      playing: film.currentTime > 0,
      font: [...document.fonts].map(({ status }) => status),
      notesRefused: await refused(() => fetch("notes.txt")),
      pictureUnreadable: await refused(() => paint.getImageData(0, 0, 1, 1)),
    };
  });
  assert.deepEqual(seen, {
    picture: 300,
    made: 300,
    film: 300,
    playing: true,
    font: ["loaded"],
    notesRefused: true,
    pictureUnreadable: true,
  });

  // A picture drawn again under the same name is the one shown after the page is opened again.
  save(
    "images/gulls.svg",
    gulls.replace("#fbe3c4", "#f2b5a7").replace('width="300"', 'width="280"'),
  );
  await page.locator(".web-artifact-viewer-close").click();
  await link.click();
  await page.waitForTimeout(2000);
  const again = await (
    await page.locator("iframe.web-artifact-frame").elementHandle()
  ).contentFrame();
  assert.equal(await again.evaluate(() => document.getElementById("made").naturalWidth), 280);

  // The agent's own check of a page shows the same, and names a picture that is not there.
  save("broken.html", '<h1>Broken</h1><img src="images/none.png">');
  save(
    "pixels.html",
    `<img src="images/gulls.svg"><p></p><script>onload = () => {
      const pen = document.createElement("canvas").getContext("2d");
      pen.drawImage(document.images[0], 0, 0);
      let result = "pixels read";
      try { pen.getImageData(0, 0, 1, 1); } catch (error) { result = error.name; }
      document.querySelector("p").textContent = result;
    };</script>`,
  );
  const notes = await app.evaluate(
    async (_electron, { file, workspace }) => {
      const load = process.getBuiltinModule("module").createRequire(file);
      const tools = new (load(file).WebPreviewTools)(workspace);
      const check = async (page) => (await tools.execute("preview_web_page", { path: page })).note;
      return [
        await check("harbour/index.html"),
        await check("harbour/broken.html"),
        await check("harbour/pixels.html"),
      ];
    },
    {
      file: path.resolve("dist/electron/electron/agent/tools/web-preview-tools.js"),
      workspace: seeded.workspace,
    },
  );
  assert.match(notes[0], /No console errors/);
  assert.doesNotMatch(notes[0], /not found/);
  assert.match(notes[2], /SecurityError/, "the page can't read its pictures in the agent's check");
  assert.match(notes[1], /not found: \/harbour\/images\/none\.png/);
  console.log("The page shows its own pictures, film and font, and can read none of them.");
}
