/** The local reviewer reports observations about a saved revision, never an approval. */
export const ARTIFACT_REVIEW_LIMIT = 6;
export const ARTIFACT_FINDING_LIMIT = 4;

export const reviewKinds = [
  "pptx",
  "xlsx",
  "docx",
  "pdf",
  "csv",
  "tsv",
  "markdown",
  "text",
  "html",
  "json",
  "png",
  "jpeg",
] as const;
export type ArtifactReviewKind = (typeof reviewKinds)[number];

// All feedback that can enter model context comes from this vocabulary and numeric locations.
// Source text, formulas, filenames, URLs and parser error strings never become instructions.
export const artifactChecks = {
  requestedCount: [
    "error",
    "The saved length differs from the request.",
    "Match the requested count while preserving the essential content.",
  ],
  empty: ["error", "The saved file is empty.", "Put the requested content in the file."],
  format: [
    "error",
    "The bytes do not match the file format.",
    "Export the file again using the correct format.",
  ],
  missingPart: [
    "error",
    "A required part of the document is missing.",
    "Rebuild the broken export and check that all parts are present.",
  ],
  badJson: [
    "error",
    "The file is not valid JSON.",
    "Correct the syntax and parse the saved result.",
  ],
  missingFigure: [
    "review",
    "An amount or percentage in the draft was not found in the exported text.",
    "Check the source block against the export. Keep the intended figure visible if it was dropped.",
  ],
  equation: [
    "review",
    "A written calculation appears inconsistent.",
    "Compare the printed equation with the source numbers and check the result.",
  ],
  csvMath: [
    "error",
    "The total disagrees with quantity × unit cost.",
    "Recompute each line and the grand total from the source quantities and unit costs.",
  ],
  csvColumns: [
    "review",
    "This record has a different number of fields from the first record.",
    "Check delimiters, quoting and omitted values.",
  ],
  csvQuotes: [
    "review",
    "The quoted fields could not be separated into records.",
    "Check the delimiter, quotation marks and exported records.",
  ],
  cachedError: [
    "error",
    "The saved workbook contains a spreadsheet error.",
    "Check this cell and its references. Repair the underlying formula or data, preserving formulas.",
  ],
  staleFormula: [
    "error",
    "The saved value differs from the formula’s arithmetic.",
    "Check the referenced amounts and refresh the saved result without replacing the formula.",
  ],
  brokenReference: [
    "error",
    "A formula contains a broken reference.",
    "Restore the intended cell or range before recalculating.",
  ],
  emptySheet: [
    "review",
    "No populated cells were found.",
    "Check that the intended data was exported.",
  ],
  emptyDocument: [
    "review",
    "The document body appears empty.",
    "Check that the intended content was exported.",
  ],
  unfinished: [
    "review",
    "There appears to be placeholder text.",
    "Replace unfinished copy if it is not part of a requested template or example.",
  ],
  repeat: [
    "review",
    "Two consecutive passages repeat the same text.",
    "Combine or distinguish the passages if the repetition is accidental.",
  ],
  noStructure: [
    "review",
    "This long document has no section headings.",
    "Use meaningful headings to make decisions and supporting evidence easy to find.",
  ],
  blankSlide: [
    "review",
    "No visible slide content was detected.",
    "Check whether this slide is intentional or missing its content.",
  ],
  slideBounds: [
    "review",
    "A text box extends beyond the slide.",
    "Fit the text within the slide and inspect the edges.",
  ],
  slideOverlap: [
    "review",
    "Two text boxes overlap substantially.",
    "Check their placement and separate the text if it collides.",
  ],
  lowContrast: [
    "review",
    "Text and its box have very similar colors.",
    "Increase the contrast and check the rendered slide.",
  ],
  smallText: [
    "review",
    "A long passage uses very small text.",
    "Shorten the passage or use a larger type size.",
  ],
  denseSlide: [
    "review",
    "The slide contains a lot of text.",
    "Lead with the takeaway and move supporting details to the notes where appropriate.",
  ],
  blankPreview: [
    "review",
    "The rendered preview appears blank.",
    "Check for invisible text, missing images or an unintended blank page.",
  ],
  invisibleText: [
    "review",
    "A prominent text area appears blank in the preview.",
    "Inspect the rendered text, its background and any covering shapes.",
  ],
  pdfBounds: [
    "review",
    "A text run extends past the page boundary.",
    "Inspect the page for clipped text and adjust the layout if needed.",
  ],
  missingTitle: [
    "review",
    "The page has no descriptive title.",
    "Give the browser tab a short, specific title.",
  ],
  missingAlt: [
    "review",
    "An image has no alt attribute.",
    "Describe meaningful images and mark decorative images with empty alt text.",
  ],
  missingViewport: [
    "review",
    "The page lacks a mobile viewport or declares a fixed width.",
    "Set the viewport width to device-width and check the layout on a narrow screen.",
  ],
  zoomBlocked: [
    "review",
    "The page asks the browser to prevent zooming.",
    "Remove the zoom restriction so people can enlarge the text.",
  ],
  emptyLink: [
    "review",
    "A link has no destination.",
    "Connect it to the intended destination or remove the link.",
  ],
} as const;

export interface ArtifactFinding {
  code: keyof typeof artifactChecks;
  /** Generated location, for example “Sheet 1 · C8”. Never quote an arbitrary part name. */
  at?: string;
}

export const reviewLimits = {
  changed: "The file changed or became unavailable after the write. This revision was not checked.",
  budget: "This revision exceeded the local inspection budget.",
  unreadable: "This file could not be inspected with the available local reader.",
  sample: "Only part of this file was inspected.",
  imageOnly: "No extractable text was found. The pages need visual review.",
  unverified: "A previously detected file error could not be verified as corrected.",
  changedScope:
    "The inputs or structure changed. The previous finding could not be checked on the same basis.",
} as const;

export interface ArtifactInspection {
  kind: ArtifactReviewKind;
  /** A bounded description composed of numeric counts and fixed labels. */
  scope: string;
  findings: ArtifactFinding[];
  limit?: keyof typeof reviewLimits;
}

export interface ArtifactReview extends ArtifactInspection {
  version: 1;
  path: string;
  sha256?: string;
  /** A previously observed issue that no longer appears on a complete check of new bytes. */
  resolved?: { sha256: string; findings: ArtifactFinding[] };
}

export function hasArtifactDefect(review: ArtifactInspection): boolean {
  return review.findings.some((finding) => artifactChecks[finding.code][0] === "error");
}

export function describeArtifactFinding(finding: ArtifactFinding): string {
  return [finding.at, artifactChecks[finding.code][1]].filter(Boolean).join(" · ");
}

const cleared: Record<ArtifactFinding["code"], string> = {
  requestedCount: "The revised file meets the requested count.",
  empty: "The revised file has content.",
  format: "The file signature matches the requested format.",
  missingPart: "The expected document parts are present.",
  badJson: "The saved JSON now parses.",
  missingFigure: "The revised export contains the previously missing figures.",
  equation: "The written calculation now agrees with its inputs.",
  csvMath: "The total now matches quantity × unit cost.",
  csvColumns: "The records now have consistent field counts.",
  csvQuotes: "The quoted fields now parse.",
  cachedError: "No saved cell error was detected in the new revision.",
  staleFormula: "The saved value now matches the formula’s arithmetic.",
  brokenReference: "The broken reference no longer appears.",
  emptySheet: "The workbook now has content.",
  emptyDocument: "The document now has content.",
  unfinished: "The placeholder no longer appears.",
  repeat: "The repeated passage no longer appears.",
  noStructure: "The revised text passed the section check.",
  blankSlide: "Slide content was detected in the new revision.",
  slideBounds: "Text boxes now fit within the slide boundaries.",
  slideOverlap: "The text boxes no longer overlap substantially.",
  lowContrast: "The low-contrast color pair was not detected in the revised text boxes.",
  smallText: "No long passage of very small text was detected.",
  denseSlide: "The revised slide passed the text density check.",
  blankPreview: "The rendered preview now shows visible content.",
  invisibleText: "No blank text area was detected in the new preview.",
  pdfBounds: "The page boundary check found no further overflow.",
  missingTitle: "The page now has a title.",
  missingAlt: "No image is missing an alt attribute.",
  missingViewport: "The page now declares a mobile viewport.",
  zoomBlocked: "The viewport no longer restricts zooming to the original size.",
  emptyLink: "No empty link destination was detected.",
};

export function describeClearedFinding(finding: ArtifactFinding): string {
  if (finding.code === "requestedCount" && finding.at) {
    const count = /^(Requested|Maximum) (\d+) (slides?|pages?|sheets?) · Found (\d+)$/.exec(
      finding.at,
    );
    if (count)
      return (
        "The first draft had " +
        count[4] +
        " " +
        count[3].replace(/s$/, "") +
        (count[4] === "1" ? "" : "s") +
        ". " +
        (count[1] === "Maximum"
          ? "The revision meets the limit of "
          : "The revision has the requested ") +
        count[2] +
        " " +
        count[3] +
        "."
      );
  }
  return [finding.at, cleared[finding.code]].filter(Boolean).join(" · ");
}

export function artifactReviewLabel(reviews: ArtifactReview[]): string {
  if (reviews.some(hasArtifactDefect)) return "Needs attention";
  if (reviews.some((review) => review.findings.length)) return "Suggestions";
  if (reviews.some((review) => review.limit)) return "Limited checks";
  return reviews.some((review) => review.resolved) ? "Rechecked" : "File checks";
}

const isDigest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function validFindings(value: unknown): value is ArtifactFinding[] {
  return (
    Array.isArray(value) &&
    value.length <= ARTIFACT_FINDING_LIMIT &&
    value.every(
      (f) =>
        f &&
        typeof f.code === "string" &&
        Object.hasOwn(artifactChecks, f.code) &&
        (f.at === undefined || (typeof f.at === "string" && f.at.length <= 64)),
    )
  );
}

/** Replayed and remote events may have missing, truncated or newer payloads. */
export function isArtifactReview(value: unknown): value is ArtifactReview {
  if (!value || typeof value !== "object") return false;
  const record = value as ArtifactReview;
  return (
    record.version === 1 &&
    reviewKinds.includes(record.kind) &&
    typeof record.path === "string" &&
    record.path.length > 0 &&
    record.path.length <= 1024 &&
    typeof record.scope === "string" &&
    record.scope.length <= 320 &&
    validFindings(record.findings) &&
    (record.limit === undefined ||
      (typeof record.limit === "string" && Object.hasOwn(reviewLimits, record.limit))) &&
    (isDigest(record.sha256) ||
      (record.sha256 === undefined && Boolean(record.limit) && !record.findings.length)) &&
    (record.resolved === undefined ||
      Boolean(
        record.resolved &&
        !record.limit &&
        !hasArtifactDefect(record) &&
        isDigest(record.resolved.sha256) &&
        record.resolved.sha256 !== record.sha256 &&
        validFindings(record.resolved.findings) &&
        record.resolved.findings.length &&
        record.resolved.findings.every(
          (was) => !record.findings.some((now) => was.code === now.code),
        ),
      ))
  );
}
