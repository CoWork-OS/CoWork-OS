import { describe, expect, it } from "vitest";
import { DEFAULT_RELEASE_CRITERIA, type ReleaseCriteria } from "../../../shared/release-review";
import { compareExports } from "../comparison";

const source = "id,amount\n2,36.00\n4,36\n2,200\n1,36.0\n";
const csv = (output: string, input = source, overrides: Partial<ReleaseCriteria> = {}) =>
  compareExports(
    Buffer.from(input),
    Buffer.from(output),
    {
      ...DEFAULT_RELEASE_CRITERIA,
      ...overrides,
    },
    { at: 1, head: "head", input: "source", output: "export", binding: "check" },
  );
describe("release file evidence", () => {
  it("uses the first row for an ID, checks all values and only then creates a claim", () => {
    expect(csv("id,amount\n2,36\n4,36\n1,36")).toMatchObject({
      passed: true,
      actualTotal: "$108.00",
      uniqueRows: 3,
      sourceRows: 4,
      outputRows: 3,
      examples: ["2", "4", "1"],
      claim:
        "The checked export contains 3 unique rows totaling $108.00. Each ID appears once, in first-seen order.",
    });
  });
  it("explains an extra row and its amount", () => {
    const result = csv("id,amount\n2,36\n4,36\n2,36\n1,36");
    expect(result.claim).toEqual("");
    expect(result.issues).toContain("Repeated ID 2 on row 4 · $36.00");
    expect(result.actualTotal).toEqual("$144.00");
  });
  it("rejects offsetting errors with the correct total", () => {
    const result = csv("id,amount\n2,37\n4,35\n1,36");
    expect(result.expectedTotal).toEqual(result.actualTotal);
    expect(result.passed).toBe(false);
    expect(result.issues).toHaveLength(2);
  });
  it("accepts a different order only when explicitly selected", () => {
    const output = "id,amount\n1,36\n2,36\n4,36";
    expect(csv(output).passed).toBe(false);
    expect(csv(output, source, { ordered: false })).toMatchObject({
      passed: true,
      claim: expect.not.stringContaining("order"),
    });
  });
  it("uses exact decimals for signed amounts, large values, BOM, quoted IDs and any two named columns", () => {
    const data =
      '\ufefftotal,order,other\r\n99999999999999.99,"A,B","ignored"\r\n-99999999999999.98,C,ok\r\n';
    expect(
      csv(data, data, { amountColumn: "Total", keyColumn: "ORDER", currency: "EUR" }),
    ).toMatchObject({ passed: true, actualTotal: "€0.01", examples: ["A,B", "C"] });
  });
  it.each([
    "id,amount\n2,36.001",
    "id,amount\n2,NaN",
    "id,amount\n2,$36",
    "id,amount\n2,3e1",
    "id,id\n2,36",
    "id,amount\n,36",
    "id,amount\n2 ,36",
    "id,amount\n2,36,foo",
    "id,amount\n2,\u0000",
    "id,amount",
    'id,amount\n2,"36',
  ])("rejects malformed or ambiguous values %#", (data) => {
    const report = csv(data, data);
    expect(report.passed).toBe(false);
    expect(report.claim).toEqual("");
    expect(report.issues.length).toBeGreaterThan(0);
  });
  it("reports ID replacements even when the row count is unchanged", () => {
    const result = csv("id,amount\n2,36\n8,36\n1,36");
    expect(result.issues.join(" ")).toMatch(/Unexpected ID 8.*Missing ID 4/);
  });
  it("bounds potentially noisy result details", () => {
    const out = "id,amount\n" + "2,36\n".repeat(150);
    expect(csv(out).issues).toHaveLength(12);
  });
});
