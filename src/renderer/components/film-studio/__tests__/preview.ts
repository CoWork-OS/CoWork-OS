/**
 * With STUDIO_PREVIEW=<folder> the page tests also write what they draw as HTML files with the
 * app's styles, to look at in a browser without starting the app.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(__dirname, "../../../../..");
export function preview(name: string, body: string, filling = false): void {
  const folder = process.env.STUDIO_PREVIEW;
  if (!folder) return;
  const css = [
    "src/renderer/styles/index.css",
    "src/renderer/components/right-panel.css",
    "src/renderer/styles/calm-theme.css",
    "src/renderer/components/llm-provider-icons.css",
    "src/renderer/components/film-studio/film-studio.css",
    "src/renderer/components/film-studio/crew.css",
    "src/renderer/components/film-studio/machines.css",
    "src/renderer/components/film-studio/review.css",
  ]
    .map((file) => {
      try {
        return readFileSync(join(root, file), "utf8");
      } catch {
        return "";
      }
    })
    .join("\n");
  mkdirSync(folder, { recursive: true });
  for (const theme of ["visual-warm theme-light", "visual-warm", "visual-calm theme-light"]) {
    writeFileSync(
      join(folder, `${name}-${theme.replaceAll(" ", "-")}.html`),
      `<!doctype html><html class="${theme}"><meta charset="utf-8"><style>${css}
body{margin:0;background:${theme.includes("light") ? "#fff" : "#1a1a1c"}}.app-layout{display:flex;height:100vh}</style>
<div class="app"><div class="app-layout"><main class="main-content calm-view film-studio${filling ? " fs-filling" : ""}">${body}</main></div></div></html>`,
    );
  }
}
