import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const stylesPath = fileURLToPath(new URL("../../styles/index.css", import.meta.url));
const mainContentStylesPath = fileURLToPath(
  new URL("../MainContent/main-content.css", import.meta.url),
);
const calmStylesPath = fileURLToPath(new URL("../../styles/calm-theme.css", import.meta.url));

describe("Composer styles", () => {
  it("lets both conversation inputs use the selected transcript font", () => {
    const source = readFileSync(stylesPath, "utf8");
    const controls = source.match(
      /html\s+:where\([^{}]*\[role="textbox"\][^{}]*\)\s*\{([^}]*)\}/s,
    )?.[1];
    expect(controls).toContain("font-family: var(--font-ui)");
    expect(source).not.toMatch(
      /html\s+:is\([^{}]*\[role="textbox"\][^{}]*\)\s*\{[^}]*font-family:/s,
    );
    const sideChat = readFileSync(new URL("../side-chat-panel.css", import.meta.url), "utf8");
    expect(sideChat).toMatch(/\.side-chat-composer textarea \{[^}]*font: inherit;/s);
    expect(sideChat).toMatch(/\.side-chat-panel \{[^}]*font-family: var\(--cw-transcript-font\);/s);
  });

  it("pads the Calm message box once, so one line of text stays 50px tall", () => {
    const source = readFileSync(calmStylesPath, "utf8");

    // The row's own padding used to add to the container's and made the box 70px.
    expect(source).toMatch(/\.calm-main \.input-container \{[^}]*padding: 6px 8px;/s);
    expect(source).toMatch(/\.calm-main \.input-row \{[^}]*padding: 0;/s);
  });

  it("keeps links on the baseline of the words around them, in the box and once sent", () => {
    const source = readFileSync(mainContentStylesPath, "utf8");

    expect(source).toMatch(/\.composer-link-label \{[^}]*align-self: baseline;/s);
    const sentLink = source.match(/\.markdown-content a\.x-social-link \{([^}]*)\}/s)?.[1];
    expect(sentLink).toMatch(/align-items: baseline;/);
    expect(sentLink).not.toMatch(/vertical-align/);
  });

  it("does not reserve input-row space for an empty workspace dropdown anchor", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(
      /\.input-row\s*>\s*\.workspace-dropdown-container:empty\s*\{[^}]*display:\s*none;/s,
    );
  });

  it("keeps the focused attachment button close to the prompt placeholder", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(
      /\.density-focused\s+\.input-row\s*>\s*\.attachment-btn-left\s*\{[^}]*margin-right:\s*-2px;/s,
    );
  });

  it("keeps focused composer action buttons compact", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(/\.density-focused\s+\.input-actions\s*\{[^}]*gap:\s*6px;/s);
  });

  it("removes animated caret surfaces after pasted editor content appears", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(
      /\.mention-autocomplete-wrapper:has\(\.prompt-composer-input:not\(:empty, \.input-whitespace-only\)\)\s*>\s*\.cli-rotating-placeholder,\s*\.mention-autocomplete-wrapper:has\(\.prompt-composer-input:not\(:empty, \.input-whitespace-only\)\)\s*~\s*\.cli-cursor\s*\{[^}]*display:\s*none;[^}]*animation:\s*none;/s,
    );
  });

  it("anchors both composer variants to the bottom when the prompt wraps", () => {
    const source = readFileSync(mainContentStylesPath, "utf8");

    expect(source).toMatch(/\.main-footer\s*\{[^}]*flex:\s*0\s+0\s+auto;/s);
    expect(source).toMatch(/\.input-row\s*\{[^}]*align-items:\s*flex-end;/s);
    expect(source).toMatch(/\.cli-input-wrapper\s*\{[^}]*align-items:\s*flex-end;/s);
    expect(source).toMatch(
      /\.input-row\s*>\s*\.mention-autocomplete-wrapper,\s*\.cli-input-wrapper\s*>\s*\.mention-autocomplete-wrapper\s*\{[^}]*align-self:\s*stretch;[^}]*align-items:\s*flex-end;/s,
    );
    expect(source).toMatch(
      /\.input-row\s+\.prompt-composer-input,\s*\.cli-input-wrapper\s+\.prompt-composer-input\s*\{[^}]*overflow-y:\s*auto;/s,
    );
  });

  it("gives the text its own line when the conversation is too narrow for one row", () => {
    const source = readFileSync(mainContentStylesPath, "utf8");
    const start = source.indexOf("@container (max-width: 480px)");
    const narrow = source.slice(start, source.indexOf("/* Keyboard shortcut hint */", start));

    expect(start).toBeGreaterThan(source.lastIndexOf("flex-wrap: nowrap;", start));
    expect(narrow).toMatch(/\.input-row \{[^}]*flex-wrap: wrap;/s);
    expect(narrow).toMatch(
      /\.input-row > \.mention-autocomplete-wrapper \{[^}]*order: -1;[^}]*flex: 1 0 100%;/s,
    );
  });
});
