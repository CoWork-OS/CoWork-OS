import { describe, expect, it } from "vitest";
import {
  normalizeApprovalRentalCard,
  rentalCardAllowLabel,
  rentalCardNotes,
  rentalCardSummary,
  rentalCardTitle,
  rentalDuration,
  rentalStopAt,
  rentalUsd,
  type ApprovalRentalCard,
} from "../approval-rental-card";

const card: ApprovalRentalCard = {
  kind: "rent",
  name: "render-box",
  machine: "4 × RTX A6000",
  cloud: "Lambda",
  region: "Dallas, Texas",
  hourlyUsd: 4.36,
  estimateMinutes: 60,
  estimateUsd: 4.36,
  budgetUsd: 8.72,
  runsMs: 7_080_000,
  disk: "films",
  sshKey: "laptop",
  endsItself: false,
  reason: "A test frame took 40 s.",
};

describe("rental cards", () => {
  it("keeps every fact and survives a process boundary", () => {
    expect(normalizeApprovalRentalCard(JSON.parse(JSON.stringify(card)))).toEqual(card);
  });

  it("refuses a card without a price, a budget, a machine or a known kind", () => {
    for (const broken of [
      null,
      [],
      { ...card, kind: "buy" },
      { ...card, machine: " " },
      { ...card, hourlyUsd: "4" },
      { ...card, budgetUsd: Number.NaN },
      { ...card, budgetUsd: -1 },
    ]) {
      expect(normalizeApprovalRentalCard(broken)).toBeUndefined();
    }
  });

  it("cleans hidden characters out of names and shortens the agent's words", () => {
    const rightToLeft = String.fromCharCode(0x202e);
    const shown = normalizeApprovalRentalCard({
      ...card,
      name: `render${rightToLeft}-box\nsecond line`,
      reason: "x".repeat(900),
      endsItself: "yes",
    });
    expect(shown?.name).toBe("render-box second line");
    expect(shown?.reason?.length).toBe(400);
    // Anything but a clear yes keeps the warning.
    expect(shown?.endsItself).toBe(false);
  });

  it("says who ends the machine, and what the price leaves out", () => {
    expect(rentalCardNotes(card).join(" ")).toContain("keep CoWork OS open");
    expect(rentalCardNotes({ ...card, endsItself: true })[0]).toContain("Lambda ends it too");
    expect(rentalCardNotes(card)[1]).toContain("Tax");
    expect(rentalCardSummary(card)).toContain("estimate $4.36 for 1 h; budget $8.72");
  });

  it("names the button for what it does", () => {
    expect(rentalCardTitle(card)).toBe("Rent 4 × RTX A6000 at Lambda?");
    expect(rentalCardAllowLabel(card)).toBe("Rent for up to $8.72");
    const more: ApprovalRentalCard = { ...card, kind: "extend", stopsAt: 5 };
    expect(rentalCardTitle(more)).toBe("Raise the budget of render-box?");
    expect(rentalCardAllowLabel(more)).toBe("Raise to $8.72");
    expect(rentalStopAt(more, 100)).toBe(5);
    // The clock of a new machine starts with the answer.
    expect(rentalStopAt(card, 100)).toBe(7_080_100);
  });

  it("writes amounts and times", () => {
    expect([rentalUsd(4), rentalUsd(0.7525), rentalUsd(4.360000001)]).toEqual([
      "$4.00",
      "$0.7525",
      "$4.36",
    ]);
    expect([0, 45, 60, 200, 3060].map(rentalDuration)).toEqual([
      "0 min",
      "45 min",
      "1 h",
      "3 h 20 min",
      "2 d 3 h",
    ]);
  });
});
