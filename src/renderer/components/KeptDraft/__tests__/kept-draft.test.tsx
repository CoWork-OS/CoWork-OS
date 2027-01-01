import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { describeKeptDraft, isKeepDraftChord } from "../kept-draft";
import { KeptDraftLine } from "../KeptDraft";

const attachment = { refId: "r", name: "plan.pdf", size: 1, sha256: "" };

describe("the line for a kept draft", () => {
  it("shows the message on one line with its files", () => {
    expect(describeKeptDraft({ text: " Fix\n\n the  total ", attachments: [] })).toEqual({
      text: "Fix the total",
      files: "",
    });
    expect(describeKeptDraft({ text: "", attachments: [attachment, attachment] })).toEqual({
      text: "plan.pdf",
      files: "2 files",
    });
    expect(
      describeKeptDraft({ text: "", attachments: [], quotedAssistantMessage: { message: "x" } }),
    ).toEqual({ text: "A quoted answer", files: "" });
  });

  it("names what its button does", () => {
    const line = (swaps: boolean) =>
      renderToStaticMarkup(
        <KeptDraftLine
          draft={{ text: "later", attachments: [] }}
          swaps={swaps}
          keys="⌘S"
          onBringBack={() => {}}
          onDiscard={() => {}}
        />,
      );
    expect(line(false)).toContain(">Bring back<");
    expect(line(true)).toContain(">Swap<");
  });

  it("takes only ⌘S on macOS and Ctrl+S elsewhere", () => {
    const press = { key: "s", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
    expect(isKeepDraftChord({ ...press, metaKey: true }, true)).toBe(true);
    expect(isKeepDraftChord({ ...press, ctrlKey: true }, false)).toBe(true);
    expect(isKeepDraftChord({ ...press, ctrlKey: true }, true)).toBe(false);
    expect(isKeepDraftChord({ ...press, metaKey: true, shiftKey: true }, true)).toBe(false);
    expect(isKeepDraftChord({ ...press, ctrlKey: true, altKey: true }, false)).toBe(false);
    expect(isKeepDraftChord(press, true)).toBe(false);
  });
});
