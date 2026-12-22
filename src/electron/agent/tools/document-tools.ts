/**
 * DocumentTools — LLM-callable tools for generating documents, presentations,
 * and spreadsheets.  Registered in ToolRegistry alongside other tool classes.
 *
 * Tools:
 *   generate_document     → PDF (or HTML fallback)
 *   generate_presentation → PPTX
 *   generate_spreadsheet  → XLSX
 */

import * as fs from "fs";
import * as path from "path";
import type { Workspace, WorkspacePermissions } from "../../../shared/types";
import { LLMTool } from "../llm/types";
import { generatePDF } from "../../utils/document-generators/pdf-generator";
import { generatePPTX } from "../../utils/document-generators/pptx-generator";
import { generateXLSX } from "../../utils/document-generators/xlsx-generator";
import { SPREADSHEET_NUMBER_FORMATS_SCHEMA } from "../../utils/document-generators/spreadsheet-cells";
import { summarizeFormulaReport } from "../../utils/document-generators/spreadsheet-formulas";
import { generateEPUB } from "../../utils/document-generators/epub-generator";
import { generateLandingPage } from "../../utils/document-generators/html-page-generator";
import { compileLatex } from "../../utils/document-generators/latex-compiler";
import { getVoiceService } from "../../voice";
import { detectAudioFormat } from "../../voice/audio-format";
import {
  preserveLexicalMacAlias,
  resolveWorkspaceFilesystemAccessWithApproval,
  type AccessFilesystemOperation,
  type WorkspaceFilesystemApprovalHandlers,
} from "../../security/access-profile-paths";

type ExternalFileApprovalRequester = (
  taskId: string,
  type: "external_file_access",
  description: string,
  details: Record<string, unknown>,
) => Promise<boolean>;
type ExternalFileApprovalConsumer = (
  taskId: string,
  filePath: string,
  operation: AccessFilesystemOperation,
) => boolean;

/** Characters reserved in file names on some platform, or invisible ones. */
const RESERVED_NAME_CHARACTERS = /[<>:"|?*\p{Cc}\p{Cf}]/gu;
const WINDOWS_DEVICE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function sanitizePathSegment(segment: string, maxLen: number): string {
  let name = segment
    .normalize("NFC")
    .replace(RESERVED_NAME_CHARACTERS, "_")
    .trim()
    // Windows drops trailing dots and spaces.
    .replace(/[. ]+$/, "");
  if (WINDOWS_DEVICE_NAME.test(name)) name = `_${name}`;
  // Shorten the name before its extension, and stay well under 255 bytes.
  const extension = path.extname(name).length <= 16 ? path.extname(name) : "";
  const stem = Array.from(name.slice(0, name.length - extension.length));
  while (
    stem.length > 1 &&
    (stem.length + extension.length > maxLen || Buffer.byteLength(stem.join("") + extension) > 240)
  ) {
    stem.pop();
  }
  return stem.join("") + extension;
}

/**
 * The workspace-relative path for a requested output file. Subfolders and
 * non-ASCII letters are kept; ".." cannot climb above the workspace, an
 * absolute path outside the workspace keeps only its file name, and
 * characters reserved on common filesystems are replaced.
 */
function sanitizeFilename(
  raw: string,
  workspacePath: string,
  fallbackName: string,
  maxLen = 80,
): string {
  let requested = String(raw || "").trim();
  if (path.isAbsolute(requested) || path.win32.isAbsolute(requested)) {
    const relative = path.relative(path.resolve(workspacePath), path.resolve(requested));
    const inside =
      relative !== "" &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative);
    requested = inside ? relative : requested.split(/[\\/]/).pop() || "";
  }
  const segments: string[] = [];
  for (const part of requested.split(/[\\/]+/)) {
    if (part === "..") {
      segments.pop();
    } else if (part && part !== ".") {
      const name = sanitizePathSegment(part, maxLen);
      if (name) segments.push(name);
    }
  }
  return segments.length > 0 ? path.join(...segments) : fallbackName;
}

export class DocumentTools {
  private workspacePermissions?: WorkspacePermissions;
  private workspaceIsTemp = false;

  constructor(
    workspace: string | Pick<Workspace, "path" | "permissions" | "isTemp">,
    private taskId: string,
    private registerArtifact?: (
      taskId: string,
      filePath: string,
      mimeType: string,
      metadata?: Record<string, unknown>,
    ) => void,
    private requestExternalFileApproval?: ExternalFileApprovalRequester,
    private consumeExternalFileApproval?: ExternalFileApprovalConsumer,
  ) {
    if (typeof workspace === "string") {
      this.workspacePath = workspace;
    } else {
      this.workspacePath = workspace.path;
      this.workspacePermissions = workspace.permissions;
      this.workspaceIsTemp = workspace.isTemp === true;
    }
  }

  private workspacePath: string;

  setWorkspace(workspace: {
    path: string;
    permissions?: WorkspacePermissions;
    isTemp?: boolean;
  }): void {
    this.workspacePath = workspace.path;
    this.workspacePermissions = workspace.permissions;
    this.workspaceIsTemp = workspace.isTemp === true;
  }

  private async assertPathAllowed(
    requestedPath: string,
    operation: "read" | "write",
    label = "document file",
  ): Promise<string> {
    const resolved = path.isAbsolute(requestedPath)
      ? path.resolve(requestedPath)
      : path.resolve(this.workspacePath, requestedPath);
    const permissions = this.workspacePermissions;
    if (!permissions) return resolved;

    if (operation === "read" && permissions.read === false) {
      throw new Error("Read permission not granted");
    }
    if (operation === "write" && permissions.write === false) {
      throw new Error("Write permission not granted");
    }

    const handlers: WorkspaceFilesystemApprovalHandlers = {
      ...(this.consumeExternalFileApproval
        ? {
            consume: (candidate: string, requestedOperation: AccessFilesystemOperation) =>
              this.consumeExternalFileApproval?.(this.taskId, candidate, requestedOperation) ===
              true,
          }
        : {}),
      ...(this.requestExternalFileApproval
        ? {
            request: ({ path: candidate, operation: requestedOperation, label: requestedLabel }) =>
              this.requestExternalFileApproval!(
                this.taskId,
                "external_file_access",
                `Allow ${requestedOperation} access to external ${requestedLabel}: ${candidate}`,
                { path: candidate, operation: requestedOperation, tool: "document_tools" },
              ),
          }
        : {}),
    };
    const access = await resolveWorkspaceFilesystemAccessWithApproval(
      { path: this.workspacePath, permissions, isTemp: this.workspaceIsTemp },
      resolved,
      operation,
      label,
      handlers,
    );
    if (access.decision !== "allow") {
      if (access.reason === "outside_workspace" && !this.requestExternalFileApproval) {
        throw new Error(`External ${label} access requires the approval system.`);
      }
      if (access.reason === "outside_workspace") {
        throw new Error(`External ${label} access was not approved.`);
      }
      if (access.reason === "profile_filesystem_denied") {
        throw new Error(`Path is denied by the active access profile: ${resolved}`);
      }
      if (access.reason === "access_profile_unavailable") {
        throw new Error("The selected access profile is unavailable.");
      }
      throw new Error(`Path is outside the active access profile boundary: ${resolved}`);
    }

    return preserveLexicalMacAlias(resolved, access.path);
  }

  /**
   * The checked workspace path for a generated file; a requested subfolder
   * is created once the path is allowed.
   */
  private async prepareOutputPath(requested: unknown, fallbackName: string): Promise<string> {
    const relative = sanitizeFilename(String(requested ?? ""), this.workspacePath, fallbackName);
    const outputPath = path.join(this.workspacePath, relative);
    await this.assertPathAllowed(outputPath, "write");
    const directory = path.dirname(outputPath);
    if (directory !== path.resolve(this.workspacePath)) {
      await fs.promises.mkdir(directory, { recursive: true });
    }
    return outputPath;
  }

  private async normalizePresentationAssets(assets: unknown): Promise<Any[]> {
    if (!Array.isArray(assets)) return [];

    return Promise.all(
      assets.map(async (asset) => {
        if (!asset || typeof asset !== "object" || Array.isArray(asset)) return asset;
        const normalized = { ...(asset as Record<string, unknown>) };
        if (typeof normalized.path === "string" && normalized.path.trim()) {
          normalized.path = await this.assertPathAllowed(
            normalized.path,
            "read",
            "presentation asset",
          );
        }
        return normalized;
      }),
    );
  }

  private async normalizePresentationSlides(slides: unknown): Promise<Any[]> {
    if (!Array.isArray(slides)) return [];

    return Promise.all(
      slides.map(async (slide) => {
        if (!slide || typeof slide !== "object" || Array.isArray(slide)) return slide;
        const normalized = { ...(slide as Record<string, unknown>) };
        const image = normalized.image;
        if (image && typeof image === "object" && !Array.isArray(image)) {
          const normalizedImage = { ...(image as Record<string, unknown>) };
          if (typeof normalizedImage.path === "string" && normalizedImage.path.trim()) {
            normalizedImage.path = await this.assertPathAllowed(
              normalizedImage.path,
              "read",
              "presentation asset",
            );
          }
          normalized.image = normalizedImage;
        }
        return normalized;
      }),
    );
  }

  // ── Tool definitions ────────────────────────────────────────────

  static getToolDefinitions(): LLMTool[] {
    return [
      {
        name: "compile_latex",
        description:
          "Compile a workspace .tex file into a PDF using a system LaTeX engine. " +
          "Use this after writing LaTeX/TikZ source when the user asks for a compiled paper or PDF. " +
          "Uses tectonic, latexmk, xelatex, lualatex, or pdflatex when installed.",
        input_schema: {
          type: "object" as const,
          properties: {
            sourcePath: {
              type: "string",
              description:
                'Workspace-relative or absolute path to the .tex file (e.g. "paper.tex")',
            },
            outputPath: {
              type: "string",
              description: 'Optional workspace-contained PDF path (e.g. "paper.pdf")',
            },
            engine: {
              type: "string",
              enum: ["auto", "tectonic", "latexmk", "xelatex", "lualatex", "pdflatex"],
              description: "Optional compiler preference. Defaults to auto.",
            },
          },
          required: ["sourcePath"],
        },
      },
      {
        name: "generate_document",
        description:
          "Generate a styled PDF document from markdown content or structured sections. " +
          "Use this when the user asks you to create a report, document, or PDF. " +
          "Returns the file path of the generated document.",
        input_schema: {
          type: "object" as const,
          properties: {
            filename: {
              type: "string",
              description: 'Output filename (e.g. "quarterly-report.pdf")',
            },
            title: { type: "string", description: "Document title" },
            author: { type: "string", description: "Author name (optional)" },
            markdown: {
              type: "string",
              description: "Full document content in markdown format",
            },
            sections: {
              type: "array",
              description: "Alternative: structured sections with headings",
              items: {
                type: "object",
                properties: {
                  heading: { type: "string" },
                  content: { type: "string" },
                },
                required: ["content"],
              },
            },
          },
          required: ["filename"],
        },
      },
      {
        name: "generate_presentation",
        description:
          "Generate a PowerPoint (PPTX) presentation from structured slide data. " +
          "Use this when the user asks you to create a presentation, deck, or slides. " +
          "Returns the file path of the generated presentation.",
        input_schema: {
          type: "object" as const,
          properties: {
            filename: {
              type: "string",
              description: 'Output filename (e.g. "pitch-deck.pptx")',
            },
            title: { type: "string", description: "Presentation title" },
            author: { type: "string", description: "Author name (optional)" },
            audience: { type: "string", description: "Audience or viewing context" },
            tone: {
              type: "string",
              description:
                "Tone for the deck, such as work, editorial, playful, premium, or technical",
            },
            visualMode: {
              type: "string",
              enum: ["work", "editorial", "playful", "premium", "technical"],
              description: "Visual direction for the deck",
            },
            styleBrief: {
              type: "string",
              description: "Short design brief describing desired look, rhythm, and anti-patterns",
            },
            brand: {
              type: "object",
              description: "Optional brand hints for color, type, and naming",
              properties: {
                name: { type: "string" },
                primaryColor: { type: "string" },
                secondaryColor: { type: "string" },
                accentColor: { type: "string" },
                fontFace: { type: "string" },
              },
            },
            template: {
              type: "object",
              description: "Optional template/design-system hint; v1 uses this as design guidance",
              properties: {
                id: { type: "string" },
                name: { type: "string" },
                description: { type: "string" },
              },
            },
            assets: {
              type: "array",
              description: "Reusable local or remote raster assets that slides can reference by id",
              items: {
                type: "object",
                properties: {
                  id: { type: "string" },
                  path: { type: "string" },
                  url: { type: "string" },
                  alt: { type: "string" },
                },
              },
            },
            slides: {
              type: "array",
              description: "Array of slide definitions",
              items: {
                type: "object",
                properties: {
                  title: { type: "string", description: "Slide title" },
                  subtitle: { type: "string", description: "Slide subtitle (title slides only)" },
                  intent: {
                    type: "string",
                    description: "The single job this slide should perform",
                  },
                  visualBrief: {
                    type: "string",
                    description: "Slide-specific design or imagery guidance",
                  },
                  slideType: {
                    type: "string",
                    enum: [
                      "cover",
                      "content",
                      "image",
                      "quote",
                      "timeline",
                      "comparison",
                      "process",
                      "chart",
                      "table",
                      "section",
                      "product",
                      "metric",
                      "closing",
                      "blank",
                    ],
                    description: "Specific editable layout family to use",
                  },
                  layoutHint: { type: "string", description: "Natural-language layout hint" },
                  bullets: {
                    type: "array",
                    items: { type: "string" },
                    description: "Bullet points for content slides",
                  },
                  content: { type: "string", description: "Free-text content paragraph" },
                  quote: { type: "string", description: "Large quote text for quote slides" },
                  attribution: { type: "string", description: "Quote attribution or source label" },
                  image: {
                    type: "object",
                    description: "Optional local/remote raster image or reusable asset reference",
                    properties: {
                      id: { type: "string" },
                      path: { type: "string" },
                      url: { type: "string" },
                      width: { type: "number" },
                      height: { type: "number" },
                      alt: { type: "string" },
                    },
                  },
                  data: {
                    type: "object",
                    description:
                      "Structured data for editable chart, table, timeline, or metric slides",
                    properties: {
                      categories: { type: "array", items: { type: "string" } },
                      series: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            name: { type: "string" },
                            values: { type: "array", items: { type: "number" } },
                          },
                        },
                      },
                      headers: { type: "array", items: { type: "string" } },
                      rows: {
                        type: "array",
                        items: {
                          type: "array",
                          items: {},
                        },
                      },
                      items: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            label: { type: "string" },
                            value: {},
                            detail: { type: "string" },
                          },
                        },
                      },
                    },
                  },
                  notes: { type: "string", description: "Speaker notes" },
                  layout: {
                    type: "string",
                    enum: [
                      "title",
                      "content",
                      "section",
                      "blank",
                      "cover",
                      "image",
                      "quote",
                      "timeline",
                      "comparison",
                      "process",
                      "chart",
                      "table",
                      "product",
                      "metric",
                      "closing",
                    ],
                    description: "Backward-compatible layout type or richer slide layout family",
                  },
                },
              },
            },
          },
          required: ["filename", "slides"],
        },
      },
      {
        name: "generate_spreadsheet",
        description:
          "Generate an Excel (XLSX) spreadsheet from structured data with headers and rows. " +
          "Use this when the user asks you to create a spreadsheet, table, or data export. " +
          "Returns the file path of the generated spreadsheet.",
        input_schema: {
          type: "object" as const,
          properties: {
            filename: {
              type: "string",
              description: 'Output filename (e.g. "analysis.xlsx")',
            },
            title: { type: "string", description: "Workbook title" },
            sheets: {
              type: "array",
              description: "Array of sheet definitions",
              items: {
                type: "object",
                properties: {
                  name: { type: "string", description: "Sheet tab name" },
                  headers: {
                    type: "array",
                    items: { type: "string" },
                    description: "Column header names",
                  },
                  rows: {
                    type: "array",
                    description: "Data rows (arrays of values)",
                    items: {
                      type: "array",
                      items: {},
                    },
                  },
                  columnWidths: {
                    type: "array",
                    items: { type: "number" },
                    description: "Optional column widths",
                  },
                  numberFormats: { ...SPREADSHEET_NUMBER_FORMATS_SCHEMA },
                },
                required: ["name", "headers", "rows"],
              },
            },
          },
          required: ["filename", "sheets"],
        },
      },
      {
        name: "generate_epub",
        description:
          "Generate an EPUB ebook from chapter content. " +
          "Use this when the user asks for a novel, manuscript, or ebook export. " +
          "Returns the file path of the generated EPUB.",
        input_schema: {
          type: "object" as const,
          properties: {
            filename: {
              type: "string",
              description: 'Output filename (e.g. "novel.epub")',
            },
            title: { type: "string", description: "Book title" },
            author: { type: "string", description: "Author name (optional)" },
            language: { type: "string", description: "Language code (default: en)" },
            description: { type: "string", description: "Back-cover description (optional)" },
            publisher: { type: "string", description: "Publisher name (optional)" },
            chapters: {
              type: "array",
              description: "Ordered chapter list",
              items: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  content: { type: "string" },
                },
                required: ["title", "content"],
              },
            },
          },
          required: ["filename", "title", "chapters"],
        },
      },
      {
        name: "generate_landing_page",
        description:
          "Generate a polished standalone HTML landing page. " +
          "Use this when the user asks for a project site, book landing page, or public summary page. " +
          "Returns the file path of the generated HTML page.",
        input_schema: {
          type: "object" as const,
          properties: {
            filename: {
              type: "string",
              description: 'Output filename (e.g. "index.html")',
            },
            title: { type: "string", description: "Page title" },
            subtitle: { type: "string", description: "Supporting subtitle" },
            description: { type: "string", description: "Longer description or intro" },
            author: { type: "string", description: "Author or byline" },
            accentColor: { type: "string", description: "Accent color hex code" },
            badge: { type: "string", description: "Small badge label" },
            callToAction: {
              type: "object",
              properties: {
                label: { type: "string" },
                href: { type: "string" },
              },
            },
            sections: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  content: { type: "string" },
                },
                required: ["title", "content"],
              },
            },
            footer: { type: "string", description: "Footer text" },
          },
          required: ["filename", "title"],
        },
      },
      {
        name: "generate_narration_audio",
        description:
          "Generate narrated audio from text using the configured voice service. " +
          "Use this when the user asks for audiobook narration or spoken chapter output. " +
          "The voice provider decides the format: MP3 or WAV. A .mp3 name becomes .wav when the " +
          "audio is WAV, so use the returned file path.",
        input_schema: {
          type: "object" as const,
          properties: {
            filename: {
              type: "string",
              description: 'Output filename (e.g. "chapter-01.mp3")',
            },
            text: { type: "string", description: "Narration text to synthesize" },
            title: { type: "string", description: "Optional label for the narration track" },
          },
          required: ["filename", "text"],
        },
      },
    ];
  }

  // ── Tool execution ──────────────────────────────────────────────

  async compileLatex(input: Any): Promise<Any> {
    const sourcePath = await this.assertPathAllowed(
      String(input.sourcePath || ""),
      "read",
      "LaTeX source",
    );
    const outputPath = input.outputPath
      ? String(input.outputPath)
      : path.join(
          path.dirname(sourcePath),
          `${path.basename(sourcePath, path.extname(sourcePath))}.pdf`,
        );
    const checkedOutputPath = await this.assertPathAllowed(outputPath, "write", "LaTeX output");

    const result = await compileLatex({
      workspacePath: this.workspacePath,
      sourcePath,
      outputPath: checkedOutputPath,
      engine: input.engine || "auto",
      ...(this.workspacePermissions ? { workspacePermissions: this.workspacePermissions } : {}),
      ...(this.requestExternalFileApproval ? { allowExternalPaths: true } : {}),
    });

    if (result.success && this.registerArtifact) {
      this.registerArtifact(this.taskId, result.pdfPath, "application/pdf", {
        sourcePath: result.sourcePath,
        logPath: result.logPath,
        engine: result.engine,
        type: "latex_pdf",
      });
    }

    return {
      success: result.success,
      sourcePath: result.sourcePath,
      pdfPath: result.pdfPath,
      path: result.pdfPath,
      logPath: result.logPath,
      engine: result.engine,
      size: result.size,
      error: result.error,
      diagnostic: result.diagnostic,
      mimeType: "application/pdf",
      message: result.success
        ? `LaTeX compiled: ${path.basename(result.pdfPath)} (${formatBytes(result.size || 0)})`
        : `LaTeX compile failed: ${result.error || result.diagnostic}`,
    };
  }

  async generateDocument(input: Any): Promise<Any> {
    const outputPath = await this.prepareOutputPath(input.filename, "document.pdf");

    const result = await generatePDF(outputPath, {
      title: input.title,
      author: input.author,
      markdown: input.markdown,
      sections: input.sections,
    });

    if (result.format === "html") {
      // No browser could print the PDF. The HTML copy is a real workspace
      // file, but it is not what was asked for, so this is not a success.
      this.registerArtifact?.(this.taskId, result.path, "text/html", {
        requestedFormat: "pdf",
        fallback: true,
      });
      return {
        success: false,
        recoverableFallback: true,
        nonBlocking: true,
        error: `PDF was not generated: ${String(result.error).replace(/\.+$/, "")}. The content was saved as HTML instead.`,
        path: result.path,
        size: result.size,
        format: "html",
        fallbackHint:
          'Use create_document with format "pdf", which renders without a browser, or install ' +
          "Chrome, Chromium, Edge, or Brave and retry. Tell the user no PDF was produced.",
        message: `PDF was not generated; saved ${path.basename(result.path)} (HTML) instead.`,
      };
    }

    if (result.success && this.registerArtifact) {
      const mime = result.path.endsWith(".pdf") ? "application/pdf" : "text/html";
      this.registerArtifact(this.taskId, result.path, mime);
    }

    return {
      success: result.success,
      path: result.path,
      size: result.size,
      message: `Document generated: ${path.basename(result.path)} (${formatBytes(result.size)})`,
    };
  }

  async generatePresentation(input: Any): Promise<Any> {
    const outputPath = await this.prepareOutputPath(input.filename, "presentation.pptx");

    const result = await generatePPTX(outputPath, {
      title: input.title,
      author: input.author,
      audience: input.audience,
      tone: input.tone,
      visualMode: input.visualMode,
      styleBrief: input.styleBrief,
      brand: input.brand,
      template: input.template,
      assets: await this.normalizePresentationAssets(input.assets),
      slides: await this.normalizePresentationSlides(input.slides),
      theme: input.theme,
    });

    if (result.success && this.registerArtifact) {
      this.registerArtifact(
        this.taskId,
        result.path,
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      );
    }

    // Layout adaptations (continuation slides, data that could not be drawn)
    // reach the model so it can report them instead of claiming a clean deck.
    const warnings = Array.isArray(result.warnings) ? result.warnings : [];
    return {
      success: result.success,
      path: result.path,
      size: result.size,
      slideCount: result.slideCount,
      ...(typeof result.requestedSlideCount === "number"
        ? { requestedSlideCount: result.requestedSlideCount }
        : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      impactMetrics: [{ kind: "slides_created", value: result.slideCount }],
      message:
        `Presentation generated: ${path.basename(result.path)} (${result.slideCount} slides, ${formatBytes(result.size)})` +
        (warnings.length > 0 ? ` with ${warnings.length} warning(s); see warnings.` : ""),
    };
  }

  async generateSpreadsheet(input: Any): Promise<Any> {
    const outputPath = await this.prepareOutputPath(input.filename, "data.xlsx");

    const result = await generateXLSX(outputPath, {
      title: input.title,
      sheets: input.sheets || [],
    });

    if (result.success && this.registerArtifact) {
      this.registerArtifact(
        this.taskId,
        result.path,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
    }

    const { formulas, warning } = summarizeFormulaReport(result.formulas);
    const warnings = [...result.warnings, ...(warning ? [warning] : [])];

    return {
      success: result.success,
      path: result.path,
      size: result.size,
      sheetCount: result.sheetCount,
      formulas,
      ...(warnings.length > 0 ? { warnings } : {}),
      impactMetrics: [
        {
          kind: "rows_processed",
          value: Array.isArray(input.sheets)
            ? input.sheets.reduce(
                (total: number, sheet: Any) =>
                  total + (Array.isArray(sheet?.rows) ? sheet.rows.length : 0),
                0,
              )
            : 0,
        },
      ],
      message: `Spreadsheet generated: ${path.basename(result.path)} (${result.sheetCount} sheet(s), ${formatBytes(result.size)})`,
    };
  }

  async generateEPUB(input: Any): Promise<Any> {
    const outputPath = await this.prepareOutputPath(input.filename, "novel.epub");

    const result = await generateEPUB(outputPath, {
      title: String(input.title || "Untitled"),
      author: input.author,
      language: input.language,
      description: input.description,
      publisher: input.publisher,
      chapters: Array.isArray(input.chapters) ? input.chapters : [],
    });

    if (result.success && this.registerArtifact) {
      this.registerArtifact(this.taskId, result.path, "application/epub+zip");
    }

    return {
      success: result.success,
      path: result.path,
      size: result.size,
      chapterCount: result.chapterCount,
      message: `EPUB generated: ${path.basename(result.path)} (${result.chapterCount} chapter(s), ${formatBytes(result.size)})`,
    };
  }

  async generateLandingPage(input: Any): Promise<Any> {
    const outputPath = await this.prepareOutputPath(input.filename, "index.html");

    const result = await generateLandingPage(outputPath, {
      title: String(input.title || "Untitled"),
      subtitle: input.subtitle,
      description: input.description,
      author: input.author,
      accentColor: input.accentColor,
      badge: input.badge,
      callToAction: input.callToAction,
      sections: Array.isArray(input.sections) ? input.sections : [],
      footer: input.footer,
    });

    if (result.success && this.registerArtifact) {
      this.registerArtifact(this.taskId, result.path, "text/html");
    }

    return {
      success: result.success,
      path: result.path,
      size: result.size,
      message: `Landing page generated: ${path.basename(result.path)} (${formatBytes(result.size)})`,
    };
  }

  async generateNarrationAudio(input: Any): Promise<Any> {
    const MAX_NARRATION_TEXT_LENGTH = 25_000; // TTS providers typically limit input
    let outputPath = await this.prepareOutputPath(input.filename, "narration.mp3");
    const text = String(input.text || "").trim();

    if (!text) {
      return {
        success: false,
        error: "text is required",
      };
    }
    if (text.length > MAX_NARRATION_TEXT_LENGTH) {
      return {
        success: false,
        error: `Text exceeds max length (${MAX_NARRATION_TEXT_LENGTH} chars). Split into shorter segments.`,
      };
    }

    const voiceService = getVoiceService();
    const audioBuffer = await voiceService.speak(text);
    if (!audioBuffer || audioBuffer.length === 0) {
      return {
        success: false,
        error:
          "Narration audio could not be generated. Check voice settings and API keys in Settings > Voice.",
      };
    }

    // OpenAI and the system voice return WAV, ElevenLabs and Azure MP3: name the file for
    // what it holds, so players and the artifact preview can open it.
    const format = detectAudioFormat(audioBuffer);
    if (format && path.extname(outputPath).toLowerCase() !== format.extension) {
      outputPath = outputPath.replace(/\.(?:mp3|wav|m4a|ogg|flac)$/i, "") + format.extension;
      await this.assertPathAllowed(outputPath, "write");
    }
    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.promises.writeFile(outputPath, audioBuffer);
    const stat = await fs.promises.stat(outputPath);
    if (this.registerArtifact) {
      this.registerArtifact(this.taskId, outputPath, format?.mimeType ?? "audio/mpeg");
    }

    return {
      success: true,
      path: outputPath,
      size: stat.size,
      message: `Narration audio generated: ${path.basename(outputPath)} (${formatBytes(stat.size)})`,
    };
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
