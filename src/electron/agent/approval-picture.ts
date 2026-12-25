import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { ApprovalDraftPreview } from "../../shared/approval-draft-presentation";
import {
  normalizeApprovalPicture,
  type ApprovalPictureMimeType,
} from "../../shared/visual-consent";
import type { ApprovalVisualFile } from "../database/approval-drafts";
import { renderPdfPageToPng } from "../utils/pdf-page-image";
import { downscaleImage } from "./tools/image-utils";

/** Larger pictures are scaled down for the card; the request still sends the original. */
const MAX_ORIGINAL_BYTES = 1024 * 1024;
const MAX_CARD_PICTURE_DIMENSION = 1280;

/** The type the bytes really have; a file name or a caller's claim is never enough. */
function pictureType(bytes: Buffer): ApprovalPictureMimeType | undefined {
  const ascii = (start: number, end: number) => bytes.toString("latin1", start, end);
  if (bytes.length < 16) return;
  if (bytes[0] === 0x89 && ascii(1, 8) === "PNG\r\n\x1a\n") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 2) === "BM") return "image/bmp";
  return;
}

async function renderPdfPage(pdf: Buffer, page: number): Promise<Buffer | undefined> {
  // Render the checked bytes, not the file on disk, which can change after the check.
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-approval-pdf-"));
  try {
    const pdfPath = path.join(tempDir, "request.pdf");
    await fs.writeFile(pdfPath, pdf, { mode: 0o600 });
    return await renderPdfPageToPng(pdfPath, page);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {
      // Best-effort temp cleanup.
    });
  }
}

/**
 * The picture an approval card shows for a visual analysis request: the file itself, scaled
 * down when large, or the first requested page of a PDF. Undefined when it cannot be shown.
 */
export async function approvalPicturePreview(
  file: ApprovalVisualFile,
): Promise<ApprovalDraftPreview | undefined> {
  const source = Buffer.from(file.base64, "base64");
  let bytes = file.pdfPage === undefined ? source : await renderPdfPage(source, file.pdfPage);
  let mimeType = bytes && pictureType(bytes);
  if (!bytes || !mimeType) return;
  if (bytes.length > MAX_ORIGINAL_BYTES) {
    const scaled = await downscaleImage(bytes, mimeType, {
      maxDimension: MAX_CARD_PICTURE_DIMENSION,
    });
    bytes = scaled.buffer;
    mimeType = pictureType(bytes);
  }
  const picture = normalizeApprovalPicture({ mimeType, base64: bytes.toString("base64") });
  if (!picture) return;
  return { reference: file.reference, sha256: file.sha256, text: "", truncated: false, picture };
}
