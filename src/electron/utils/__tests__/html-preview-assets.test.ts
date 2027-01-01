import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inlineLocalHtmlPreviewAssets } from "../html-preview-assets";

let tempRoot = "";

beforeEach(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-html-preview-test-"));
});

afterEach(async () => {
  if (tempRoot) {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

describe("inlineLocalHtmlPreviewAssets", () => {
  it("inlines same-workspace stylesheet and script references", async () => {
    const workspace = path.join(tempRoot, "workspace");
    const pageDir = path.join(workspace, ".cowork");
    await fs.mkdir(pageDir, { recursive: true });
    await fs.writeFile(path.join(pageDir, "styles.css"), "body { color: rebeccapurple; }");
    await fs.writeFile(path.join(pageDir, "script.js"), "document.body.dataset.ready = 'true';");
    const htmlPath = path.join(pageDir, "index.html");
    const html = [
      "<!doctype html>",
      "<html>",
      "<head>",
      '<link rel="stylesheet" href="styles.css">',
      "</head>",
      "<body>",
      '<script src="script.js"></script>',
      "</body>",
      "</html>",
    ].join("\n");

    const result = await inlineLocalHtmlPreviewAssets({
      htmlContent: html,
      htmlFilePath: htmlPath,
      workspaceRoot: workspace,
    });

    expect(result).toContain('<style data-cowork-inline-asset="styles.css">');
    expect(result).toContain("body { color: rebeccapurple; }");
    expect(result).toContain('<script data-cowork-inline-asset="script.js">');
    expect(result).toContain("document.body.dataset.ready = 'true';");
    expect(result).not.toContain('href="styles.css"');
    expect(result).not.toContain('src="script.js"');
  });

  it("leaves external and parent-traversal assets alone", async () => {
    const workspace = path.join(tempRoot, "workspace");
    const pageDir = path.join(workspace, ".cowork");
    await fs.mkdir(pageDir, { recursive: true });
    const htmlPath = path.join(pageDir, "index.html");
    const html = [
      '<link rel="stylesheet" href="https://example.com/app.css">',
      '<link rel="stylesheet" href="../outside.css">',
      '<script src="//example.com/app.js"></script>',
      '<script src="../outside.js"></script>',
    ].join("\n");

    const result = await inlineLocalHtmlPreviewAssets({
      htmlContent: html,
      htmlFilePath: htmlPath,
      workspaceRoot: workspace,
    });

    expect(result).toBe(html);
  });

  it("inlines root-relative built asset references from the HTML directory", async () => {
    const workspace = path.join(tempRoot, "workspace");
    const distDir = path.join(workspace, "dist");
    await fs.mkdir(path.join(distDir, "assets"), { recursive: true });
    await fs.writeFile(path.join(distDir, "assets", "app.css"), "body { color: red; }");
    await fs.writeFile(
      path.join(distDir, "assets", "app.js"),
      "document.body.dataset.app = 'ready';",
    );
    const htmlPath = path.join(distDir, "index.html");
    const html = [
      '<link rel="stylesheet" href="/assets/app.css">',
      '<script src="/assets/app.js"></script>',
    ].join("\n");

    const result = await inlineLocalHtmlPreviewAssets({
      htmlContent: html,
      htmlFilePath: htmlPath,
      workspaceRoot: workspace,
    });

    expect(result).toContain("body { color: red; }");
    expect(result).toContain("document.body.dataset.app = 'ready';");
    expect(result).not.toContain('href="/assets/app.css"');
    expect(result).not.toContain('src="/assets/app.js"');
  });

  it("keeps module scripts as modules, runs deferred scripts after the body, and drops nomodule fallbacks", async () => {
    const workspace = path.join(tempRoot, "workspace");
    const distDir = path.join(workspace, "dist");
    await fs.mkdir(path.join(distDir, "assets"), { recursive: true });
    await fs.writeFile(path.join(distDir, "assets", "app.js"), "window.APP = 1;");
    await fs.writeFile(path.join(distDir, "assets", "late.js"), "window.LATE = 1;");
    await fs.writeFile(path.join(distDir, "assets", "legacy.js"), "window.LEGACY = 1;");
    const html = [
      "<html><head>",
      '<script type="module" crossorigin src="/assets/app.js"></script>',
      '<script defer src="/assets/late.js"></script>',
      '<script nomodule src="/assets/legacy.js"></script>',
      '</head><body><div id="root"></div></body></html>',
    ].join("\n");

    const result = await inlineLocalHtmlPreviewAssets({
      htmlContent: html,
      htmlFilePath: path.join(distDir, "index.html"),
      workspaceRoot: workspace,
    });

    expect(result).toContain('<script type="module" data-cowork-inline-asset="/assets/app.js">');
    expect(result).not.toContain("window.LEGACY");
    const late = result.indexOf("window.LATE = 1;");
    expect(late).toBeGreaterThan(result.indexOf('<div id="root">'));
    expect(late).toBeLessThan(result.indexOf("</body>"));
  });

  it("does not inline symlinked assets that resolve outside the workspace", async () => {
    const workspace = path.join(tempRoot, "workspace");
    const outside = path.join(tempRoot, "outside");
    const pageDir = path.join(workspace, ".cowork");
    await fs.mkdir(pageDir, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(outside, "secret.css"), "body { background: secret; }");
    await fs.symlink(path.join(outside, "secret.css"), path.join(pageDir, "secret.css"));
    const htmlPath = path.join(pageDir, "index.html");
    const html = '<link rel="stylesheet" href="secret.css">';

    const result = await inlineLocalHtmlPreviewAssets({
      htmlContent: html,
      htmlFilePath: htmlPath,
      workspaceRoot: workspace,
    });

    expect(result).toBe(html);
    expect(result).not.toContain("background: secret");
  });

  it("keeps a stylesheet's pictures findable and puts its fonts in the page", async () => {
    const site = path.join(tempRoot, "site");
    await fs.mkdir(path.join(site, "css"), { recursive: true });
    await fs.mkdir(path.join(site, "fonts"));
    await fs.writeFile(path.join(site, "fonts", "title.woff2"), "font bytes");
    await fs.writeFile(
      path.join(site, "css", "page.css"),
      [
        "@font-face { font-family: Title; src: url('../fonts/title.woff2?v=1') format('woff2'); }",
        "@font-face { font-family: Gone; src: url(../fonts/gone.woff2); }",
        "@font-face { font-family: Out; src: url(../../outside.woff2); }",
        "body { background: url(../images/sea%20view.png); }",
        "i { background: url(../icons.svg?v=2#star); } nav { background: url(#shade); } main { background: url(https://example.com/a.png); }",
      ].join("\n"),
    );
    await fs.writeFile(path.join(tempRoot, "outside.woff2"), "outside");

    const result = await inlineLocalHtmlPreviewAssets({
      htmlContent: '<link rel="stylesheet" href="css/page.css">',
      htmlFilePath: path.join(site, "index.html"),
      workspaceRoot: site,
    });

    const font = Buffer.from("font bytes").toString("base64");
    expect(result).toContain(`src: url("data:font/woff2;base64,${font}") format('woff2')`);
    expect(result).toContain('url("fonts/gone.woff2")');
    expect(result).not.toContain(Buffer.from("outside").toString("base64"));
    expect(result).toContain('body { background: url("images/sea%20view.png"); }');
    expect(result).toContain('url("icons.svg?v=2#star")');
    expect(result).toContain("url(#shade)");
    expect(result).toContain("url(https://example.com/a.png)");
  });

  it("puts a script in the page as written, dollar signs included", async () => {
    const script = "const escape = (text) => text.replace(/[.*]/g, '\\\\$&') + \"$'\" + '$`';";
    await fs.writeFile(path.join(tempRoot, "app.js"), script);
    const result = await inlineLocalHtmlPreviewAssets({
      htmlContent: '<p>before</p><script src="app.js"></script><p>after</p>',
      htmlFilePath: path.join(tempRoot, "index.html"),
      workspaceRoot: tempRoot,
    });
    expect(result).toContain(script);
  });
});
