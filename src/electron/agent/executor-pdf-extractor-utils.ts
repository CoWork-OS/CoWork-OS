import { someShellInvocation } from "../../shared/shell-network";

const PDF_EXTRACTORS: ReadonlySet<string> = new Set([
  "pdftotext",
  "pdfinfo",
  "mutool",
  "qpdf",
  "ocrmypdf",
  "tesseract",
  "pdftoppm",
]);

// Asks the tool about itself. `-v` and `-h` are left out: `ocrmypdf -v 1` and `mutool draw -h 800`
// take them for something else, and a bare `pdftotext -v` names no file anyway.
const QUERY_OPTION = /^--(?:version|help|list-langs|print-)/;

// A path, a name with an extension, a glob, a variable, `{}` or `-` for stdin. A bare word is more
// often a package or another tool, as in `sudo apt-get install qpdf poppler-utils`.
const FILE_OPERAND = /^-$|^[^-].*(?:\/|\.[a-z])|^[/$*{]|^[^-].*[$*]/i;

// `ls *.pdf | xargs -n 1 pdftotext`: the files arrive on stdin.
const XARGS_EXTRACTOR = new RegExp(
  String.raw`\bxargs(?:[ \t]+-\S+|[ \t]+\d+)*[ \t]+(?:\S*/)?(?:${[...PDF_EXTRACTORS].join("|")})(?![\w-])(?![ \t]+--(?:version|help))`,
  "i",
);

/**
 * Whether a shell command runs a PDF or OCR tool on a file. Looking a tool up (`which pdftotext`),
 * asking for its version, installing it or only mentioning it does not count.
 */
export function runsPdfExtractorOnFile(command: string): boolean {
  return (
    XARGS_EXTRACTOR.test(command) ||
    someShellInvocation(
      command,
      PDF_EXTRACTORS,
      ({ args }) =>
        !args.some((arg) => QUERY_OPTION.test(arg)) && args.some((arg) => FILE_OPERAND.test(arg)),
    )
  );
}
