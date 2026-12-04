import { describe, expect, it } from "vitest";
import {
  clientFollowUpsDefinition,
  projectTrackerDefinition,
  returnsTrackerDefinition as tracker,
  lendingDeskDefinition,
  workEstimatesDefinition,
} from "../personal-app-examples";
import {
  parsePersonalAppDefinition,
  validatePersonalAppValues,
  assertCompatiblePersonalAppRevision,
  calculatePersonalAppFormulas,
  selectPersonalAppRows,
  renderPersonalAppDraft,
  renderPersonalAppGmailDraft,
  renderPersonalAppReminder,
  type PersonalAppGmailDraftAction,
} from "../personal-apps";

describe("portable personal app definitions", () => {
  it("computes chains of numeric formulas and rejects cycles and nonnumeric references", () => {
    const definition = parsePersonalAppDefinition({
      ...workEstimatesDefinition,
      fields: [
        ...workEstimatesDefinition.fields,
        {
          id: "ratio",
          label: "Ratio",
          type: "formula",
          formula: { op: "divide", left: { fieldId: "estimate" }, right: { fieldId: "hours" } },
        },
      ],
    });
    expect(calculatePersonalAppFormulas(definition.fields, { hours: 2, rate: 10 })).toEqual({
      estimate: 20,
      ratio: 10,
    });
    expect(calculatePersonalAppFormulas(definition.fields, { hours: 0, rate: 10 })).toEqual({
      estimate: 0,
      ratio: null,
    });
    expect(calculatePersonalAppFormulas(definition.fields, { hours: 1e308, rate: 1e308 })).toEqual({
      estimate: null,
      ratio: null,
    });
    const fields = definition.fields.map((item) =>
      item.id === "estimate"
        ? { ...item, formula: { ...item.formula!, left: { fieldId: "ratio" } } }
        : item,
    );
    expect(() => parsePersonalAppDefinition({ ...definition, fields })).toThrow("cycle");
    expect(() =>
      parsePersonalAppDefinition({
        ...definition,
        fields: definition.fields.map((item) =>
          item.id === "estimate"
            ? { ...item, formula: { ...item.formula!, left: { fieldId: "work" } } }
            : item,
        ),
      }),
    ).toThrow("numeric field");
    expect(() =>
      parsePersonalAppDefinition({
        ...definition,
        views: [
          {
            ...definition.views[1],
            layout: { type: "chart", fieldId: "work", aggregate: "count" },
          },
        ],
      }),
    ).toThrow("Charts group");
  });
  it("requires compatible collection-local layout fields and portable relation targets", () => {
    const [tasks] = projectTrackerDefinition.collections!;
    const withCollection = (collection: unknown) => ({
      ...projectTrackerDefinition,
      collections: [collection],
    });
    expect(() => parsePersonalAppDefinition(withCollection({ ...tasks, id: "records" }))).toThrow(
      "Duplicate collection",
    );
    const field = tasks.fields.find((item) => item.type === "relation")!;
    for (const change of [
      { targetCollectionId: "missing" },
      { default: "d066f9de-2cfc-4614-bebb-3a4da3ec618f" },
    ]) {
      expect(() =>
        parsePersonalAppDefinition(
          withCollection({
            ...tasks,
            fields: tasks.fields.map((item) =>
              item.id === field.id ? { ...item, ...change } : item,
            ),
          }),
        ),
      ).toThrow(/relation/i);
    }
    expect(() =>
      parsePersonalAppDefinition(
        withCollection({
          ...tasks,
          views: [{ ...tasks.views[0], layout: { type: "calendar", fieldId: "status" } }],
        }),
      ),
    ).toThrow("calendar views need a date field");
  });

  it("uses the title and calendar or board field when a layout omits its display fields", () => {
    const [tasks] = projectTrackerDefinition.collections!;
    const [table, board, calendar] = tasks.views;
    const definition = parsePersonalAppDefinition({
      ...projectTrackerDefinition,
      collections: [
        { ...tasks, views: [table, { ...board, fields: [] }, { ...calendar, fields: undefined }] },
      ],
    });
    expect(definition.collections![0].views.map((view) => view.fields)).toEqual([
      table.fields,
      ["task", "status"],
      ["task", "due"],
    ]);
    expect(() =>
      parsePersonalAppDefinition({
        ...projectTrackerDefinition,
        views: [{ ...projectTrackerDefinition.views[0], fields: [] }],
      }),
    ).toThrow("A table view needs at least one field");
  });
  it("uses a calendar field only as a suggested date for a record reminder", () => {
    const action = {
      id: "return_alert",
      label: "Remind me",
      type: "reminder" as const,
      template: "Return {{item}}",
      dateFieldId: "deadline",
    };
    const definition = parsePersonalAppDefinition({ ...tracker, actions: [action] });
    expect(definition.actions).toEqual([action]);
    expect(renderPersonalAppReminder(action, { item: "Mug", deadline: "2027-01-03" })).toEqual({
      date: "2027-01-03",
      message: "Return Mug",
    });
    expect(renderPersonalAppReminder(action, { item: "Mug", deadline: null }).date).toBe("");
    expect(() =>
      parsePersonalAppDefinition({
        ...tracker,
        actions: [{ ...action, dateFieldId: "merchant" }],
      }),
    ).toThrow("needs a date field");
    expect(() =>
      parsePersonalAppDefinition({
        ...tracker,
        actions: [{ ...action, dueAt: 123 }],
      }),
    ).toThrow();
  });
  it("accepts the starter apps and rejects nonportable data and unknown actions", () => {
    for (const def of [
      tracker,
      lendingDeskDefinition,
      clientFollowUpsDefinition,
      projectTrackerDefinition,
    ])
      expect(parsePersonalAppDefinition(def)).toEqual(def);
    expect(() =>
      parsePersonalAppDefinition({ ...tracker, records: [{ merchant: "private" }] }),
    ).toThrow();
    expect(() =>
      parsePersonalAppDefinition({
        ...tracker,
        actions: [{ ...tracker.actions[0], type: "send" }],
      }),
    ).toThrow();
    expect(() =>
      parsePersonalAppDefinition({
        ...tracker,
        actions: [{ ...tracker.actions[0], template: "Hi {{unknown}}" }],
      }),
    ).toThrow(/Unknown field/);
  });
  it("keeps every accepted template within the portable file size limit", () => {
    const fields = Array.from({ length: 40 }, (_, i) => ({
      id: `field${i}`,
      label: `Field ${i}`,
      type: "text",
      default: "x".repeat(16000),
    }));
    expect(() =>
      parsePersonalAppDefinition({
        ...tracker,
        fields,
        views: [{ id: "list", name: "List", fields: ["field0"] }],
        actions: [],
      }),
    ).toThrow(/512 KB/);
  });
  it("binds a Gmail draft to record fields without exporting an account or recipient", () => {
    const action: PersonalAppGmailDraftAction = {
      id: "return_email",
      type: "gmail_draft",
      label: "Request a return",
      toFieldId: "merchant",
      subjectTemplate: "Return {{item}}",
      template: "I would like to return {{item}}, purchased on {{purchased}}.",
    };
    const definition = { ...tracker, actions: [action] };
    expect(parsePersonalAppDefinition(definition)).toEqual(definition);
    expect(
      renderPersonalAppGmailDraft(action, {
        merchant: " shop@example.org ",
        item: "Book\r\nset",
        purchased: null,
      }),
    ).toEqual({
      to: "shop@example.org",
      subject: "Return Book set",
      body: "I would like to return Book\r\nset, purchased on .",
    });
    expect(renderPersonalAppGmailDraft({ ...action, toFieldId: undefined }, {}).to).toBe("");
    for (const change of [
      { accountEmail: "owner@example.org" },
      { to: "hidden@example.org" },
      { toFieldId: "deadline" },
      { subjectTemplate: "Return {{missing}}" },
      { subjectTemplate: "Line one\nLine two" },
      { type: "gmail_send" },
    ]) {
      expect(() =>
        parsePersonalAppDefinition({ ...definition, actions: [{ ...action, ...change }] }),
      ).toThrow();
    }
  });
  it("validates required fields, calendar dates and enum options", () => {
    expect(validatePersonalAppValues(tracker, { item: "Book" })).toMatchObject({
      status: "Purchased",
      deadline: null,
    });
    expect(() =>
      validatePersonalAppValues(tracker, { item: "Book", deadline: "2026-02-31" }),
    ).toThrow(/Invalid date/);
    expect(() => validatePersonalAppValues(tracker, { item: "Book", status: "Other" })).toThrow(
      /Invalid enum/,
    );
    expect(() => validatePersonalAppValues(tracker, { merchant: "Shop" })).toThrow(/required/);
  });
  it("applies saved filters using calendar days and keeps unknown deadlines separate", () => {
    const rows = ["2026-02-02", null, "2026-02-01", "2026-02-03"].map((deadline, index) => ({
      id: String(index),
      revision: 1,
      values: validatePersonalAppValues(tracker, { item: "Book", deadline }),
    }));
    expect(
      selectPersonalAppRows(tracker.views[1], rows, new Date(2026, 1, 2)).map((row) => row.id),
    ).toEqual(["0", "3"]);
    expect(selectPersonalAppRows(tracker.views[2], rows).map((row) => row.id)).toEqual(["1"]);
  });
  it("renders only declared substitutions as plain text in a local draft", () => {
    const draft = renderPersonalAppDraft(tracker.actions[0], {
      item: "{{merchant}}",
      merchant: "Acme",
      purchased: null,
    });
    expect(draft).toContain("Hello Acme");
    expect(draft).toContain("return {{merchant}}");
  });
  it("rejects destructive revisions and permits additive fields with defaults", () => {
    expect(() =>
      assertCompatiblePersonalAppRevision(tracker, { ...tracker, fields: tracker.fields.slice(1) }),
    ).toThrow(/Removing/);
    const field = { id: "qty", label: "Quantity", type: "number" as const, required: true };
    expect(() =>
      assertCompatiblePersonalAppRevision(tracker, {
        ...tracker,
        fields: [...tracker.fields, field],
      }),
    ).toThrow(/default/);
    expect(() =>
      assertCompatiblePersonalAppRevision(tracker, {
        ...tracker,
        fields: [...tracker.fields, { ...field, default: 0 }],
      }),
    ).not.toThrow();
  });
});
