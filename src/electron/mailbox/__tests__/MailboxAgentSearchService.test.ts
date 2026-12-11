import { describe, expect, it } from "vitest";
import { planMailboxSearchQuery } from "../MailboxAgentSearchService";

describe("MailboxAgentSearchService query planner", () => {
  it("expands financial due-date questions across statement/payment wording", () => {
    const plan = planMailboxSearchQuery(
      "when do I need to make a payment to QNB bank for my credit card",
    );

    expect(plan.entities).toContain("QNB");
    expect(plan.wantsFinancialEvidence).toBe(true);
    expect(plan.wantsDueDate).toBe(true);
    expect(plan.expandedTokens).toEqual(
      expect.arrayContaining([
        "qnb",
        "payment",
        "credit",
        "card",
        "odeme",
        "ekstre",
        "hesap",
        "kredi",
        "karti",
      ]),
    );
    expect(plan.providerQueries.join("\n")).toContain("kredi karti odeme tarihi");
  });

  it("keeps follow-up search prompts broad without adding destructive action intent", () => {
    const plan = planMailboxSearchQuery(
      "find people who haven't replied after 24 hours and draft follow-ups",
    );

    expect(plan.tokens).toEqual(
      expect.arrayContaining(["people", "replied", "24", "hours", "draft", "follow"]),
    );
    expect(plan.wantsFinancialEvidence).toBe(false);
    expect(plan.providerQueries[0]).toContain("find people");
  });
});

describe("MailboxAgentSearchService non-Latin queries", () => {
  it("keeps Cyrillic and CJK terms in the FTS query (RECALL-9)", () => {
    const plan = planMailboxSearchQuery("счет за август 請求書");
    expect(plan.tokens).toEqual(expect.arrayContaining(["счет", "август", "請求書"]));
    expect(plan.ftsQuery).toContain('"счет"');
    expect(plan.ftsQuery).toContain('"請求書"');
  });

  it("still folds Turkish accents to the indexed form", () => {
    const plan = planMailboxSearchQuery("ödeme tarihi");
    expect(plan.tokens).toContain("odeme");
  });

  it("folds dotless ı for ranking but keeps it in the FTS query", () => {
    const plan = planMailboxSearchQuery("çalışan ığdır");
    expect(plan.tokens).toEqual(["calisan", "igdir"]);
    expect(planMailboxSearchQuery("Çalışan IĞDIR").tokens).toEqual(plan.tokens);
    // FTS5 unicode61 indexes "çalışan" as "calısan", so the MATCH term keeps ı.
    expect(plan.ftsQuery).toBe('"calısan" OR "ıgdır"');
  });
});
