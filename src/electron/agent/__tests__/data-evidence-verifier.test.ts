import { describe, expect, it } from "vitest";
import { CsvReportEvidenceVerifier } from "../data-evidence-verifier";

const sourceCsv = [
  "order_id,region,amount,units",
  "A101,Lisbon,10.00,2",
  "A102,Lisbon,5.00,1",
  "A103,Porto,7.50,3",
].join("\n");

function createVerifier(content = sourceCsv, truncated = false) {
  const verifier = new CsvReportEvidenceVerifier("/workspace");
  verifier.recordRead("orders.csv", content, truncated);
  return verifier;
}

describe("CsvReportEvidenceVerifier", () => {
  it("checks duplicate groups even for a report without numeric claims", () => {
    const verifier = createVerifier();
    const issues = verifier.validateMarkdownWrite({
      filePath: "summary.md",
      content: "| Region | Notes |\n|---|---|\n| Lisbon | high |\n| LISBON | low |",
      requestText: "Summarize orders.csv.",
    });
    expect(issues.join(" ")).toContain("more than once");
  });

  it("preserves currency precision, quote padding and refreshes the summary on reread", () => {
    const verifier = createVerifier(
      'region,amount,units\r"North"  ,"USD 1,004.1200" ,2\rNorth,€-4.1,1\r',
    );
    const request = "Summarize orders.csv";
    expect(verifier.getEvidenceSummary(request)).toContain("sum(amount)=1000.0200");
    expect(verifier.getEvidenceSummary(request)).toContain("North (2 rows, amount=1000.0200");
    verifier.recordRead("orders.csv", "region,amount\nSouth,2.50", false);
    expect(verifier.getEvidenceSummary(request)).toContain("South (1 rows, amount=2.50)");
    expect(verifier.getEvidenceSummary(request)).not.toContain("North");
  });

  it("treats multiple spellings of a requested group as one value", () => {
    const verifier = createVerifier("region,amount\nNew-York,7\nnew york,5\nLondon,8");
    expect(
      verifier
        .validateMarkdownWrite({
          filePath: "summary.md",
          content: "Total amount: 20",
          requestText: "Summarize orders.csv for New York.",
        })
        .join(" "),
    ).toContain("total amount is 12");
  });

  it("accepts the explicit currency in an invoice amount_eur source header", () => {
    const verifier = new CsvReportEvidenceVerifier("/workspace");
    verifier.recordRead(
      "invoices.csv",
      [
        "invoice_id,vendor,category,amount_eur,status,due_date",
        "INV-1001,Northwind Studio,Design,1200.00,Paid,2026-10-01",
        "INV-1002,Harbor Hosting,Infrastructure,89.50,Paid,2026-10-05",
        "INV-1003,Northwind Studio,Design,450.00,Unpaid,2026-10-15",
        "INV-1004,Maple Consulting,Consulting,875.25,Unpaid,2026-10-21",
        "INV-1005,Harbor Hosting,Infrastructure,89.50,Unpaid,2026-10-30",
        "INV-1006,Maple Consulting,Consulting,125.00,Paid,2026-10-10",
      ].join("\n"),
      false,
    );

    expect(
      verifier.validateMarkdownWrite({
        filePath: "invoice-summary.md",
        requestText: "Read invoices.csv and create an invoice summary.",
        content: "# Invoice summary\nInvoice count: 6. Total invoiced: €2,829.25.",
      }),
    ).toEqual([]);
  });

  it.each([
    ["USD_amount", "$"],
    ["amount (GBP)", "£"],
    ["total_EUR_amount", "€"],
    ["amount-euros", "€"],
  ])("recognizes a separated currency token in the source header: %s", (header, symbol) => {
    const verifier = createVerifier(`order_id,${header}\nA101,10.00`);

    expect(
      verifier.validateMarkdownWrite({
        filePath: "orders-summary.md",
        requestText: "Summarize orders.csv.",
        content: `Total amount: ${symbol}10.00.`,
      }),
    ).toEqual([]);
  });

  it.each(["amount", "amount_european", "measurement"])(
    "keeps amounts currency-unspecified without an explicit currency token: %s",
    (header) => {
      const verifier = createVerifier(`order_id,${header}\nA101,10.00`);

      expect(
        verifier.validateMarkdownWrite({
          filePath: "orders-summary.md",
          requestText: "Summarize orders.csv.",
          content: "Total amount: €10.00.",
        }),
      ).toEqual([
        "The source and request do not specify a currency. Remove currency symbols, codes, and names; label amounts as currency unspecified.",
      ]);
    },
  );

  it("blocks unsupported facts and permits an advice heading", () => {
    const verifier = createVerifier();
    const issues = verifier.validateMarkdownWrite({
      filePath: "daily-orders-summary.md",
      requestText: "Read orders.csv and create daily-orders-summary.md.",
      content: [
        "# Daily Orders Summary",
        "| Day | Total Revenue | Value |",
        "| Day 1 | €33.00 |",
        "Porto has lower margins.",
        "## Recommendations",
      ].join("\n"),
    });

    expect(issues).toHaveLength(4);
    expect(issues.join("\n")).toContain("no date column");
    expect(issues.join("\n")).toContain("do not specify a currency");
    expect(issues.join("\n")).toContain("generic amount field");
    expect(issues.join("\n")).toContain("no cost or profit fields");
  });

  it("allows a source-bound aggregate that discloses missing date and currency fields", () => {
    const verifier = createVerifier();
    const issues = verifier.validateMarkdownWrite({
      filePath: "daily-orders-summary.md",
      requestText: "Read orders.csv and create daily-orders-summary.md.",
      content: [
        "# Daily Orders Summary",
        "Total amount: 22.50 (currency unspecified).",
        "The source has no date column, so daily grouping is unavailable.",
        "The aggregate includes 3 orders and 6 units.",
      ].join("\n"),
    });

    expect(issues).toEqual([]);
  });

  it("provides deterministic totals and missing-value groups after a complete source read", () => {
    const verifier = createVerifier(
      [
        "order_id,region,amount,units",
        "A101,Lisbon,10.00,2",
        "A102,Lisbon,5.00,1",
        "A103,Porto,7.50,3",
        "A104,Porto,3.00,2",
        "A105,,7.50,5",
      ].join("\n"),
    );
    const summary = verifier.getEvidenceSummary("Read orders.csv and summarize it.");

    expect(summary).toContain("5 data rows; sum(amount)=33.00; sum(units)=13");
    expect(summary).toContain("Lisbon (2 rows, amount=15.00, units=3)");
    expect(summary).toContain("Porto (2 rows, amount=10.50, units=5)");
    expect(summary).toContain("Unspecified (1 rows, amount=7.50, units=5)");
  });

  it("does not infer daily grouping from a daily filename alone", () => {
    const verifier = createVerifier();
    const issues = verifier.validateMarkdownWrite({
      filePath: "daily-orders-summary.md",
      requestText: "Read orders.csv and create daily-orders-summary.md.",
      content: [
        "# Regional Orders Summary",
        "| Region | Total Amount | Units Sold | Order Count |",
        "| --- | ---: | ---: | ---: |",
        "| Lisbon | 15.00 | 3 | 2 |",
        "| Porto | 7.50 | 3 | 1 |",
        "- Total Amount: 22.50",
        "- Total Units Sold: 6",
        "- Total Orders: 3",
      ].join("\n"),
    });

    expect(issues).toEqual([]);
  });

  it("allows a correct overall count when the requested daily breakdown is unavailable", () => {
    const verifier = createVerifier();
    const issues = verifier.validateMarkdownWrite({
      filePath: "daily-orders-summary.md",
      requestText: "Create a daily summary from orders.csv.",
      content: "# Orders Summary\n- Total Orders: 3",
    });

    expect(issues).toEqual([]);
  });

  it("blocks incorrect source totals and grouped metrics before the report is written", () => {
    const verifier = createVerifier(
      [
        "order_id,region,amount,units",
        "A101,Lisbon,10.00,2",
        "A102,Lisbon,5.00,1",
        "A103,Porto,7.50,3",
        "A104,Porto,3.00,2",
        "A105,,7.50,5",
      ].join("\n"),
    );
    const issues = verifier.validateMarkdownWrite({
      filePath: "orders-summary.md",
      requestText: "Summarize orders.csv by region.",
      content: [
        "# Orders Summary",
        "- Total Orders: 5",
        "- Combined Amount: 33.00",
        "- Total Units: 13",
        "| Region | Orders | Amount | Units |",
        "| --- | ---: | ---: | ---: |",
        "| Lisbon | 3 | 20.00 | 8 |",
        "| Porto | 1 | 10.00 | 3 |",
        "| Unspecified | 1 | 3.00 | 2 |",
      ].join("\n"),
    });

    expect(issues).toHaveLength(8);
    expect(issues.join("\n")).toContain("Lisbon has 2 source rows");
    expect(issues.join("\n")).toContain("Lisbon amount totals 15");
    expect(issues.join("\n")).toContain("Lisbon units total 3");
    expect(issues.join("\n")).toContain("Porto has 2 source rows");
    expect(issues.join("\n")).toContain("Porto amount totals 10.5");
    expect(issues.join("\n")).toContain("Porto units total 5");
    expect(issues.join("\n")).toContain("Unspecified amount totals 7.5");
    expect(issues.join("\n")).toContain("Unspecified units total 5");
  });

  it("allows correct regional metrics and quoted CSV fields containing commas", () => {
    const verifier = createVerifier(
      [
        "order_id,region,amount,units",
        'A101,"New York, NY",1,2',
        'A102,"New York, NY",2,1',
        "A103,Porto,3,4",
      ].join("\n"),
    );
    const issues = verifier.validateMarkdownWrite({
      filePath: "orders-summary.md",
      requestText: "Summarize orders.csv by region.",
      content: [
        "# Orders Summary",
        "- Total Orders: 3",
        "- Combined Amount: 6",
        "- Total Units: 7",
        "| Region | Orders | Amount | Units |",
        "| --- | ---: | ---: | ---: |",
        "| New York, NY | 2 | 3 | 3 |",
        "| Porto | 1 | 3 | 4 |",
      ].join("\n"),
    });

    expect(issues).toEqual([]);
  });

  it("accepts common total-column headings and a descriptive missing-group label", () => {
    const verifier = createVerifier(
      [
        "order_id,region,amount,units",
        "A101,Lisbon,10.00,2",
        "A102,Lisbon,5.00,1",
        "A103,Porto,7.50,3",
        "A104,Porto,3.00,2",
        "A105,,7.50,5",
      ].join("\n"),
    );
    const issues = verifier.validateMarkdownWrite({
      filePath: "daily-orders-summary.md",
      requestText: "Create an order summary by region from orders.csv.",
      content: [
        "# Daily Orders Summary",
        "| Region | Total Amount | Units Sold | Order Count |",
        "| --- | ---: | ---: | ---: |",
        "| Lisbon | 15.00 | 3 | 2 |",
        "| Porto | 10.50 | 5 | 2 |",
        "| (No region specified) | 7.50 | 5 | 1 |",
        "| Total | 33.00 | 13 | 5 |",
        "- Grand Total Amount: 33.00",
        "- Total Units Sold: 13",
        "- Total Orders: 5",
      ].join("\n"),
    });

    expect(issues).toEqual([]);
  });

  it("blocks an incorrect aggregate row in a regional table", () => {
    const verifier = createVerifier(
      [
        "order_id,region,amount,units",
        "A101,Lisbon,10.00,2",
        "A102,Lisbon,5.00,1",
        "A103,Porto,7.50,3",
        "A104,Porto,3.00,2",
        "A105,,7.50,5",
      ].join("\n"),
    );
    const issues = verifier.validateMarkdownWrite({
      filePath: "orders-summary.md",
      requestText: "Create a regional order summary from orders.csv.",
      content: [
        "| Region | Total Amount | Units Sold | Order Count |",
        "| --- | ---: | ---: | ---: |",
        "| Lisbon | 15.00 | 3 | 2 |",
        "| Porto | 10.50 | 5 | 2 |",
        "| Unspecified | 7.50 | 5 | 1 |",
        "| Total | 30.00 | 13 | 5 |",
      ].join("\n"),
    });

    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain("The total row amount is 33");
  });

  it.each([
    [
      "Use only write_file to report on orders.csv.",
      "Total amount: 99",
      "source total amount is 15",
    ],
    [
      "Report on orders.csv, focusing on North only.",
      "Total amount: 7",
      "source total amount is 10",
    ],
    [
      "Summarize orders.csv and refer to take_home as Profit.",
      "Profit: 9",
      "source total for take_home is 7",
    ],
  ])(
    "rejects a contradicted amount for the requested scope or alias",
    (requestText, content, expected) => {
      const verifier = createVerifier(
        "order_id,region,amount,take_home\n1,North,10,5\n2,South,5,2",
      );
      expect(
        verifier.validateMarkdownWrite({ filePath: "report.md", requestText, content }).join("\n"),
      ).toContain(expected);
    },
  );

  it("allows daily revenue when the source explicitly supplies date, revenue, and currency", () => {
    const verifier = createVerifier(
      ["date,region,revenue,currency,units", "2026-09-22,Lisbon,10.00,EUR,2"].join("\n"),
    );
    const issues = verifier.validateMarkdownWrite({
      filePath: "daily-orders-summary.md",
      requestText: "Create a daily revenue summary in EUR from orders.csv.",
      content: [
        "# Daily Revenue Summary",
        "| Date | Total Revenue (EUR) |",
        "| 2026-09-22 | 10.00 EUR |",
      ].join("\n"),
    });

    expect(issues).toEqual([]);
  });

  it("skips validation when the source CSV read was truncated", () => {
    const verifier = createVerifier(sourceCsv, true);
    const issues = verifier.validateMarkdownWrite({
      filePath: "daily-orders-summary.md",
      requestText: "Create a daily summary from orders.csv.",
      content: "Day 1 revenue is €10.00.",
    });

    expect(issues).toEqual([]);
  });

  const linesCsv = [
    "order_id,region,product,status,amount,take_home",
    "A1,North,Widget,Paid,10,5",
    "A1,North,Widget,Unpaid,20,8",
    "A2,South,Widget,Paid,7,3",
    "A3,West,Gizmo,Unpaid,9,4",
  ].join("\n");

  it.each([
    [
      "Summarize orders.csv by region for paid orders.",
      "| Region | Amount |\n| North | 10 |\n| South | 7 |\n| Total | 17 |",
    ],
    [
      "Summarize orders.csv by region where amount exceeds 10.",
      "| Region | Amount |\n| North | 20 |",
    ],
    ["Summarize orders.csv by region.", "## Paid orders\n| Region | Amount |\n| North | 10 |"],
    ["Summarize orders.csv for North by product.", "| Product | Amount |\n| Widget | 30 |"],
    [
      "Summarize orders.csv by region.",
      "| Region | Orders | Records |\n| North | 1 | 2 |\n| South | 1 | 1 |\n| West | 1 | 1 |\n| Total | 3 | 4 |",
    ],
    [
      "Summarize orders.csv and refer to take_home as Profit.",
      "Order A1 on its first line has profit of 5.",
    ],
    [
      "Summarize orders.csv and refer to take_home as Profit.",
      "## First line of order A1\nProfit: 5",
    ],
    [
      "Summarize orders.csv and refer to take_home as Profit.",
      "## First line of order A1\nTotal profit: 5",
    ],
    ["Summarize orders.csv for North only. Mention South for comparison.", "Total amount: 30"],
    ["Summarize orders.csv for all regions and give an example for North.", "Total amount: 46"],
    ["Summarize orders.csv, focusing on East only.", "Total amount: 0"],
    ["Compare North and South in a summary of orders.csv.", "Total amount: 37"],
  ])("leaves an ambiguous or valid report writable: %s", (requestText, content) => {
    expect(
      createVerifier(linesCsv).validateMarkdownWrite({
        filePath: "report.md",
        requestText,
        content,
      }),
    ).toEqual([]);
  });

  it("checks explicitly labeled source rows separately from distinct orders", () => {
    const verifier = createVerifier(linesCsv);
    const issues = verifier.validateMarkdownWrite({
      filePath: "report.md",
      requestText: "Summarize orders.csv by region.",
      content: "| Region | Orders | Records |\n| North | 4 | 4 |",
    });
    expect(issues).toHaveLength(2);
  });

  it("checks a clear full-file total profit and a named group's subtotal", () => {
    const verifier = createVerifier(linesCsv);
    expect(
      verifier
        .validateMarkdownWrite({
          filePath: "report.md",
          requestText: "Summarize orders.csv and refer to take_home as Profit.",
          content: "# Summary\nTotal profit: 999",
        })
        .join("\n"),
    ).toContain("source total for take_home is 20");
    expect(
      verifier
        .validateMarkdownWrite({
          filePath: "report.md",
          requestText: "Summarize orders.csv for North by product.",
          content: "| Product | Amount |\n| Widget | 999 |",
        })
        .join("\n"),
    ).toContain("Widget amount totals 30");
  });

  it("resolves exact quoted paths and declines an ambiguous basename", () => {
    const verifier = createVerifier(linesCsv);
    verifier.recordRead("archive/orders.csv", "id,amount\n1,200", false);
    verifier.recordRead("May orders.csv", "id,amount\n1,45", false);
    expect(verifier.getEvidenceSummary('Summarize "archive/orders.csv".')).toContain(
      "sum(amount)=200",
    );
    expect(verifier.getEvidenceSummary("Summarize `May orders.csv`.")).toContain("sum(amount)=45");
    expect(verifier.getEvidenceSummary("Summarize orders.csv.")).toBeNull();
  });

  it.each(["preorders.csv", "returns.csv", "archive/orders.csv", "orders.csv and returns.csv"])(
    "uses no calculations from orders.csv for a different or combined source: %s",
    (name) => {
      const verifier = createVerifier(linesCsv);
      const requestText = `Summarize ${name}.`;
      expect(verifier.getEvidenceSummary(requestText)).toBeNull();
      expect(
        verifier.validateMarkdownWrite({
          filePath: "report.md",
          requestText,
          content: "Total amount: 200.",
        }),
      ).toEqual([]);
    },
  );
});
