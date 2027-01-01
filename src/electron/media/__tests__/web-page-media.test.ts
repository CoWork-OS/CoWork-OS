import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWebPageUrl, handleWebPreviewRequest } from "../web-preview-protocol";
import { WebPageMedia } from "../web-page-media";

let root = "";
let workspace = "";
let site = "";

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "cowork-page-media-")));
  workspace = path.join(root, "workspace");
  site = path.join(workspace, "my site");
  await fs.mkdir(path.join(site, "images"), { recursive: true });
  await fs.writeFile(path.join(site, "index.html"), "<h1>Harbour</h1>");
  await fs.writeFile(path.join(site, "images", "a 1.png"), "picture");
  await fs.writeFile(path.join(workspace, "logo.svg"), "<svg/>");
  await fs.writeFile(path.join(site, "notes.txt"), "private");
  await fs.writeFile(path.join(root, "outside.png"), "outside");
});

afterEach(() => fs.rm(root, { recursive: true, force: true }));

const openMedia = (authorizeReadPath?: (filePath: string) => Promise<string>) =>
  WebPageMedia.open({
    pagePath: path.join(site, "index.html"),
    workspacePath: workspace,
    authorizeReadPath,
  });

/** What a page asks for when it uses `address`, resolved as a browser resolves it. */
const request = (page: string, address: string, headers: Record<string, string> = {}) =>
  handleWebPreviewRequest({
    url: new URL(address, page).href,
    headers: new Headers(headers),
  });

describe("a previewed page's own media", () => {
  it("serves the page on its own origin and lets its policy reach only that", async () => {
    const page = await createWebPageUrl("<h1>Harbour</h1>", await openMedia());
    expect(page).toMatch(/^cowork-preview:\/\/[0-9a-f-]{36}\/my%20site\/index\.html$/);
    const response = await request(page, "");
    expect(await response.text()).toBe("<h1>Harbour</h1>");
    const policy = response.headers.get("Content-Security-Policy") ?? "";
    const origin = page.split("/").slice(0, 3).join("/");
    expect(policy).toContain(`img-src ${origin} data: blob:;`);
    expect(policy).toContain(`media-src ${origin} data: blob:;`);
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain("script-src 'unsafe-inline' blob:;");
  });

  it("finds pictures beside, above and from the root of the page", async () => {
    const page = await createWebPageUrl("found", await openMedia());
    for (const address of ["images/a 1.png", "/images/a%201.png"]) {
      const picture = await request(page, address);
      expect(picture.headers.get("Content-Type")).toBe("image/png");
      expect(await picture.text()).toBe("picture");
    }
    const logo = await request(page, "../logo.svg?v=2");
    expect(await logo.text()).toBe("<svg/>");
    expect(logo.headers.get("Content-Security-Policy")).toContain("sandbox");
  });

  it("serves part of a file to a player that asks for it", async () => {
    const page = await createWebPageUrl("range", await openMedia());
    const part = await request(page, "images/a 1.png", { range: "bytes=0-2" });
    expect(part.status).toBe(206);
    expect(part.headers.get("Content-Range")).toBe("bytes 0-2/7");
    expect(await part.text()).toBe("pic");
  });

  it("serves no text, nothing outside the workspace and nothing through a link out of it", async () => {
    await fs.symlink(path.join(root, "outside.png"), path.join(site, "linked.png"));
    const page = await createWebPageUrl("refused", await openMedia());
    for (const address of [
      "notes.txt",
      "index.html.bak",
      "../../outside.png",
      "..%2F..%2Foutside.png",
      "linked.png",
      "images",
      "%E0%A4%A.png",
    ]) {
      expect((await request(page, address)).status, address).toBe(404);
    }
  });

  it("asks for permission on every read", async () => {
    let allowed = true;
    const page = await createWebPageUrl(
      "checked",
      await openMedia(async (filePath) => {
        if (!allowed) throw new Error("denied");
        return fs.realpath(filePath);
      }),
    );
    expect((await request(page, "images/a 1.png")).status).toBe(200);
    allowed = false;
    expect((await request(page, "images/a 1.png")).status).toBe(404);
  });

  it("says which files the page asked for and did not get", async () => {
    const media = await openMedia();
    const page = await createWebPageUrl("missing", media);
    await request(page, "images/a 1.png");
    await request(page, "images/none.png");
    expect(media.missing).toEqual(["/my%20site/images/none.png"]);
  });

  it("keeps its address until a file it showed, or was missing, changes", async () => {
    const open = async () => createWebPageUrl("kept", await openMedia());
    const page = await open();
    await request(page, "images/a 1.png");
    await request(page, "images/later.png");
    expect(await open()).toBe(page);

    await fs.writeFile(path.join(site, "images", "later.png"), "made later");
    const second = await open();
    expect(second).not.toBe(page);

    await request(second, "images/a 1.png");
    await fs.writeFile(path.join(site, "images", "a 1.png"), "another picture");
    expect(await open()).not.toBe(second);
  });

  it("does not serve an unknown page", async () => {
    const unknown = "cowork-preview://00000000-0000-4000-8000-000000000000/index.html";
    expect((await request(unknown, "")).status).toBe(404);
  });
});
