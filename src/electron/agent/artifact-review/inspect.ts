import path from "node:path";
import type { SlidePreviewCheck } from "../../utils/slide-preview-check";
import {
  ARTIFACT_FINDING_LIMIT,
  artifactChecks,
  type ArtifactInspection,
  type ArtifactReviewKind,
} from "../../../shared/artifact-review";
import { documentArchiveEntries, loadDocumentArchive } from "../../security/document-archive";
import type { LocalInspection } from "./content";
import { ExportFigureCheck, type ExportFigures } from "./figures";

const kinds = new Map<string, ArtifactReviewKind>([
  [".md", "markdown"],
  [".markdown", "markdown"],
  [".txt", "text"],
  [".html", "html"],
  [".htm", "html"],
  [".json", "json"],
  [".csv", "csv"],
  [".tsv", "tsv"],
  [".pdf", "pdf"],
  [".docx", "docx"],
  [".xlsx", "xlsx"],
  [".pptx", "pptx"],
  [".png", "png"],
  [".jpeg", "jpeg"],
  [".jpg", "jpeg"],
]);

export function artifactReviewKind(filename: string): ArtifactReviewKind | undefined {
  // TypeScript and JavaScript project configs allow comments and trailing
  // commas. Applying JSON.parse to them can falsely block a valid code change.
  if (/^(?:tsconfig|jsconfig)(?:\.[\w.-]+)?\.json$/i.test(path.basename(filename))) return;
  return kinds.get(path.extname(filename).toLowerCase());
}

function imageDimensions(kind: "png" | "jpeg", bytes: Buffer) {
  // Read only the size fields, never allocate pixel data from dimensions in the file.
  if (kind === "png") {
    if (
      bytes.length >= 45 &&
      bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.toString("ascii", 12, 16) === "IHDR" &&
      bytes.subarray(-12).includes("IEND")
    )
      return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    return;
  }
  if (bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) return;
  for (let i = 2; i + 9 < bytes.length && bytes[i] === 255;) {
    if (bytes[i + 1] === 255) {
      i++;
      continue;
    }
    const marker = bytes[i + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const length = bytes.readUInt16BE(i + 2);
    if (length < 2 || i + 2 + length > bytes.length) break;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && length >= 8)
      return [bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5)];
    i += 2 + length;
  }
}

const parts = { docx: "word/document.xml", xlsx: "xl/workbook.xml", pptx: "ppt/presentation.xml" };

async function read(
  kind: ArtifactReviewKind,
  bytes: Buffer,
  preview?: SlidePreviewCheck,
  figures?: ExportFigureCheck,
): Promise<LocalInspection> {
  const format: ArtifactInspection = {
    kind,
    scope: "File signature",
    findings: [{ code: "format" }],
  };
  if (!bytes.length) return { kind, scope: "File size", findings: [{ code: "empty" }] };
  switch (kind) {
    case "xlsx":
    case "pptx":
    case "docx": {
      if (!bytes.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4]))) {
        // Password-protected Office documents can be compound files. Do not call them corrupt.
        if (bytes.subarray(0, 4).equals(Buffer.from([208, 207, 17, 224])))
          return { kind, scope: "Office container", findings: [], limit: "unreadable" };
        return format;
      }
      const entries = documentArchiveEntries(bytes);
      if (!entries.has("[Content_Types].xml") || !entries.has(parts[kind]))
        return { kind, scope: "Office package", findings: [{ code: "missingPart" }] };
      const { inspectOffice } = await import("./office");
      return inspectOffice(kind, await loadDocumentArchive(bytes), preview, figures);
    }
    case "pdf": {
      if (!bytes.subarray(0, 1024).includes("%PDF-") || !bytes.subarray(-1024).includes("%%EOF"))
        return format;
      const { inspectPdf } = await import("./content");
      return inspectPdf(bytes, figures);
    }
    case "png":
    case "jpeg": {
      const size = imageDimensions(kind, bytes);
      if (!size?.[0] || !size[1]) return format;
      return { kind, scope: `${size[0]} × ${size[1]} pixels · Header only`, findings: [] };
    }
    default: {
      const { inspectText } = await import("./content");
      return inspectText(kind, bytes);
    }
  }
}

/** Input is the policy-checked snapshot. No inspector takes a path, runs document code or opens links. */
export async function inspectArtifact(
  kind: ArtifactReviewKind,
  bytes: Buffer,
  preview?: SlidePreviewCheck,
  source?: ExportFigures,
): Promise<LocalInspection> {
  try {
    const figures =
      source && (kind === "pptx" || kind === "docx" || kind === "pdf")
        ? new ExportFigureCheck(source)
        : undefined;
    const result = await read(kind, bytes, preview, figures);
    if (figures) result.exportKey = figures.finish(result);
    // Keep distinct problems before duplicate symptoms. Never hide a concrete defect behind suggestions.
    const distinct = new Map(
      result.findings
        .slice()
        .reverse()
        .map((finding) => [finding.code, finding]),
    );
    result.findings = Array.from(distinct.values())
      .reverse()
      .sort(
        (a, b) =>
          Number(artifactChecks[a.code][0] === "review") -
          Number(artifactChecks[b.code][0] === "review"),
      )
      .slice(0, ARTIFACT_FINDING_LIMIT);
    return result;
  } catch {
    // Unsupported formats, extraction timeouts and encrypted documents are inconclusive.
    return { kind, scope: "Local file reader", findings: [], limit: "unreadable" };
  }
}
