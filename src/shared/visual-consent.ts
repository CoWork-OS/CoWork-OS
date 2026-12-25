/** The tools that send a picture, or pages of a PDF, to the selected model provider. */
export const VISUAL_ANALYSIS_TOOLS = ["analyze_image", "read_pdf_visual"] as const;

export type VisualAnalysisTool = (typeof VISUAL_ANALYSIS_TOOLS)[number];

export function isVisualAnalysisTool(toolName: unknown): toolName is VisualAnalysisTool {
  return VISUAL_ANALYSIS_TOOLS.some((tool) => tool === toolName);
}

/** Picture types an approval card shows. SVG is left out: `analyze_image` cannot read it. */
export const APPROVAL_PICTURE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/bmp",
] as const;

export type ApprovalPictureMimeType = (typeof APPROVAL_PICTURE_MIME_TYPES)[number];

/** The largest picture an approval card receives, as base64 text. */
export const MAX_APPROVAL_PICTURE_BASE64_LENGTH = 2_000_000;

export type ApprovalPicture = { mimeType: ApprovalPictureMimeType; base64: string };

/** A picture safe to put in an `<img>` data URL, or undefined for anything else. */
export function normalizeApprovalPicture(value: unknown): ApprovalPicture | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { mimeType, base64 } = value as Record<string, unknown>;
  const type = APPROVAL_PICTURE_MIME_TYPES.find((candidate) => candidate === mimeType);
  if (
    !type ||
    typeof base64 !== "string" ||
    !base64 ||
    base64.length > MAX_APPROVAL_PICTURE_BASE64_LENGTH ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
  )
    return;
  return { mimeType: type, base64 };
}

const MAX_PDF_PAGES = 5;

/** The pages `read_pdf_visual` sends for its `pages` input: at most five, "1-2" by default. */
export function visualPdfPageRange(spec: unknown): { firstPage: number; lastPage: number } {
  const cleaned = (typeof spec === "string" ? spec : "1-2").trim().toLowerCase();
  if (cleaned === "all") return { firstPage: 1, lastPage: MAX_PDF_PAGES };
  if (cleaned.includes("-")) {
    const [startStr, endStr] = cleaned.split("-");
    const start = Math.max(1, parseInt(startStr, 10) || 1);
    const end = Math.max(1, parseInt(endStr, 10) || start);
    const firstPage = Math.min(start, end);
    return { firstPage, lastPage: Math.min(firstPage + MAX_PDF_PAGES - 1, Math.max(start, end)) };
  }
  const page = Math.max(1, parseInt(cleaned, 10) || 1);
  return { firstPage: page, lastPage: page };
}

/** What a visual analysis request would send, in terms the approval card can show. */
export type VisualConsentSubject =
  | { kind: "picture"; name: string }
  | { kind: "pdf"; name: string; firstPage: number; lastPage: number };

const MAX_NAME_LENGTH = 200;

/** Presentation only: read from the request the tool runtime stored, never used to decide. */
export function visualConsentSubject(details: unknown): VisualConsentSubject | undefined {
  if (!details || typeof details !== "object" || Array.isArray(details)) return;
  const { tool, params, permissionInput } = details as Record<string, unknown>;
  if (!isVisualAnalysisTool(tool)) return;
  const input = (permissionInput ?? params) as Record<string, unknown> | null | undefined;
  const filePath = typeof input?.path === "string" ? input.path.trim() : "";
  const name = filePath.split(/[\\/]/).filter(Boolean).pop()?.slice(0, MAX_NAME_LENGTH);
  if (!name) return;
  return tool === "analyze_image"
    ? { kind: "picture", name }
    : { kind: "pdf", name, ...visualPdfPageRange(input?.pages) };
}

export function normalizeVisualConsentSubject(value: unknown): VisualConsentSubject | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { kind, name, firstPage, lastPage } = value as Record<string, unknown>;
  if (typeof name !== "string" || !name || name.length > MAX_NAME_LENGTH) return;
  if (kind === "picture") return { kind, name };
  if (
    kind !== "pdf" ||
    !Number.isSafeInteger(firstPage) ||
    !Number.isSafeInteger(lastPage) ||
    Number(firstPage) < 1 ||
    Number(lastPage) < Number(firstPage)
  )
    return;
  return { kind, name, firstPage: Number(firstPage), lastPage: Number(lastPage) };
}

export function describePdfPages(subject: { firstPage: number; lastPage: number }): string {
  return subject.firstPage === subject.lastPage
    ? `Page ${subject.firstPage}`
    : `Pages ${subject.firstPage}-${subject.lastPage}`;
}
