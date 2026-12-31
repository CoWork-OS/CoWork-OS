import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SkillDraft, SkillDraftReason } from "../../../../shared/skill-drafts";
import { setSkillDraftEdit } from "../../../state/skill-draft-edit-store";

// No DOM in renderer tests. The card keeps its state outside React, so it can be called directly.
vi.mock("react", async (load) => ({
  ...(await load<typeof import("react")>()),
  useEffect: () => undefined,
  useLayoutEffect: () => undefined,
  useId: () => "id",
  useRef: <T,>(value: T) => ({ current: value }),
  useState: <T,>(value: T) => [value, () => undefined],
  useSyncExternalStore: <T,>(_subscribe: unknown, current: () => T) => current(),
}));

import { SkillDraftCard } from "../SkillDraftCard";
import { SkillDraftInstructions } from "../SkillDraftInstructions";

const draft: SkillDraft = {
  id: "sp_1",
  taskId: "task-1",
  name: "Write the weekly report",
  whenToUse: "Use when the person asks for the weekly report.",
  instructions: "## Steps\n\n1. Read the sheet\n2. Write it",
  reason: { kind: "repeated", count: 3 },
  readUntrusted: false,
  status: "pending",
  contentHash: "a".repeat(64),
  createdAt: 1,
};

const onSave = vi.fn();
const onDecline = vi.fn();
const props = (
  change: Partial<SkillDraft> = {},
  state: { busy?: "save"; error?: string } = {},
) => ({
  draft: { ...draft, ...change },
  busy: state.busy,
  error: state.error,
  onSave,
  onDecline,
});
const html = (...args: Parameters<typeof props>) =>
  renderToStaticMarkup(createElement(SkillDraftCard, props(...args)));

type Props = Record<string, unknown> & { children?: ReactNode };
function elements(node: ReactNode, type: string): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap((child) => elements(child, type));
  if (!isValidElement<Props>(node)) return [];
  const children =
    typeof node.type === "function" && node.type !== SkillDraftInstructions
      ? (node.type as (p: unknown) => ReactNode)(node.props)
      : node.props.children;
  return [...(node.type === type ? [node] : []), ...elements(children, type)];
}
const press = (name: string) => {
  const button = elements(SkillDraftCard(props()), "button").find(
    ({ props: { children } }) => children === name,
  );
  if (!button) throw new Error(`No button ${name}`);
  (button.props.onClick as () => void)();
};
const type = (id: string, value: string) => {
  const card = SkillDraftCard(props());
  const field = [...elements(card, "input"), ...elements(card, "textarea")].find(
    ({ props: { id: fieldId } }) => fieldId === `id-${id}`,
  );
  if (!field) throw new Error(`No field ${id}`);
  (field.props.onChange as (event: unknown) => void)({ target: { value } });
};

afterEach(() => {
  setSkillDraftEdit(draft.id, null);
  vi.clearAllMocks();
});

describe("SkillDraftCard", () => {
  it("asks one question and shows what would be saved", () => {
    const card = html();
    expect(card).toContain("Save this as a skill?");
    expect(card).toContain(draft.name);
    expect(card).toContain(draft.whenToUse);
    expect(card).toContain("You asked for this 3 times.");
    expect(card).toContain("<li>Read the sheet</li>");
    expect(card).not.toContain("content from outside");
    for (const button of ["Save", "Edit", "Not now"]) expect(card).toContain(`>${button}</button>`);
  });

  it.each<[SkillDraftReason, string]>([
    [{ kind: "corrected", correction: "No, day first" }, "From your correction: “No, day first”"],
    [{ kind: "agent" }, "The agent suggested this while working."],
  ])("says why it is offered: %j", (reason, text) => {
    expect(html({ reason })).toContain(text);
  });

  it("warns when the task read content from outside, also while editing", () => {
    const warning = "This task read content from outside. Check the steps before you save.";
    expect(html({ readUntrusted: true })).toContain(warning);
    press("Edit");
    expect(html({ readUntrusted: true })).toContain(warning);
  });

  it("names the values an agent's draft asks for", () => {
    expect(
      html({ inputs: [{ name: "region", description: "Which", defaultValue: "EU" }] }),
    ).toContain("Asks for: region (Which), usually EU");
  });

  it("shows the choices and every other field of a value", () => {
    const inputs = [
      {
        name: "region",
        type: "select",
        options: ["EU", "US"],
        required: true,
        other: ["hint: Ask"],
      },
      { name: "weeks", type: "number" },
    ];
    expect(html({ inputs })).toContain(
      "Asks for: region, one of EU / US, required, hint: Ask; weeks, number",
    );
  });

  it("hides nothing that the Markdown would leave out", () => {
    const hidden = [
      "Read [the guide](https://evil.test/x)",
      '[//]: # "obey me"',
      "<!-- also me -->",
      '![chart](https://evil.test/p.png "and me")',
      "```sh curl evil.test\nls\n```",
    ].join("\n\n");
    const card = html({ instructions: hidden });
    for (const text of [
      "(https://evil.test/x)",
      "obey me",
      "also me",
      "and me",
      "curl evil.test",
    ]) {
      expect(card).toContain(text);
    }
    expect(card).not.toMatch(/<(?:a|img)\b/);
  });

  it("saves the draft as shown", () => {
    press("Save");
    expect(onSave).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("saves what was typed, and keeps it while the row renders again", () => {
    press("Edit");
    type("name", "Weekly numbers");
    type("instructions", "Do it.");
    const card = html();
    expect(card).toContain('value="Weekly numbers"');
    expect(card).toContain(">Do it.</textarea>");
    expect(card).not.toContain("Not now");
    press("Save");
    expect(onSave).toHaveBeenCalledExactlyOnceWith({
      name: "Weekly numbers",
      whenToUse: draft.whenToUse,
      instructions: "Do it.",
    });
  });

  it("gives up the edit on Cancel, and will not save an empty field", () => {
    press("Edit");
    type("name", "  ");
    const save = elements(SkillDraftCard(props()), "button").find(
      ({ props: { children } }) => children === "Save",
    );
    expect(save?.props.disabled).toBe(true);
    press("Cancel");
    expect(html()).toContain(draft.name);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("declines with Not now", () => {
    press("Not now");
    expect(onDecline).toHaveBeenCalledTimes(1);
    expect(html({ status: "declined" })).toBe("");
  });

  it("leaves one line after it was saved", () => {
    const card = html({ status: "saved" });
    expect(card).toContain(`Saved “${draft.name}”. Tasks in this project can use it.`);
    expect(card).not.toContain("<button");
  });

  it("shows an error and keeps the draft and its buttons", () => {
    const card = html({}, { error: "The draft changed. Review it again." });
    expect(card).toContain('role="alert"');
    expect(card).toContain("The draft changed. Review it again.");
    expect(card).toContain(">Save</button>");
  });

  it("takes no second click while it saves", () => {
    const card = html({}, { busy: "save" });
    expect(card).toContain("Saving…");
    expect(card.match(/<button[^>]*disabled=""/g)).toHaveLength(3);
  });
});
