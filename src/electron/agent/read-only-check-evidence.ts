import { canonicalizeToolName } from "./tool-semantics";

const FILE_INSPECTION_TOOLS = new Set([
  "read_file",
  "read_files",
  "get_file_info",
  "parse_document",
  "analyze_image",
  "read_pdf_visual",
]);

/**
 * Whether a tool call looked at a file that is there. A read-only check creates nothing, so this,
 * not a file type it has to produce, shows that it did its work; its verdict says what it found.
 */
export function inspectedExistingFile(toolName: string, result: unknown): boolean {
  const output = result as {
    success?: boolean;
    error?: unknown;
    matches?: unknown;
    files?: Array<{ type?: string }>;
  } | null;
  if (!output || output.success === false || output.error) return false;
  const tool = canonicalizeToolName(String(toolName || ""));
  if (tool === "glob") return Array.isArray(output.matches) && output.matches.length > 0;
  if (tool === "list_directory") {
    return Array.isArray(output.files) && output.files.some((entry) => entry?.type === "file");
  }
  return FILE_INSPECTION_TOOLS.has(tool);
}
