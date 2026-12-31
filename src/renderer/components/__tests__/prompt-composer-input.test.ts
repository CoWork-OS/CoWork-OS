import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { selectedAgentMentions } from "../../../shared/composer-drafts";
import {
  PromptComposerInput,
  applyComposerTextReplacement,
  composerTextForPaste,
  composerTextToInsert,
  formatPastedWebLinkAsMarkdown,
  getComposerDeletionRange,
  getPastedText,
  isKeyboardEditEcho,
  keyboardEditEchoForKey,
  type IntegrationMentionSpan,
  type KeyboardEditEcho,
} from "../PromptComposerInput";

describe("PromptComposerInput", () => {
  it("keeps the explicit agent chip across edits and drops its authority on plain text replacement", () => {
    const mention = { id: "agent", label: "QA", source: "agent", iconKey: "agent" } as const;
    const value = "Ask @QA now";
    const mentions = [{ spanId: "agent-1", start: 4, end: 7, mention }];
    const markup = renderToStaticMarkup(
      React.createElement(PromptComposerInput, {
        value,
        mentions,
        className: "input-field",
        ariaLabel: "Message",
        onChange: vi.fn(),
        onKeyDown: vi.fn(),
        onPaste: vi.fn(),
        onCursorChange: vi.fn(),
      }),
    );
    expect(markup).toContain('data-integration-mention-id="agent-1"');
    const before = applyComposerTextReplacement(value, mentions, 0, 0, "Please ");
    expect(selectedAgentMentions(before.value, before.mentions)).toEqual([mention]);
    const replacement = applyComposerTextReplacement(value, mentions, 5, 6, "@QA");
    expect(replacement.value).toBe(value);
    expect(selectedAgentMentions(replacement.value, replacement.mentions)).toEqual([]);
  });

  it("shows only the suggestion in the empty composer, without a visible acceptance hint", () => {
    const prediction = "Show me the tradeoffs.";
    const markup = renderToStaticMarkup(
      React.createElement(PromptComposerInput, {
        value: "",
        prediction,
        mentions: [],
        className: "input-field input-textarea",
        ariaLabel: "Message",
        onChange: vi.fn(),
        onKeyDown: vi.fn(),
        onPaste: vi.fn(),
        onCursorChange: vi.fn(),
      }),
    );

    expect(markup.match(/data-placeholder="([^"]*)"/)?.[1]).toBe(prediction);
  });

  it("renders integration mention chips inline from canonical mention text", () => {
    const markup = renderToStaticMarkup(
      React.createElement(PromptComposerInput, {
        value: "Use @Gmail for triage",
        mentions: [
          {
            spanId: "gmail-1",
            start: 4,
            end: 10,
            mention: {
              id: "builtin:gmail",
              label: "Gmail",
              source: "builtin",
              providerKey: "google-workspace:gmail",
              iconKey: "gmail",
              tools: ["gmail_action"],
              promptHint: "Use gmail_action.",
            },
          },
        ],
        className: "input-field input-textarea",
        ariaLabel: "Message",
        onChange: vi.fn(),
        onKeyDown: vi.fn(),
        onPaste: vi.fn(),
        onCursorChange: vi.fn(),
      }),
    );

    expect(markup).toContain("integration-mention-chip");
    expect(markup).toContain("integration-mention-icon-svg");
    expect(markup).toContain("Gmail");
    expect(markup).toContain("for triage");
  });

  it("formats pasted standalone GitHub URLs as compact Markdown links", () => {
    expect(formatPastedWebLinkAsMarkdown("https://github.com/nousresearch/hermes-agent")).toBe(
      "[nousresearch/hermes-agent](https://github.com/nousresearch/hermes-agent)",
    );
  });

  it("does not rewrite pasted text containing more than one token", () => {
    expect(
      formatPastedWebLinkAsMarkdown("see https://github.com/nousresearch/hermes-agent"),
    ).toBeNull();
  });

  it.each(["https://example.com/reports/100%", "https://example.com/reports/%E0%A4%A"])(
    "keeps a valid URL paste when its path has undecodable escapes: %s",
    (url) => {
      expect(formatPastedWebLinkAsMarkdown(url)).toBe(
        `[example.com/${new URL(url).pathname.slice(1)}](${url})`,
      );
    },
  );

  const link = "[x.com/satyanadella/status](https://x.com/satyanadella/status/1)";

  it.each([
    { where: "in an empty message", before: "", after: "", result: link },
    { where: "after a word", before: "compare", after: "", result: ` ${link}` },
    { where: "after a word ending in a vowel sign", before: "देखो", after: "", result: ` ${link}` },
    { where: "after another link", before: link, after: "", result: ` ${link}` },
    { where: "before a word", before: "", after: "write", result: `${link} ` },
    { where: "between spaces", before: "see ", after: " now", result: link },
    { where: "between brackets", before: "(", after: ")", result: link },
    { where: "between bold marks", before: "**", after: "**", result: link },
  ])("sets a pasted link apart from the words it touches: $where", ({ before, after, result }) => {
    expect(composerTextForPaste("https://x.com/satyanadella/status/1", before, after)).toBe(result);
  });

  it("puts a space between a link and the word that follows it, and nowhere else", () => {
    expect(composerTextToInsert("w", link)).toBe(" w");
    expect(composerTextForPaste("write a post", link, "")).toBe(" write a post");
    expect(composerTextToInsert(".", link)).toBe(".");
    expect(composerTextToInsert(" ", link)).toBe(" ");
    expect(composerTextToInsert("r", `${link} w`)).toBe("r");
    expect(composerTextToInsert("s", "(two word)")).toBe("s");
  });

  it("reads plain text from native paste data", () => {
    const clipboardData = {
      getData: (type: string) => (type === "text/plain" ? "Pasted task" : ""),
    };

    expect(getPastedText(clipboardData)).toBe("Pasted task");
  });

  it("does not treat an empty clipboard as editor content", () => {
    expect(getPastedText({ getData: () => "" })).toBe("");
  });

  it("renders Markdown web links as inline favicon chips", () => {
    const markup = renderToStaticMarkup(
      React.createElement(PromptComposerInput, {
        value: "[nousresearch/hermes-agent](https://github.com/nousresearch/hermes-agent)",
        mentions: [],
        className: "input-field input-textarea",
        ariaLabel: "Message",
        onChange: vi.fn(),
        onKeyDown: vi.fn(),
        onPaste: vi.fn(),
        onCursorChange: vi.fn(),
      }),
    );

    expect(markup).toContain("composer-link-chip");
    expect(markup).toContain("composer-link-favicon");
    expect(markup).toContain("nousresearch/hermes-agent");
    expect(markup).toContain("github.com");
    expect(markup).not.toContain("https://github.com/nousresearch/hermes-agent</span>");
  });
});

const MULTI_PARAGRAPH_PROMPT = [
  "Create an Excel workbook called costs.xlsx for our onboarding pilot.",
  "Invoice ID | Date | Supplier\n00041 | 03/10/2026 | Studio",
  "Then give me a link to open it.",
].join("\n\n");

type ComposerInputEvent =
  | { kind: "keydown"; key: string; shiftKey?: boolean }
  | { kind: "keyup" }
  | { kind: "beforeinput"; inputType: string; data: string | null };

/**
 * Replays input the way PromptComposerInput applies it: handled keys edit on
 * keydown and leave an expected echo, every other edit arrives as beforeinput,
 * and each edit builds on the previous edit's text and caret even when no
 * re-render happened in between.
 */
function replayComposerInput(events: ComposerInputEvent[]): string {
  let value = "";
  let mentions: IntegrationMentionSpan[] = [];
  let caret = 0;
  let echo: KeyboardEditEcho | null = null;
  const replace = (start: number, end: number, text: string) => {
    const next = applyComposerTextReplacement(value, mentions, start, end, text);
    value = next.value;
    mentions = next.mentions;
    caret = next.cursor;
  };
  for (const event of events) {
    if (event.kind === "keyup") {
      echo = null;
      continue;
    }
    if (event.kind === "keydown") {
      echo = null;
      if (event.key === "Enter" && event.shiftKey) {
        echo = keyboardEditEchoForKey(event.key);
        replace(caret, caret, "\n");
      } else if (event.key.length === 1) {
        echo = keyboardEditEchoForKey(event.key);
        replace(caret, caret, event.key);
      }
      continue;
    }
    if (echo) {
      const pending = echo;
      echo = null;
      if (isKeyboardEditEcho(pending, event.inputType, event.data)) continue;
    }
    if (event.inputType === "insertText" || event.inputType === "insertFromPaste") {
      replace(caret, caret, event.data ?? "");
    } else if (event.inputType === "insertParagraph" || event.inputType === "insertLineBreak") {
      replace(caret, caret, "\n");
    }
  }
  return value;
}

describe("PromptComposerInput edit sequencing", () => {
  it.each(["😀", "👍🏽", "👨‍👩‍👧‍👦", "e\u0301"])(
    "deletes the complete visible character with Backspace: %s",
    (character) => {
      const value = `Review ${character}`;
      const range = getComposerDeletionRange(value, value.length, value.length, "backward");
      const next = applyComposerTextReplacement(value, [], range.start, range.end, "");

      expect(next.value).toBe("Review ");
      expect(next.cursor).toBe(7);
    },
  );

  it.each(["😀", "👍🏽", "👨‍👩‍👧‍👦", "e\u0301"])(
    "deletes the complete visible character with Delete: %s",
    (character) => {
      const value = `Review ${character} now`;
      const range = getComposerDeletionRange(value, 7, 7, "forward");
      const next = applyComposerTextReplacement(value, [], range.start, range.end, "");

      expect(next.value).toBe("Review  now");
      expect(next.cursor).toBe(7);
    },
  );

  it("keeps an explicit deletion selection and respects the text boundaries", () => {
    expect(getComposerDeletionRange("hello", 1, 4, "backward")).toEqual({ start: 1, end: 4 });
    expect(getComposerDeletionRange("hello", 0, 0, "backward")).toEqual({ start: 0, end: 0 });
    expect(getComposerDeletionRange("hello", 5, 5, "forward")).toEqual({ start: 5, end: 5 });
  });

  it("keeps every paragraph of a single multi-paragraph text insertion", () => {
    expect(
      replayComposerInput([
        { kind: "beforeinput", inputType: "insertText", data: MULTI_PARAGRAPH_PROMPT },
      ]),
    ).toBe(MULTI_PARAGRAPH_PROMPT);
  });

  it("keeps every paragraph when line and paragraph inserts arrive back to back", () => {
    const events: ComposerInputEvent[] = [];
    MULTI_PARAGRAPH_PROMPT.split("\n").forEach((line, index, lines) => {
      if (line) events.push({ kind: "beforeinput", inputType: "insertText", data: line });
      if (index < lines.length - 1) {
        events.push({ kind: "beforeinput", inputType: "insertParagraph", data: null });
      }
    });

    expect(replayComposerInput(events)).toBe(MULTI_PARAGRAPH_PROMPT);
  });

  it("does not swallow text inserted right after a handled Shift+Enter", () => {
    // Automation and text tools insert lines with Shift+Enter between them. The
    // next insertion can arrive before the keydown's cleanup timer runs, and it
    // used to be dropped, leaving only the first paragraph to be sent.
    const events: ComposerInputEvent[] = [];
    MULTI_PARAGRAPH_PROMPT.split("\n").forEach((line, index, lines) => {
      if (line) events.push({ kind: "beforeinput", inputType: "insertText", data: line });
      if (index < lines.length - 1) events.push({ kind: "keydown", key: "Enter", shiftKey: true });
    });

    expect(replayComposerInput(events)).toBe(MULTI_PARAGRAPH_PROMPT);
  });

  it("keeps a multi-paragraph paste inserted at the caret", () => {
    expect(
      replayComposerInput([
        { kind: "keydown", key: "A" },
        { kind: "keyup" },
        { kind: "beforeinput", inputType: "insertFromPaste", data: MULTI_PARAGRAPH_PROMPT },
      ]),
    ).toBe(`A${MULTI_PARAGRAPH_PROMPT}`);
  });

  it("still drops the native echo of a key the editor already applied", () => {
    expect(
      replayComposerInput([
        { kind: "keydown", key: "a" },
        { kind: "beforeinput", inputType: "insertText", data: "a" },
        { kind: "keydown", key: "Enter", shiftKey: true },
        { kind: "beforeinput", inputType: "insertLineBreak", data: null },
        { kind: "keydown", key: "b" },
      ]),
    ).toBe("a\nb");
  });

  it("only treats the matching input type and text as a keyboard echo", () => {
    const lineBreak = keyboardEditEchoForKey("Enter")!;
    expect(isKeyboardEditEcho(lineBreak, "insertParagraph", null)).toBe(true);
    expect(isKeyboardEditEcho(lineBreak, "insertLineBreak", null)).toBe(true);
    expect(isKeyboardEditEcho(lineBreak, "insertText", "Second paragraph")).toBe(false);
    expect(isKeyboardEditEcho(lineBreak, "insertFromPaste", null)).toBe(false);

    const typed = keyboardEditEchoForKey("x")!;
    expect(isKeyboardEditEcho(typed, "insertText", "x")).toBe(true);
    expect(isKeyboardEditEcho(typed, "insertText", "xyz")).toBe(false);
    expect(keyboardEditEchoForKey("ArrowLeft")).toBeNull();
  });

  it("widens a replacement that touches a mention chip to the whole chip", () => {
    const mention: IntegrationMentionSpan = {
      spanId: "gmail-1",
      start: 4,
      end: 10,
      mention: {
        id: "builtin:gmail",
        label: "Gmail",
        source: "builtin",
        providerKey: "google-workspace:gmail",
        iconKey: "gmail",
        tools: ["gmail_action"],
        promptHint: "Use gmail_action.",
      },
    };
    const next = applyComposerTextReplacement("Use @Gmail now", [mention], 9, 10, "");

    expect(next.value).toBe("Use  now");
    expect(next.mentions).toEqual([]);
    expect(next.cursor).toBe(4);
  });
});
