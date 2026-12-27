import { describe, expect, it } from "vitest";
import { translate } from "../../../i18n/catalog";
import type { MailboxQueuedAction } from "../../../../shared/mailbox";
import {
  DEFAULT_INBOX_LIST_FILTERS,
  INBOX_TRIAGE_TAB_OPTIONS,
  activeFilterCount,
  activeFilterLabels,
  buildThreadListInput,
  emptyTriageMessage,
  filterButtonTitle,
  formatTriageCount,
  moveTriageCount,
  nextSnoozeTime,
  pendingSnoozeForThread,
  triageTabsApply,
  type InboxListQueryState,
} from "../inbox-triage";

const baseState: InboxListQueryState = {
  ...DEFAULT_INBOX_LIST_FILTERS,
  query: "",
  mailboxView: "inbox",
  triageTab: "primary",
  unreadOnly: false,
  sort: "recent",
};

function snooze(overrides: Partial<MailboxQueuedAction> = {}): MailboxQueuedAction {
  return {
    id: "action-1",
    threadId: "thread-1",
    type: "snooze",
    status: "queued",
    payload: {},
    attempts: 0,
    nextAttemptAt: 2_000,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

describe("triage tabs", () => {
  it("offers Primary, Later and Archived in that order", () => {
    expect(INBOX_TRIAGE_TAB_OPTIONS.map((option) => translate("en", option.labelKey))).toEqual([
      "Primary",
      "Later",
      "Archived",
    ]);
  });

  it("resolves the tab labels and descriptions in Spanish", () => {
    expect(INBOX_TRIAGE_TAB_OPTIONS.map((option) => translate("es-ES", option.labelKey))).toEqual([
      "Principal",
      "Más tarde",
      "Archivados",
    ]);
    expect(
      INBOX_TRIAGE_TAB_OPTIONS.map((option) => translate("es-ES", option.descriptionKey)),
    ).toEqual([
      "Correo que aún necesita tu atención",
      "Correo pospuesto; vuelve a Principal cuando termina la posposición",
      "Correo que archivaste o marcaste como hecho; una respuesta nueva lo recupera",
    ]);
  });

  it("apply to the Inbox only", () => {
    expect(triageTabsApply("inbox")).toBe(true);
    expect(triageTabsApply("sent")).toBe(false);
    expect(triageTabsApply("all")).toBe(false);
  });

  it("caps the shown count", () => {
    expect(formatTriageCount(0)).toBe("0");
    expect(formatTriageCount(-3)).toBe("0");
    expect(formatTriageCount(42)).toBe("42");
    expect(formatTriageCount(1000)).toBe("999+");
    expect(formatTriageCount(Number.NaN)).toBe("0");
  });

  it("moves one thread between tab counts without going below zero", () => {
    const counts = { primary: 3, later: 0, archived: 1 };
    expect(moveTriageCount(counts, "primary", "later")).toEqual({
      primary: 2,
      later: 1,
      archived: 1,
    });
    expect(moveTriageCount(counts, "later", "primary")).toEqual({
      primary: 4,
      later: 0,
      archived: 1,
    });
    expect(moveTriageCount(counts, "archived", "archived")).toBe(counts);
  });

  it("explains an empty Later and Archived tab", () => {
    expect(emptyTriageMessage("en", "later").title).toBe("Nothing snoozed");
    expect(emptyTriageMessage("en", "archived").title).toBe("Nothing archived");
    expect(emptyTriageMessage("en", "primary").title).toBe("You're all caught up");
  });

  it("explains the empty tabs in Spanish", () => {
    expect(emptyTriageMessage("es-ES", "later")).toEqual({
      title: "Nada pospuesto",
      text: "Pospón un mensaje para dejarlo para mañana por la mañana.",
    });
    expect(emptyTriageMessage("es-ES", "archived")).toEqual({
      title: "Nada archivado",
      text: "Los mensajes que archivas o marcas como hechos aparecen aquí.",
    });
    expect(emptyTriageMessage("es-ES", "primary")).toEqual({
      title: "Estás al día",
      text: "Aún no hay hilos. Sincroniza para traer correo nuevo.",
    });
  });
});

describe("buildThreadListInput", () => {
  it("sends the tab and leaves every narrowing filter off by default", () => {
    expect(buildThreadListInput(baseState)).toEqual({
      accountId: undefined,
      query: "",
      category: "all",
      domainCategory: "all",
      mailboxView: "inbox",
      triageTab: "primary",
      unreadOnly: undefined,
      needsReply: undefined,
      hasSuggestedProposal: undefined,
      hasOpenCommitment: undefined,
      sortBy: "recent",
      limit: 40,
    });
  });

  it("maps Unread only and each focus filter, and they combine", () => {
    expect(buildThreadListInput({ ...baseState, unreadOnly: true }).unreadOnly).toBe(true);
    const needsReply = buildThreadListInput({
      ...baseState,
      unreadOnly: true,
      focus: "needsReply",
    });
    expect(needsReply).toMatchObject({ unreadOnly: true, needsReply: true });
    expect(buildThreadListInput({ ...baseState, focus: "queue" }).hasSuggestedProposal).toBe(true);
    expect(buildThreadListInput({ ...baseState, focus: "commitments" }).hasOpenCommitment).toBe(
      true,
    );
  });

  it("drops the tab outside the Inbox", () => {
    expect(
      buildThreadListInput({ ...baseState, mailboxView: "sent", triageTab: "later" }).triageTab,
    ).toBeUndefined();
    expect(
      buildThreadListInput({ ...baseState, mailboxView: "inbox", triageTab: "archived" }).triageTab,
    ).toBe("archived");
  });

  it("passes category, topic, sort and account through", () => {
    expect(
      buildThreadListInput({
        ...baseState,
        accountId: "gmail:me@example.com",
        category: "calendar",
        domain: "travel",
        sort: "priority",
      }),
    ).toMatchObject({
      accountId: "gmail:me@example.com",
      category: "calendar",
      domainCategory: "travel",
      sortBy: "priority",
    });
  });
});

describe("Filter state", () => {
  it("counts nothing when no filter narrows the list", () => {
    expect(activeFilterCount(DEFAULT_INBOX_LIST_FILTERS)).toBe(0);
    expect(filterButtonTitle("en", DEFAULT_INBOX_LIST_FILTERS)).toBe("Filter, sort and layout");
  });

  it("names each active filter, in menu order", () => {
    const filters = { category: "promotions", focus: "commitments", domain: "work" } as const;
    expect(activeFilterLabels("en", filters)).toEqual(["Promo", "Open commitments", "Work"]);
    expect(activeFilterCount(filters)).toBe(3);
    expect(filterButtonTitle("en", filters)).toBe("Filter: Promo, Open commitments, Work");
  });

  it("names the active filters in Spanish, with the label list as a parameter", () => {
    const filters = { category: "promotions", focus: "commitments", domain: "work" } as const;
    expect(activeFilterLabels("es-ES", filters)).toEqual([
      "Promos",
      "Compromisos abiertos",
      "Trabajo",
    ]);
    expect(filterButtonTitle("es-ES", filters)).toBe(
      "Filtro: Promos, Compromisos abiertos, Trabajo",
    );
    expect(filterButtonTitle("es-ES", DEFAULT_INBOX_LIST_FILTERS)).toBe(
      "Filtrar, ordenar y diseño",
    );
  });

  it("treats the focus filters the panel used to show as pills as filters", () => {
    for (const focus of ["needsReply", "queue", "commitments"] as const) {
      expect(activeFilterCount({ ...DEFAULT_INBOX_LIST_FILTERS, focus })).toBe(1);
    }
  });
});

describe("pendingSnoozeForThread", () => {
  it("finds the queued snooze that is still in the future", () => {
    expect(pendingSnoozeForThread([snooze()], "thread-1", 1_000)?.id).toBe("action-1");
  });

  it("ignores ended, undone, other-thread and other-type actions", () => {
    const now = 1_000;
    expect(pendingSnoozeForThread([snooze({ nextAttemptAt: 900 })], "thread-1", now)).toBeNull();
    expect(pendingSnoozeForThread([snooze({ status: "cancelled" })], "thread-1", now)).toBeNull();
    expect(pendingSnoozeForThread([snooze({ threadId: "other" })], "thread-1", now)).toBeNull();
    expect(pendingSnoozeForThread([snooze({ type: "waiting_on" })], "thread-1", now)).toBeNull();
  });

  it("picks the latest snooze when there are several", () => {
    const actions = [
      snooze({ id: "a", nextAttemptAt: 5_000 }),
      snooze({ id: "b", nextAttemptAt: 9_000 }),
    ];
    expect(pendingSnoozeForThread(actions, "thread-1", 1_000)?.id).toBe("b");
  });
});

describe("nextSnoozeTime", () => {
  it("is 9:00 local time the next day", () => {
    const now = new Date(2026, 11, 1, 22, 30);
    const until = new Date(nextSnoozeTime(now));
    expect([until.getFullYear(), until.getMonth(), until.getDate()]).toEqual([2026, 11, 2]);
    expect([until.getHours(), until.getMinutes(), until.getSeconds()]).toEqual([9, 0, 0]);
  });

  it("rolls over the end of a month", () => {
    const until = new Date(nextSnoozeTime(new Date(2026, 0, 31, 8, 0)));
    expect([until.getMonth(), until.getDate(), until.getHours()]).toEqual([1, 1, 9]);
  });
});
