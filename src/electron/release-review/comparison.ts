import type { ReleaseComparison, ReleaseCriteria } from "../../shared/release-review";
import { parseCsv } from "../browser/credentials/csv";
import { redactSecrets } from "../memory/sensitive-content";

interface OrderRow {
  key: string;
  amount: bigint;
  line: number;
}

/** Parse minor units without floating point or guessing the locale or currency. */
function minor(value: string, line: number) {
  const match = /^(-?)([0-9]{1,14})(?:\.([0-9]{1,2}))?$/.exec(value.trim());
  if (!match)
    throw new Error(
      "Row " +
        line +
        " needs a decimal amount with at most two places. Remove currency symbols and group separators.",
    );
  return (
    (BigInt(match[2]) * 100n + BigInt((match[3] || "").padEnd(2, "0"))) * (match[1] ? -1n : 1n)
  );
}

function amount(total: bigint, currency: ReleaseCriteria["currency"]) {
  const magnitude = total < 0n ? -total : total;
  const unit = { USD: "$", EUR: "€", GBP: "£", none: "" }[currency];
  return (
    (total < 0 ? "-" : "") +
    unit +
    String(magnitude / 100n) +
    "." +
    String(magnitude % 100n).padStart(2, "0")
  );
}

function rows(bytes: Buffer, criteria: ReleaseCriteria): OrderRow[] {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.includes("\u0000")) throw new Error("Use a UTF-8 CSV.");
  const [header, ...values] = parseCsv(text);
  if (!header?.length || !values.length)
    throw new Error("The CSV needs a header and at least one data row.");
  const fields = header.map((s) => s.trim().toLowerCase());
  if (new Set(fields).size !== fields.length)
    throw new Error("The header contains duplicate column names.");
  const key = fields.indexOf(criteria.keyColumn.trim().toLowerCase());
  const price = fields.indexOf(criteria.amountColumn.trim().toLowerCase());
  if (key < 0 || price < 0 || price === key)
    throw new Error("Choose two distinct columns that appear in both CSVs.");
  return values.map((fields, index) => {
    const line = index + 2;
    if (fields.length !== header.length)
      throw new Error("Unexpected number of columns on row " + line + ".");
    const id = fields[key];
    if (!id.trim() || id !== id.trim() || id.length > 256)
      throw new Error("Row " + line + " needs a stable, nonempty ID without extra spaces.");
    return { key: id, amount: minor(fields[price], line), line };
  });
}

function example(row: OrderRow) {
  return row.key.length > 36 || redactSecrets(row.key).count || /[\u0000-\u001f]/.test(row.key)
    ? "row " + row.line
    : row.key;
}

export function compareExports(
  source: Buffer,
  output: Buffer,
  criteria: ReleaseCriteria,
  context: Pick<ReleaseComparison, "at" | "head" | "input" | "output" | "binding">,
): ReleaseComparison {
  const result: ReleaseComparison = {
    ...context,
    sourceRows: 0,
    uniqueRows: 0,
    outputRows: 0,
    issues: [],
    passed: false,
    examples: [],
    actualTotal: "",
    expectedTotal: "",
    claim: "",
  };
  const report = (text: string) => {
    if (result.issues.length < 12) result.issues.push(text);
  };
  const money = (n: bigint) => amount(n, criteria.currency);
  try {
    const original = rows(source, criteria);
    result.sourceRows = original.length;
    const expected = new Map<string, OrderRow>();
    for (const row of original) if (!expected.has(row.key)) expected.set(row.key, row);
    const ordered = Array.from(expected.values());
    result.uniqueRows = ordered.length;
    result.examples = ordered.slice(0, 8).map(example);
    result.expectedTotal = money(ordered.reduce((t, r) => t + r.amount, 0n));
    const exported = rows(output, criteria);
    result.outputRows = exported.length;
    const seen = new Set<string>();
    let total = 0n;
    let wrongOrder = false;
    for (const [index, row] of exported.entries()) {
      total += row.amount;
      const first = expected.get(row.key);
      if (seen.has(row.key))
        report("Repeated ID " + example(row) + " on row " + row.line + " · " + money(row.amount));
      else if (!first) report("Unexpected ID " + example(row) + " on row " + row.line);
      else if (first.amount !== row.amount)
        report(
          "Amount changed for " +
            example(row) +
            " · expected " +
            money(first.amount) +
            ", got " +
            money(row.amount),
        );
      if (criteria.ordered && ordered[index]?.key !== row.key) wrongOrder = true;
      seen.add(row.key);
    }
    for (const row of ordered) if (!seen.has(row.key)) report("Missing ID " + example(row));
    result.actualTotal = money(total);
    if (wrongOrder) report("The export does not keep the original first-occurrence order.");
    if (result.expectedTotal !== result.actualTotal)
      report("Expected " + result.expectedTotal + " · got " + result.actualTotal);
    result.passed = !result.issues.length;
    if (result.passed)
      result.claim =
        "The checked export contains " +
        exported.length +
        " unique " +
        (exported.length === 1 ? "row" : "rows") +
        " totaling " +
        result.actualTotal +
        ". " +
        (criteria.ordered ? "Each ID appears once, in first-seen order." : "Each ID appears once.");
  } catch (error) {
    report(error instanceof Error ? error.message : "Could not check the files.");
  }
  return result;
}
