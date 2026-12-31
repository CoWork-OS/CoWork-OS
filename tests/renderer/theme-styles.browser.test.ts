import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rendererStyles } from "../helpers/renderer-styles";

/**
 * Asks a real browser which rule wins. Most past styling bugs were a rule that looked right on
 * its own and lost to a stronger one in one theme, which reading the CSS doesn't show.
 */
let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
  await page.setContent(`<!doctype html><html><head></head><body></body></html>`);
  await page.addStyleTag({ content: rendererStyles() });
  // Colours fade in some places; the test wants the end value.
  await page.addStyleTag({ content: "* { transition: none !important; animation: none !important }" });
}, 60_000);
afterAll(() => browser?.close());

const THEMES = {
  calmDark: "theme-dark visual-calm",
  calmLight: "theme-light visual-calm",
  modernDark: "theme-dark visual-warm",
  modernLight: "theme-light visual-warm",
};

interface Probe {
  html: string;
  /** Selector of the element to look at. */
  at: string;
  property: string;
}

async function computed(classes: string, { html, at, property }: Probe): Promise<string> {
  return page.evaluate(
    ([htmlClasses, markup, selector, name]) => {
      document.documentElement.className = htmlClasses;
      document.body.innerHTML = markup;
      const element = document.querySelector(selector);
      if (!element) throw new Error(`No ${selector} in the markup`);
      return getComputedStyle(element).getPropertyValue(name).trim();
    },
    [classes, html, at, property] as const,
  );
}

/** What a theme token works out to, to compare with. */
const token = (classes: string, name: string, property = "background-color") =>
  computed(classes, { html: `<p id="t" style="${property}: var(${name})"></p>`, at: "#t", property });

/** WCAG contrast of the element's text on the backgrounds behind it. */
async function contrast(classes: string, html: string, at: string): Promise<number> {
  await computed(classes, { html, at, property: "color" });
  return page.evaluate((selector) => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const paint = (colors: string[]) => {
      canvas.clearRect(0, 0, 1, 1);
      for (const color of colors) {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
      }
      return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((value) => {
        const part = value / 255;
        return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const element = document.querySelector(selector)!;
    const behind: string[] = [];
    for (let at: Element | null = element; at; at = at.parentElement) {
      behind.unshift(getComputedStyle(at).backgroundColor);
    }
    const dark = document.documentElement.classList.contains("theme-dark");
    const base = dark ? "#111111" : "#ffffff";
    const back = luminance(paint([base, ...behind]));
    const front = luminance(paint([base, ...behind, getComputedStyle(element).color]));
    return (Math.max(back, front) + 0.05) / (Math.min(back, front) + 0.05);
  }, at);
}

describe("which style wins", () => {
  it("paints the macOS title bar like the page below it in dark mode", async () => {
    const html = `<div class="app"><div class="title-bar title-bar-shell"></div></div>`;
    for (const theme of [THEMES.calmDark, THEMES.modernDark]) {
      const classes = `platform-darwin ${theme}`;
      expect(
        await computed(classes, { html, at: ".title-bar", property: "background-color" }),
      ).toBe(await token(classes, "--color-bg-primary"));
    }
  });

  it("makes the Bots page dark in every dark theme", async () => {
    // The page brings its own light palette, which these variables replace.
    const html = `<div class="agents-panel" style="background: var(--agents-bg, #fff)"><p style="color: #fff">Bots</p></div>`;
    for (const theme of [THEMES.calmDark, THEMES.modernDark]) {
      expect(await contrast(theme, html, "p"), theme).toBeGreaterThan(7);
    }
  });

  it("lets Calm pages scroll", async () => {
    const html = `<div class="app"><div class="app-layout"><main class="main-content calm-view"></main></div></div>`;
    for (const theme of [THEMES.calmDark, THEMES.calmLight]) {
      expect(await computed(theme, { html, at: "main", property: "overflow-y" })).toBe("auto");
    }
  });

  it("shows the fill of the reasoning slider in every theme", async () => {
    const html = `<div class="model-quick-effort-shell"><input type="range" class="model-quick-effort-range"></div>`;
    for (const theme of Object.values(THEMES)) {
      expect(await computed(theme, { html, at: "input", property: "background-color" })).toBe(
        "rgba(0, 0, 0, 0)",
      );
    }
  });

  it("draws the send arrow in the text colour of its button", async () => {
    const html = `<main class="calm-main"><button class="lets-go-btn"><svg><path d="M0 0h1"/></svg></button></main>`;
    for (const theme of [THEMES.calmDark, THEMES.calmLight]) {
      const color = await computed(theme, { html, at: "button", property: "color" });
      expect(await computed(theme, { html, at: "svg", property: "stroke" })).toBe(color);
    }
  });

  it.each([
    [
      "PDF review numbers",
      `<div class="document-editor-pdf-stats"><div><span>Pages</span><strong>3</strong></div></div>`,
      "strong",
    ],
    [
      "PDF page text",
      `<div class="document-editor-pdf-page"><p class="document-editor-pdf-page-text">Text</p></div>`,
      "p",
    ],
  ])("%s can be read in every theme", async (_name, html, at) => {
    for (const [name, theme] of Object.entries(THEMES)) {
      expect(await contrast(theme, html, at), name).toBeGreaterThan(4.5);
    }
  });
});
