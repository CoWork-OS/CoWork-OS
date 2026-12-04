import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HomeToday, HomeTodayCard } from "../../../utils/home-today";
import { CalmHomeToday } from "../CalmHomeToday";

type Props = ComponentProps<typeof CalmHomeToday>;

function card(id: string, overrides: Partial<HomeTodayCard> = {}): HomeTodayCard {
  return {
    id,
    kind: "suggestion",
    icon: "follow_up",
    source: "Follow-up",
    state: "Needs you",
    title: `Card ${id}`,
    why: "Because it matters.",
    at: Date.now(),
    chips: [],
    primary: { label: "Open", action: { type: "open-session", taskId: id } },
    ...overrides,
  };
}

const rated = card("suggestion:s1", {
  title: "Write the release notes",
  from: {
    who: "From a session",
    text: "Ship the sidebar flags",
    open: { label: "Open", action: { type: "open-session", taskId: "t7" } },
  },
  rating: { workspaceId: "ws", suggestionId: "s1", value: "up" },
});

const today: HomeToday = {
  needsYou: [rated, card("b"), card("c"), card("d")],
  idea: null,
  handled: [
    {
      id: "acted:x",
      title: "Plan article hosting",
      outcome: "Started",
      at: Date.now(),
      taskId: "t9",
    },
  ],
};

const noop = async () => {};
const signals = {
  markSuggestionStarted: noop,
  snoozeSuggestion: noop,
  dismissSuggestion: noop,
  rateSuggestion: async () => true,
  resolve: () => {},
  unresolve: () => {},
} as unknown as Props["signals"];

function render(overrides: Partial<Props> = {}): string {
  return renderToStaticMarkup(
    createElement(CalmHomeToday, {
      today,
      signals,
      onOpenSession: () => {},
      onStartTask: async () => true,
      onDraftPrompt: () => {},
      ...overrides,
    }),
  );
}

describe("CalmHomeToday preview", () => {
  it("shows none of the preview with it off", () => {
    const html = render({ checkedLine: "Checked your sessions at 9:41 AM." });
    expect(html).not.toContain("calm-today-checked");
    expect(html).not.toContain("Everything waiting");
    expect(html).not.toContain("Ship the sidebar flags");
    expect(html).not.toContain("More ideas like this");
  });

  it("says what was checked, lists everything waiting and quotes the source", () => {
    const html = render({
      feedEnabled: true,
      checkedLine: "Checked your sessions at 9:41 AM.",
    });
    expect(html).toContain("Checked your sessions at 9:41 AM.");
    expect(html).toContain('aria-label="Everything waiting"');
    // All four waiting cards are listed, plus the one handled here, ticked off.
    expect(html.match(/calm-today-list-row/g)).toHaveLength(5);
    expect(html).toContain('class="is-done"');
    expect(html).toContain("Ship the sidebar flags");
  });

  it("shows the thumbs with the saved rating pressed", () => {
    const html = render({ feedEnabled: true });
    expect(html).toMatch(/aria-label="More ideas like this"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/aria-label="Fewer ideas like this"[^>]*aria-pressed="false"/);
  });

  it("hides the thumbs where the host can't record a rating", () => {
    const html = render({
      feedEnabled: true,
      signals: { ...signals, rateSuggestion: undefined } as Props["signals"],
    });
    expect(html).not.toContain("More ideas like this");
  });

  it("skips the list when every waiting card already shows", () => {
    const html = render({
      feedEnabled: true,
      today: { needsYou: [rated, card("b")], idea: null, handled: [] },
    });
    expect(html).not.toContain("Everything waiting");
  });
});
