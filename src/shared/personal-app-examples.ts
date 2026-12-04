import type { PersonalAppDefinition } from "./personal-apps";

export const returnsTrackerDefinition: PersonalAppDefinition = {
  formatVersion: 1,
  name: "Returns tracker",
  description: "Track return windows and draft requests from your receipts.",
  fields: [
    { id: "item", label: "Item", type: "text", required: true },
    { id: "merchant", label: "Merchant", type: "text" },
    { id: "purchased", label: "Purchase date", type: "date" },
    { id: "deadline", label: "Return by", type: "date" },
    {
      id: "status",
      label: "Status",
      type: "enum",
      options: ["Purchased", "Return requested", "Refunded"],
      default: "Purchased",
    },
  ],
  views: [
    {
      id: "all",
      name: "All purchases",
      fields: ["item", "merchant", "purchased", "deadline", "status"],
    },
    {
      id: "eligible",
      name: "Within return window",
      fields: ["item", "merchant", "deadline"],
      filters: [
        { fieldId: "deadline", op: "onOrAfterToday" },
        { fieldId: "status", op: "equals", value: "Purchased" },
      ],
      sort: { fieldId: "deadline", direction: "asc" },
    },
    {
      id: "unknown",
      name: "Unknown deadline",
      fields: ["item", "merchant", "purchased"],
      filters: [{ fieldId: "deadline", op: "isEmpty" }],
    },
  ],
  actions: [
    {
      id: "request",
      label: "Draft return request",
      type: "local_draft",
      template:
        "Hello {{merchant}},\n\nI would like to return {{item}}, purchased on {{purchased}}. Could you share the next steps?",
    },
  ],
};

export const lendingDeskDefinition: PersonalAppDefinition = {
  formatVersion: 1,
  name: "Equipment lending desk",
  description: "Track equipment loans and prepare reminders.",
  fields: [
    { id: "equipment", label: "Equipment", type: "text", required: true },
    { id: "borrower", label: "Borrower", type: "text" },
    { id: "due", label: "Due date", type: "date" },
    {
      id: "status",
      label: "Status",
      type: "enum",
      options: ["Available", "On loan"],
      default: "Available",
    },
  ],
  views: [
    { id: "inventory", name: "Inventory", fields: ["equipment", "borrower", "due", "status"] },
    {
      id: "overdue",
      name: "Overdue loans",
      fields: ["equipment", "borrower", "due"],
      filters: [
        { fieldId: "status", op: "equals", value: "On loan" },
        { fieldId: "due", op: "beforeToday" },
      ],
      summary: { op: "count" },
    },
  ],
  actions: [
    {
      id: "reminder",
      label: "Draft reminder",
      type: "local_draft",
      template:
        "Hi {{borrower}}, could you confirm when you can return {{equipment}}? It was due on {{due}}.",
    },
    {
      id: "loan_due_alert",
      label: "Remind me about this loan",
      type: "reminder",
      dateFieldId: "due",
      template: "Follow up with {{borrower}} about returning {{equipment}}.",
    },
  ],
};

export const clientFollowUpsDefinition: PersonalAppDefinition = {
  formatVersion: 1,
  name: "Client follow-ups",
  description: "Track the next step for each client and prepare a follow-up in Gmail.",
  fields: [
    { id: "client", label: "Client", type: "text", required: true },
    { id: "contact", label: "Contact email", type: "text" },
    { id: "next_step", label: "Next step", type: "text" },
    { id: "follow_up", label: "Follow-up date", type: "date" },
    {
      id: "status",
      label: "Status",
      type: "enum",
      options: ["Open", "Waiting for reply", "Closed"],
      default: "Open",
    },
  ],
  views: [
    { id: "all", name: "All clients", fields: ["client", "next_step", "follow_up", "status"] },
    {
      id: "open",
      name: "Open follow-ups",
      fields: ["client", "next_step", "follow_up"],
      filters: [{ fieldId: "status", op: "equals", value: "Open" }],
      sort: { fieldId: "follow_up", direction: "asc" },
      summary: { op: "count" },
    },
  ],
  actions: [
    {
      id: "follow_up_email",
      type: "gmail_draft",
      label: "Draft follow-up in Gmail",
      toFieldId: "contact",
      subjectTemplate: "Following up with {{client}}",
      template:
        "Hello,\n\nI wanted to follow up on our next step together.\n\n{{next_step}}\n\nDoes that still work for you?",
    },
  ],
};

export const projectTrackerDefinition: PersonalAppDefinition = {
  formatVersion: 1,
  name: "Project tracker",
  description:
    "Link tasks to projects, move them through a board, and see due dates on a calendar.",
  collectionName: "Projects",
  fields: [
    { id: "project", label: "Project name", type: "text", required: true },
    { id: "owner", label: "Owner", type: "text" },
  ],
  views: [{ id: "projects", name: "All projects", fields: ["project", "owner"] }],
  actions: [],
  collections: [
    {
      id: "tasks",
      name: "Tasks",
      fields: [
        { id: "task", label: "Task", type: "text", required: true },
        { id: "project", label: "Project", type: "relation", targetCollectionId: "records" },
        {
          id: "status",
          label: "Status",
          type: "enum",
          options: ["To do", "In progress", "Done"],
          default: "To do",
        },
        { id: "due", label: "Due date", type: "date" },
      ],
      views: [
        { id: "table", name: "All tasks", fields: ["task", "project", "status", "due"] },
        {
          id: "board",
          name: "Task board",
          fields: ["task", "status"],
          layout: { type: "board", fieldId: "status" },
        },
        {
          id: "calendar",
          name: "Due dates",
          fields: ["task", "due"],
          layout: { type: "calendar", fieldId: "due" },
          sort: { fieldId: "due", direction: "asc" },
        },
      ],
      actions: [],
    },
  ],
};

export const workEstimatesDefinition: PersonalAppDefinition = {
  formatVersion: 1,
  name: "Work estimates",
  description:
    "Estimate labor costs, compare totals by status, and keep supporting files with each record.",
  fields: [
    { id: "work", label: "Work item", type: "text", required: true },
    {
      id: "status",
      label: "Status",
      type: "enum",
      options: ["Proposed", "Approved", "Complete"],
      default: "Proposed",
    },
    { id: "hours", label: "Hours", type: "number" },
    { id: "rate", label: "Hourly rate", type: "number" },
    {
      id: "estimate",
      label: "Labor estimate",
      type: "formula",
      formula: { op: "multiply", left: { fieldId: "hours" }, right: { fieldId: "rate" } },
    },
  ],
  views: [
    { id: "all", name: "All estimates", fields: ["work", "status", "hours", "rate", "estimate"] },
    {
      id: "cost",
      name: "Cost by status",
      fields: ["work", "status", "estimate"],
      layout: { type: "chart", fieldId: "status", aggregate: "sum", valueFieldId: "estimate" },
    },
    {
      id: "volume",
      name: "Work by status",
      fields: ["work", "status"],
      layout: { type: "chart", fieldId: "status", aggregate: "count" },
    },
  ],
  actions: [],
};
