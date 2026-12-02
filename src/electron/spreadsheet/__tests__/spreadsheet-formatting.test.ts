import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SpreadsheetWorkbookSessionService } from "../SpreadsheetWorkbookSessionService";
import {
  applySpreadsheetCellFormat,
  CLEAR_SPREADSHEET_FORMAT,
  normalizeSpreadsheetCellFormat,
} from "../../../shared/spreadsheet-format";

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-sheet-format-"));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

async function writeBook(file: string): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Data");
  sheet.getCell("A1").value = "Region";
  sheet.getCell("B1").value = "Revenue";
  sheet.getCell("A2").value = "North";
  sheet.getCell("B2").value = 1234.5;
  sheet.getCell("A3").value = "South";
  sheet.getCell("B3").value = 0.25;
  // A border the toolbar doesn't know about must survive a formatting save.
  sheet.getCell("A2").border = { bottom: { style: "thin", color: { argb: "FF000000" } } };
  await workbook.xlsx.writeFile(file);
}

describe("spreadsheet formatting rules", () => {
  it("keeps only valid colours, alignments and number formats", () => {
    expect(
      normalizeSpreadsheetCellFormat({
        bold: true,
        fontColor: "#FF0000",
        backgroundColor: "red",
        horizontalAlignment: "justify",
        numFmt: "0.00%",
      }),
    ).toEqual({ bold: true, fontColor: "#ff0000", numFmt: "0.00%" });
    expect(normalizeSpreadsheetCellFormat({ numFmt: `0.00${String.fromCharCode(7)}` })).toBeNull();
    expect(normalizeSpreadsheetCellFormat({ numFmt: "x".repeat(65) })).toBeNull();
    expect(normalizeSpreadsheetCellFormat({ fontColor: null, numFmt: null })).toEqual({
      fontColor: null,
      numFmt: "General",
    });
    expect(normalizeSpreadsheetCellFormat("bold")).toBeNull();
  });

  it("shows a new number format right away and clears formatting", () => {
    const cell = {
      address: "B2",
      row: 2,
      column: 2,
      value: "1234.5",
      valueType: "number" as const,
    };
    applySpreadsheetCellFormat(cell, { bold: true, numFmt: "#,##0.00" });
    expect(cell).toMatchObject({ bold: true, numFmt: "#,##0.00", displayValue: "1,234.50" });
    applySpreadsheetCellFormat(cell, CLEAR_SPREADSHEET_FORMAT);
    expect(cell).not.toHaveProperty("bold");
    expect(cell).toMatchObject({ numFmt: "General" });
    expect(cell).not.toHaveProperty("displayValue");
  });
});

describe("SpreadsheetWorkbookSessionService formatting", () => {
  it("saves bold, colours, alignment and number formats into the workbook", async () => {
    const file = path.join(tmpDir, "book.xlsx");
    await writeBook(file);
    const service = new SpreadsheetWorkbookSessionService();
    const opened = await service.openWorkbook({ filePath: file, workspacePath: tmpDir });
    const session = opened.session!;
    expect(session.capabilities.canEditFormatting).toBe(true);
    const sheetId = session.sheets[0].id;

    const applied = service.applyPatches(session.sessionId, [
      {
        type: "setFormat",
        sheetId,
        startRow: 1,
        startColumn: 1,
        endRow: 1,
        endColumn: 2,
        format: { bold: true, backgroundColor: "#fde68a", horizontalAlignment: "center" },
      },
      {
        type: "setFormat",
        sheetId,
        startRow: 2,
        startColumn: 2,
        endRow: 2,
        endColumn: 2,
        format: { numFmt: "$#,##0.00", fontColor: "#1d4ed8" },
      },
      {
        type: "setFormat",
        sheetId,
        startRow: 3,
        startColumn: 2,
        endRow: 3,
        endColumn: 2,
        format: { numFmt: "0.00%", italic: true },
      },
    ]);
    expect(applied.success).toBe(true);
    const saved = await service.saveWorkbook(session.sessionId);
    expect(saved.success).toBe(true);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    const sheet = workbook.getWorksheet("Data")!;
    expect(sheet.getCell("A1").font?.bold).toBe(true);
    expect(sheet.getCell("B1").font?.bold).toBe(true);
    expect(sheet.getCell("A1").fill).toMatchObject({
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFFDE68A" },
    });
    expect(sheet.getCell("B1").alignment?.horizontal).toBe("center");
    expect(sheet.getCell("B2").numFmt).toBe("$#,##0.00");
    expect(sheet.getCell("B2").font?.color?.argb).toBe("FF1D4ED8");
    expect(sheet.getCell("B2").value).toBe(1234.5);
    expect(sheet.getCell("B3").numFmt).toBe("0.00%");
    expect(sheet.getCell("B3").font?.italic).toBe(true);
    // Untouched cells and formatting the toolbar doesn't set stay as they were.
    expect(sheet.getCell("A2").font?.bold).toBeFalsy();
    expect(sheet.getCell("A2").border?.bottom?.style).toBe("thin");
    expect(sheet.getCell("A3").fill).toBeFalsy();

    const shown = saved.preview!.sheets[0].rows;
    expect(shown[1][1]).toMatchObject({ displayValue: "$1,234.50" });
    expect(shown[1][1].fontColor?.toLowerCase()).toBe("#1d4ed8");
    expect(shown[2][1]).toMatchObject({ displayValue: "25.00%", italic: true });
  });

  it("clears formatting it set before", async () => {
    const file = path.join(tmpDir, "clear.xlsx");
    await writeBook(file);
    const service = new SpreadsheetWorkbookSessionService();
    const first = (await service.openWorkbook({ filePath: file, workspacePath: tmpDir })).session!;
    const range = {
      sheetId: first.sheets[0].id,
      startRow: 2,
      startColumn: 1,
      endRow: 2,
      endColumn: 2,
    };
    service.applyPatches(first.sessionId, [
      {
        type: "setFormat",
        ...range,
        format: { bold: true, backgroundColor: "#fecaca", numFmt: "0.0" },
      },
    ]);
    await service.saveWorkbook(first.sessionId);

    const second = (await service.openWorkbook({ filePath: file, workspacePath: tmpDir })).session!;
    service.applyPatches(second.sessionId, [
      {
        type: "setFormat",
        ...range,
        sheetId: second.sheets[0].id,
        format: CLEAR_SPREADSHEET_FORMAT,
      },
    ]);
    await service.saveWorkbook(second.sessionId);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(file);
    const sheet = workbook.getWorksheet("Data")!;
    expect(sheet.getCell("A2").font?.bold).toBeFalsy();
    // No fill is written as an empty pattern.
    const fill = sheet.getCell("B2").fill;
    expect(fill?.type === "pattern" ? fill.pattern : "none").toBe("none");
    expect(sheet.getCell("B2").numFmt ?? "General").toMatch(/^general$/i);
    expect(sheet.getCell("A2").border?.bottom?.style).toBe("thin");
  });

  it("refuses formatting it can't save or check", async () => {
    const csv = path.join(tmpDir, "plain.csv");
    await fs.writeFile(csv, "a,b\n1,2\n");
    const service = new SpreadsheetWorkbookSessionService();
    const csvSession = (await service.openWorkbook({ filePath: csv, workspacePath: tmpDir }))
      .session!;
    expect(csvSession.capabilities.canEditFormatting).toBe(false);
    expect(
      service.applyPatches(csvSession.sessionId, [
        {
          type: "setFormat",
          sheetId: csvSession.sheets[0].id,
          startRow: 1,
          startColumn: 1,
          endRow: 1,
          endColumn: 1,
          format: { bold: true },
        },
      ]),
    ).toMatchObject({ success: false });

    const file = path.join(tmpDir, "limits.xlsx");
    await writeBook(file);
    const session = (await service.openWorkbook({ filePath: file, workspacePath: tmpDir }))
      .session!;
    const sheetId = session.sheets[0].id;
    const attempt = (patch: Record<string, unknown>) =>
      service.applyPatches(session.sessionId, [
        {
          type: "setFormat",
          sheetId,
          startRow: 1,
          startColumn: 1,
          endRow: 1,
          endColumn: 1,
          format: { bold: true },
          ...patch,
        } as never,
      ]);
    expect(attempt({ endRow: 1_000, endColumn: 100 })).toMatchObject({
      success: false,
      error: expect.stringContaining("too large"),
    });
    expect(attempt({ format: { fontColor: "javascript:alert(1)" } })).toMatchObject({
      success: false,
      error: expect.stringContaining("invalid"),
    });
    expect(attempt({ startRow: 0 })).toMatchObject({ success: false });
    expect(attempt({ type: "dropTable" })).toMatchObject({ success: false });
  });
});
