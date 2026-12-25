import { describe, expect, it } from "vitest";
import { runsPdfExtractorOnFile } from "../executor-pdf-extractor-utils";

describe("runsPdfExtractorOnFile", () => {
  it.each([
    // The command from issue 1251.
    "command -v convert || true; command -v magick || true; command -v python3 || true; tesseract --version | head -1",
    "which pdftotext && which ocrmypdf",
    "type -a qpdf",
    "command -v pdftotext tesseract python3",
    'for t in pdftotext tesseract; do command -v "$t"; done',
    'if command -v tesseract >/dev/null 2>&1; then echo "tesseract yes"; fi',
    "pdftotext -v 2>&1 | head -1",
    "tesseract --tessdata-dir /usr/share/tessdata --list-langs",
    "ocrmypdf --help",
    "find / -name tesseract -type f 2>/dev/null",
    "sudo apt-get install -y qpdf ocrmypdf poppler-utils",
    "pip install ocrmypdf",
    "grep -rn pdftotext src/index.ts",
    'echo "pdftotext report.pdf failed" >> notes.md',
    "cat > notes.md <<'EOF'\npdftotext report.pdf -\nEOF",
    "python3 build.py # not pdftotext report.pdf",
    "",
  ])("lets through %s", (command) => {
    expect(runsPdfExtractorOnFile(command)).toBe(false);
  });

  it.each([
    "pdftotext report.pdf -",
    "/usr/bin/pdftotext -layout ./report.pdf out.txt",
    "command -v pdftotext && pdftotext report.pdf -",
    "command -v pdftotext\npdftotext report.pdf -",
    "tesseract --version; tesseract page.png stdout",
    'for f in *.pdf; do pdftotext "$f" -; done',
    "if true; then pdfinfo report.pdf; fi",
    'text="$(pdftotext report.pdf -)"',
    "bash -lc 'pdftotext report.pdf - | head'",
    "timeout 60 ocrmypdf -v 1 in.pdf out.pdf",
    "mutool draw -h 800 -o page.png report.pdf",
    "cat report.pdf | pdftotext - -",
    "find . -name '*.pdf' -exec pdftotext {} \\;",
    "ls *.pdf | xargs -n 1 pdftotext",
    "ls *.pdf | xargs -I {} pdftotext {} -",
    "pdftoppm -r 150 \\\n  report.pdf page",
    "qpdf --qdf report.pdf out.pdf",
  ])("catches %s", (command) => {
    expect(runsPdfExtractorOnFile(command)).toBe(true);
  });
});
