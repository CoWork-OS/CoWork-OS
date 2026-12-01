import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PersonalAppDefinition } from "../../../../shared/personal-apps";
import { PersonalAppRevisionDiff, personalAppRevisionChanges } from "../PersonalAppRevisionDiff";

const before: PersonalAppDefinition = {
  formatVersion: 1,
  name: "Follow-ups",
  description: "Track responses",
  fields: [
    { id: "client", label: "Client", type: "text" },
    { id: "email", label: "Client email", type: "text" },
    { id: "manager", label: "Manager email", type: "text" },
    { id: "status", label: "Status", type: "enum", options: ["Open", "Closed"] },
  ],
  views: [
    { id: "all", name: "All clients", fields: ["client", "status"] },
    { id: "old", name: "Old list", fields: ["client"] },
  ],
  actions: [
    {
      id: "follow",
      label: "Follow up",
      type: "gmail_draft",
      toFieldId: "email",
      subjectTemplate: "Hi {{client}}",
      template: "Following up on {{status}}",
    },
  ],
};

const after: PersonalAppDefinition = {
  ...before,
  views: [
    {
      ...before.views[0],
      filters: [{ fieldId: "status", op: "equals", value: "Open" }],
      sort: { fieldId: "client", direction: "desc" },
    },
    {
      id: "board",
      name: "Follow-up board",
      fields: ["client", "status"],
      layout: { type: "board", fieldId: "status" },
    },
  ],
  actions: [
    {
      id: "follow",
      label: "Follow up",
      type: "gmail_draft",
      toFieldId: "manager",
      subjectTemplate: "Review {{client}}",
      template: "Please review",
    },
  ],
};

describe("Personal App revision diff", () => {
  it("reports views by stable ID and lists only changed settings", () => {
    const { views } = personalAppRevisionChanges(before, after);
    expect(views.map(({ name, status }) => ({ name, status }))).toEqual([
      { name: "All clients", status: "Changed" },
      { name: "Old list", status: "Removed" },
      { name: "Follow-up board", status: "Added" },
    ]);
    expect(views[0].details).toEqual([
      { label: "Filters", before: "All records", after: 'Status (status) equals "Open"' },
      { label: "Sort", before: "Default", after: "Client (client) · Descending" },
    ]);
  });

  it("reports a change in which view comes first", () => {
    const reordered = { ...before, views: [...before.views].reverse() };
    const { views } = personalAppRevisionChanges(before, reordered);
    expect(views[0]).toMatchObject({
      name: "All clients",
      status: "Changed",
      details: [{ label: "Position", before: "1", after: "2" }],
    });
  });

  it("shows which saved record fields feed the Gmail draft before and after the edit", () => {
    const html = renderToStaticMarkup(<PersonalAppRevisionDiff before={before} after={after} />);
    expect(html).toContain('aria-label="Follow up changes"');
    expect(html).toContain("<td>Client email (email)</td><td>Manager email (manager)</td>");
    expect(html).toContain(
      "<td>Client (client), Client email (email), Status (status)</td><td>Client (client), Manager email (manager)</td>",
    );
    expect(html).toContain("Review {{client}}");
  });

  it("keeps changes scoped to their collection and ignores unchanged views and actions", () => {
    const archive = {
      id: "archive",
      name: "Archive",
      fields: before.fields,
      views: before.views,
      actions: before.actions,
    };
    const installed = { ...before, collections: [archive] };
    const revised = { ...after, collections: [archive] };
    const { views, actions } = personalAppRevisionChanges(installed, revised);
    expect([...views, ...actions].every(({ collection }) => collection === "Records")).toBe(true);
    expect(personalAppRevisionChanges(installed, installed)).toEqual({ views: [], actions: [] });
  });
});
