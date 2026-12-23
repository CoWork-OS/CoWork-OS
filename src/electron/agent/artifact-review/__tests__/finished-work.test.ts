import { readFile } from "node:fs/promises";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { inspectArtifact } from "../inspect";

const sample = (name: string) =>
  readFile(path.resolve("src/renderer/components/finished-work/samples", name));

async function xml(zip: JSZip, part: string) {
  const text = await zip.file(part)!.async("string");
  return new DOMParser().parseFromString(text, "application/xml");
}

describe("shipped examples", () => {
  it("finds the linked chart as well as saved results in the sales workbook", async () => {
    const bytes = await sample("studio-sales.xlsx");
    const result = await inspectArtifact("xlsx", bytes);
    expect(result.findings).toEqual([]);
    expect(result.scope).toContain("2 sheets");
    expect(result.scope).toContain("1 chart");
    const zip = await JSZip.loadAsync(bytes);
    const sheet = async (index: number) => {
      const doc = await xml(zip, "xl/worksheets/sheet" + index + ".xml");
      const cells = Array.from(doc.getElementsByTagNameNS("*", "c"));
      return (address: string, field = "v") =>
        cells
          .find((cell) => cell.getAttribute("r") === address)
          ?.getElementsByTagNameNS("*", field)[0]?.textContent;
    };
    const sales = await sheet(1);
    const source = await sheet(2);
    expect(
      [8, 9, 10].map((row) => [source("B" + row), source("C" + row), source("D" + row)]),
    ).toEqual([
      ["Linen", "12860", "16620"],
      ["Ceramics", "9340", "9510"],
      ["Glass", "6820", "6080"],
    ]);
    expect(sales("C9", "f")).toContain("SUM(C6:C8)");
    expect(sales("D9", "f")).toContain("SUM(D6:D8)");
    expect(sales("E9")).toBe("3190");
    expect(Number(sales("F9"))).toBeCloseTo(3190 / 29020);
    expect(sales("E12")).toBe("-570");
    expect(Number(sales("F12"))).toBeCloseTo(-570 / 16160);

    const chart = await xml(zip, "xl/drawings/charts/chart1.xml");
    const links = Array.from(chart.getElementsByTagNameNS("*", "f"));
    expect(links).toHaveLength(4);
    for (const [index, column] of ["B", "C", "B", "D"].entries()) {
      const link = links[index];
      expect(link.textContent).toContain(`$${column}$6:$${column}$8`);
      const points = link.parentElement!.getElementsByTagNameNS("*", "pt");
      expect(Array.from(points, (p) => p.textContent)).toEqual(
        [8, 9, 10].map((row) => source(column + row)),
      );
    }
  });

  it("preserves the editable order table and the quote boundary across the three slides", async () => {
    const bytes = await sample("april-order.pptx");
    const result = await inspectArtifact("pptx", bytes);
    expect(result.findings).toEqual([]);
    expect(result.units).toBe(3);
    const zip = await JSZip.loadAsync(bytes);
    const costs = await zip.file("ppt/slides/slide2.xml")!.async("string");
    expect(costs).toContain("<a:tbl>");
    const materials = 4 * 36 + 3 * 28;
    for (const value of [4 * 36, 3 * 28, materials, 240 - materials]) {
      expect(costs).toContain("€" + value);
    }
    const last = await zip.file("ppt/slides/slide3.xml")!.async("string");
    expect(last).toContain("let the hold expire");
  });

  it("uses the complete editable handover in text view and consistent public directions", async () => {
    const bytes = await sample("door-team.docx");
    const review = await inspectArtifact("docx", bytes);
    expect(review.findings).toEqual([]);
    expect(review.scope).toContain("1 table");
    const doc = await xml(await JSZip.loadAsync(bytes), "word/document.xml");
    const text = Array.from(doc.getElementsByTagNameNS("*", "t"), (node) => node.textContent).join(
      " ",
    );
    const transcript = (await sample("door-team.txt")).toString();
    const normalize = (value: string) => value.replace(/[\s·]+/g, " ").trim();
    expect(normalize(transcript)).toBe(normalize(text));
    const page = await sample("ondas.html");
    expect((await inspectArtifact("html", page)).findings).toEqual([]);
    const html = page.toString();
    expect(html).not.toMatch(/<script\b|\b(?:src|href)=|url\(/i);
    for (const detail of ["blue courtyard gate", "18:30", "19:00", "20:15", "20:30", "36 seats"]) {
      expect(html).toContain(detail);
      expect(text).toContain(detail);
    }
  });
});
