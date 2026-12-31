import { describe, expect, it } from "vitest";
import {
  canOpenSpreadsheetInApp,
  getSpreadsheetFileExtension,
  getSpreadsheetFormatLabel,
  isSpreadsheetArtifactFile,
  isSpreadsheetMimeType,
} from "../spreadsheet-formats";

describe("spreadsheet formats", () => {
  it.each([
    ["budget.xlsx", ".xlsx"],
    ["legacy.xls", ".xls"],
    ["data.csv", ".csv"],
  ])("reads the extension of %s", (filePath, expected) => {
    expect(getSpreadsheetFileExtension(filePath)).toBe(expected);
  });

  it.each(["archive.zip", "report.docx", "budget.xlsx.bak"])(
    "does not treat %s as a spreadsheet",
    (filePath) => {
      expect(isSpreadsheetArtifactFile(filePath)).toBe(false);
      expect(canOpenSpreadsheetInApp(filePath)).toBe(false);
      expect(getSpreadsheetFormatLabel(filePath)).toBe("Spreadsheet");
    },
  );

  it.each(["README", "folder.xlsx/README", "C:\\work\\README"])(
    "returns an empty extension for %s",
    (filePath) => {
      expect(getSpreadsheetFileExtension(filePath)).toBe("");
      expect(isSpreadsheetArtifactFile(filePath)).toBe(false);
    },
  );

  it.each(["BUDGET.XLSX", "Budget.XlSx", "DATA.CSV"])(
    "ignores capital letters in %s",
    (filePath) => {
      expect(getSpreadsheetFileExtension(filePath)).toBe(
        filePath.slice(filePath.lastIndexOf(".")).toLowerCase(),
      );
      expect(isSpreadsheetArtifactFile(filePath)).toBe(true);
    },
  );

  it("reads the extension from a Windows path", () => {
    expect(getSpreadsheetFileExtension("C:\\work\\budget.xlsx")).toBe(".xlsx");
    expect(getSpreadsheetFileExtension("C:\\work\\BUDGET.XLSX")).toBe(".xlsx");
    expect(isSpreadsheetArtifactFile("C:\\work\\budget.xlsx")).toBe(true);
    expect(getSpreadsheetFormatLabel("C:\\work\\budget.xlsx")).toBe("XLSX");
  });

  it.each([
    [".xlsx", "XLSX"],
    [".xls", "XLS"],
    [".xlsm", "XLSM"],
    [".xlsb", "XLSB"],
    [".csv", "CSV"],
    [".tsv", "TSV"],
    [".ods", "ODS"],
    [".numbers", "Numbers"],
    [".gsheet", "Google Sheets"],
  ])("labels %s as %s", (extension, label) => {
    expect(getSpreadsheetFormatLabel(`file${extension}`)).toBe(label);
  });

  it.each(["sheet.numbers", "sheet.xlsb", "sheet.ods", "sheet.gsheet"])(
    "recognises %s but cannot open it in the app",
    (filePath) => {
      expect(isSpreadsheetArtifactFile(filePath)).toBe(true);
      expect(canOpenSpreadsheetInApp(filePath)).toBe(false);
    },
  );

  it.each(["budget.xlsx", "legacy.xls", "macro.xlsm", "data.csv", "data.tsv"])(
    "can open %s in the app",
    (filePath) => {
      expect(canOpenSpreadsheetInApp(filePath)).toBe(true);
    },
  );

  it.each([
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.apple.numbers",
    "text/csv",
    "text/tab-separated-values",
  ])("recognises the MIME type %s", (mimeType) => {
    expect(isSpreadsheetMimeType(mimeType)).toBe(true);
  });

  it("recognises MIME types with capital letters and surrounding spaces", () => {
    expect(isSpreadsheetMimeType("Text/CSV")).toBe(true);
    expect(isSpreadsheetMimeType("  application/vnd.ms-excel  ")).toBe(true);
    expect(isSpreadsheetMimeType("\tAPPLICATION/VND.APPLE.NUMBERS\n")).toBe(true);
  });

  it.each(["application/pdf", "text/plain", ""])(
    "does not recognise the MIME type %j",
    (mimeType) => {
      expect(isSpreadsheetMimeType(mimeType)).toBe(false);
    },
  );
});
