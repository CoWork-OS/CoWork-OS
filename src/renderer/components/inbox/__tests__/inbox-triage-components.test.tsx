import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { InboxFilterMenu } from "../InboxFilterMenu";
import { InboxTaskAction } from "../InboxTaskAction";
import { InboxTriageBar } from "../InboxTriageBar";
import { DEFAULT_INBOX_LIST_FILTERS } from "../inbox-triage";

describe("InboxTriageBar", () => {
  it("renders the three tabs with counts and the Unread only switch", () => {
    const markup = renderToStaticMarkup(
      React.createElement(InboxTriageBar, {
        tab: "later",
        counts: { primary: 12, later: 2, archived: 1500 },
        unreadOnly: true,
        onSelectTab: vi.fn(),
        onToggleUnreadOnly: vi.fn(),
      }),
    );
    expect(markup.match(/role="tab"/g)).toHaveLength(3);
    expect(markup).toContain('data-triage-count="primary">12<');
    expect(markup).toContain('data-triage-count="later">2<');
    expect(markup).toContain('data-triage-count="archived">999+<');
    expect(markup).toMatch(/aria-selected="true"[^>]*data-triage-tab="later"/);
    expect(markup).toContain("Unread only");
    expect(markup).toMatch(/role="switch"[^>]*checked=""/);
  });

  it("keeps the switch but hides the tabs outside the Inbox", () => {
    const markup = renderToStaticMarkup(
      React.createElement(InboxTriageBar, {
        tab: undefined,
        counts: null,
        unreadOnly: false,
        onSelectTab: vi.fn(),
        onToggleUnreadOnly: vi.fn(),
      }),
    );
    expect(markup).not.toContain('role="tab"');
    expect(markup).toContain("Unread only");
  });
});

describe("InboxFilterMenu", () => {
  const props = {
    sort: "recent" as const,
    layout: "classic" as const,
    focusCounts: {},
    onChangeFilters: vi.fn(),
    onClearFilters: vi.fn(),
    onChangeSort: vi.fn(),
    onChangeLayout: vi.fn(),
    onReclassifyBacklog: vi.fn(),
  };

  it("is one closed Filter button with no badge when nothing narrows the list", () => {
    const markup = renderToStaticMarkup(
      React.createElement(InboxFilterMenu, { ...props, filters: DEFAULT_INBOX_LIST_FILTERS }),
    );
    expect(markup).toContain(">Filter<");
    expect(markup).toContain('data-active-filters="0"');
    expect(markup).not.toContain("ibx-filter-badge");
    expect(markup).not.toContain("ibx-pop ");
  });

  it("shows how many filters are on", () => {
    const markup = renderToStaticMarkup(
      React.createElement(InboxFilterMenu, {
        ...props,
        filters: { category: "calendar", focus: "needsReply", domain: "all" },
      }),
    );
    expect(markup).toContain('data-active-filters="2"');
    expect(markup).toContain('class="ibx-filter-badge">2<');
    expect(markup).toContain('title="Filter: Calendar, Needs reply"');
  });
});

describe("InboxTaskAction", () => {
  const base = { pending: false, onCreate: vi.fn(), onOpen: vi.fn() };

  it("offers Create task before the message has a session", () => {
    const markup = renderToStaticMarkup(
      React.createElement(InboxTaskAction, { ...base, link: null, notice: null }),
    );
    expect(markup).toContain('aria-label="Create task"');
    expect(markup).not.toContain("Open task");
  });

  it("offers Open task and says when the task already existed", () => {
    const link = { threadId: "t", taskId: "task-1", taskTitle: "Email: Hi", createdAt: 1 };
    const markup = renderToStaticMarkup(
      React.createElement(InboxTaskAction, {
        ...base,
        link,
        notice: { ...link, kind: "exists" as const },
      }),
    );
    expect(markup).toContain("Open task");
    expect(markup).toContain("This email already has a task");
    expect(markup).not.toContain('aria-label="Create task"');
  });
});
