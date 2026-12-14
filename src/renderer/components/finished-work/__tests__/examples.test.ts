import { describe, expect, it } from "vitest";
import { emailText, researchText } from "../Correspondence";
import { examples } from "../examples";
import { splitBill } from "../samples/split-bill";
import { recordNight } from "../samples/door-log";

describe("finished work requests", () => {
  it("offers a reusable draft for each format without copying a fictional case", () => {
    expect(examples.map(({ id }) => id).sort()).toEqual([
      "automation",
      "document",
      "email",
      "presentation",
      "research",
      "software",
      "spreadsheet",
      "website",
    ]);
    for (const { draft } of examples) {
      expect(draft).not.toMatch(
        /Maré|€|Ondas|Filipa|Rita|linen|Saturday|Thursday|April|Leonor|workshop|courtyard|2027|18:30|€228/i,
      );
    }
    expect(examples.find((item) => item.id === "automation")?.draft).toContain("simulated");
    expect(examples.find((item) => item.id === "email")?.draft).toContain("unsent draft");
  });
});

describe("written examples", () => {
  it("supports the decision with attendance records, competing evidence and survey coverage", () => {
    const rows = [...researchText.matchAll(/- Week \d — (\d+) \/ (\d+)/g)];
    expect(rows).toHaveLength(8);
    const totals = (start: number) =>
      rows
        .slice(start, start + 4)
        .reduce(
          ([bookings, visits], row) => [bookings + Number(row[1]), visits + Number(row[2])],
          [0, 0],
        );
    expect(totals(0)).toEqual([42, 39]);
    expect(totals(4)).toEqual([46, 32]);
    expect(researchText).toContain("39 of 48 seats (81%)");
    expect(researchText).toContain("32 of 48 (67%)");
    expect(researchText).toContain("28 of 40 survey replies");
    expect(researchText).toContain("56 did not reply");
    const anchors = [...researchText.matchAll(/^## (.+)$/gm)].map(([, heading]) =>
      heading.toLowerCase().replaceAll(" ", "-"),
    );
    const links = [...researchText.matchAll(/\]\(#([a-z-]+)\)/g)];
    expect(links).toHaveLength(3);
    for (const [, anchor] of links) expect(anchors).toContain(anchor);
  });

  it("asks the supplier for a quote without granting authority to place an order", () => {
    expect(emailText).toMatch(/^Subject: .+\n\nHi Filipa,/);
    expect(emailText).toContain("€" + (4 * 36 + 3 * 28));
    expect(emailText).toContain("by noon on Thursday");
    expect(emailText).toContain("written confirmation before charging or shipping");
    expect(emailText).toMatch(/\nRita$/);
  });
});

describe("bill splitting example", () => {
  it("distributes the remainder in seat order, including a bill smaller than the group", () => {
    expect(splitBill("128.05", 3).shares).toEqual([4269, 4268, 4268]);
    expect(splitBill(" 0,02 ", 3).shares).toEqual([1, 1, 0]);
    expect(splitBill("12.1", 2).shares).toEqual([605, 605]);
    expect(splitBill("999999.99", 1).shares).toEqual([99999999]);
  });

  it("preserves every cent with a maximum one-cent difference for every group size", () => {
    for (let people = 1; people <= 12; people++) {
      for (let cents = 1; cents <= 200; cents++) {
        const { shares } = splitBill((cents / 100).toFixed(2), people);
        if (!shares) throw new Error("Missing shares");
        expect(shares).toHaveLength(people);
        expect(shares.reduce((a, b) => a + b)).toBe(cents);
        expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("rejects invalid entries without a result that could be mistaken for a valid split", () => {
    for (const text of [
      "",
      " ",
      "0",
      "-1",
      "1.235",
      "1,002",
      "2e1",
      "1,2.3",
      "1000000",
      "9".repeat(90),
    ]) {
      expect(splitBill(text, 3).error).toBeTruthy();
      expect(splitBill(text, 3).shares).toBeUndefined();
    }
    for (const count of [NaN, 0, 0.5, 13, Infinity])
      expect(splitBill("10", count).error).toBeTruthy();
  });
});

describe("door log dry run", () => {
  const report = { night: "2027-04-17", first: 36, second: null };
  const full = { ...report, second: 0 };
  it("fills the missing count once and ignores delayed partial reports", () => {
    const start = new Map();
    const waiting = recordNight(start, report);
    expect(start.size).toBe(0);
    expect(waiting.outcome).toBe("waiting");
    expect(recordNight(waiting.log, report).outcome).toBe("replay");
    const filed = recordNight(waiting.log, { ...full, first: null });
    expect(filed.outcome).toBe("filed");
    expect(filed.log.get(report.night)).toEqual(full);
    expect(waiting.log.get(report.night)).toEqual(report);
    for (const incoming of [report, full]) {
      const result = recordNight(filed.log, incoming);
      expect(result.outcome).toBe("replay");
      expect(result.log).toBe(filed.log);
    }
    const next = recordNight(filed.log, { ...full, night: "2028-04-17" });
    expect(next.log.size).toBe(2);
  });

  it("rejects impossible dates and counts and escalates conflicting corrections", () => {
    const { log } = recordNight(new Map(), report);
    const invalid = [37, -1, 2.5, NaN].map((second) => ({ ...report, second }));
    invalid.push({ ...full, night: "2027-02-29" });
    for (const incoming of invalid) {
      const result = recordNight(log, incoming);
      expect(result.outcome).toBe("invalid");
      expect(result.log).toBe(log);
    }
    const correction = recordNight(log, { ...full, first: 30 });
    expect(correction.outcome).toBe("conflict");
    expect(correction.log).toBe(log);
  });
});
