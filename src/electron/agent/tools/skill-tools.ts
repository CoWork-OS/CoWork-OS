import * as path from "path";
import * as fs from "fs/promises";
import { copyFileSync, chmodSync, statSync, constants as fsConstants } from "node:fs";
import { tmpdir } from "node:os";
import { refinementGuard } from "../runtime/run-evidence";
import { Workspace } from "../../../shared/types";
import { AgentDaemon } from "../daemon";
import { SpreadsheetBuilder } from "../skills/spreadsheet";
import {
  DocumentBuilder,
  parseMaxPages,
  resolveDocumentOutputs,
  type ContentBlockInput,
  type DocumentFormat,
} from "../skills/document";
import { PresentationBuilder } from "../skills/presentation";
import { FolderOrganizer } from "../skills/organizer";
import { editPdfRegion } from "../../documents/pdf-region-editor";
import {
  summarizeFormulaReport,
  type FormulaReportSummary,
} from "../../utils/document-generators/spreadsheet-formulas";
import {
  createWorkspaceFilesystemApprovalHandlers,
  resolveWorkspaceFilesystemAccessWithApproval,
} from "../../security/access-profile-paths";

/**
 * SkillTools implements high-level skills for document creation
 */
export class SkillTools {
  private spreadsheetBuilder: SpreadsheetBuilder;
  private documentBuilder: DocumentBuilder;
  private presentationBuilder: PresentationBuilder;
  private folderOrganizer: FolderOrganizer;

  constructor(
    private workspace: Workspace,
    private daemon: AgentDaemon,
    private taskId: string,
  ) {
    this.spreadsheetBuilder = new SpreadsheetBuilder(workspace);
    this.documentBuilder = new DocumentBuilder(workspace);
    this.presentationBuilder = new PresentationBuilder(workspace);
    this.folderOrganizer = new FolderOrganizer(workspace, daemon, taskId);
  }

  /**
   * Update the workspace for this tool
   * Recreates all sub-builders with the new workspace
   */
  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
    this.spreadsheetBuilder = new SpreadsheetBuilder(workspace);
    this.documentBuilder = new DocumentBuilder(workspace);
    this.presentationBuilder = new PresentationBuilder(workspace);
    this.folderOrganizer = new FolderOrganizer(workspace, this.daemon, this.taskId);
  }

  private async assertPathAllowed(
    requestedPath: string,
    operation: "read" | "write",
    label = "skill file",
  ): Promise<string> {
    if (operation === "read" && this.workspace.permissions.read === false) {
      throw new Error("Read permission not granted");
    }
    if (operation === "write" && this.workspace.permissions.write === false) {
      throw new Error("Write permission not granted");
    }

    const access = await resolveWorkspaceFilesystemAccessWithApproval(
      this.workspace,
      requestedPath,
      operation,
      label,
      createWorkspaceFilesystemApprovalHandlers(this.daemon, this.taskId, "skill_tools"),
    );
    if (access.decision !== "allow") {
      if (access.reason === "profile_filesystem_denied") {
        throw new Error(`Path is denied by the active access profile: ${access.path}`);
      }
      if (access.reason === "access_profile_unavailable") {
        throw new Error("The selected access profile is unavailable.");
      }
      if (access.reason === "outside_workspace") {
        throw new Error(`External ${label} access was not approved: ${access.path}`);
      }
      throw new Error(`Path is outside the active access profile boundary: ${access.path}`);
    }
    return access.path;
  }

  private async prepareOutputDirectory(outputPath: string): Promise<void> {
    const parent = await this.assertPathAllowed(
      path.dirname(outputPath),
      "write",
      "artifact folder",
    );
    await fs.mkdir(parent, { recursive: true });
    // Re-evaluate the destination after creating the directory (including symlinks).
    await this.assertPathAllowed(outputPath, "write", "artifact output");
  }

  /** An invited re-export can take several seconds. Keep the existing files
   * intact during rendering and recheck all destinations before replacing any. */
  private async writeExports<T>(
    paths: string[],
    build: (target: string, index: number) => Promise<T>,
    saved?: (report: T, index: number) => void,
  ): Promise<T[]> {
    const guard = refinementGuard(this.taskId, ...paths);
    const results: T[] = [];
    if (!guard) {
      for (const [i, file] of paths.entries()) {
        const report = await build(file, i);
        results.push(report);
        saved?.(report, i);
      }
      return results;
    }
    await guard();
    const directory = await fs.mkdtemp(path.join(tmpdir(), "cowork-refinement-"));
    const staged = paths.map((file, i) => path.join(directory, String(i) + path.extname(file)));
    try {
      for (const [i, file] of staged.entries()) results.push(await build(file, i));
      for (const file of paths) {
        if (file !== (await this.assertPathAllowed(file, "write", "artifact output")))
          throw new Error("The artifact destination changed during export.");
      }
      await guard();
      // No await between the final check and the copies. Preserve private
      // file modes, including when a second format is newly requested.
      for (const [i, file] of paths.entries()) {
        const original = statSync(file, { throwIfNoEntry: false });
        chmodSync(staged[i], original ? original.mode & 0o777 : 0o600);
        copyFileSync(staged[i], file, original ? 0 : fsConstants.COPYFILE_EXCL);
        saved?.(results[i], i);
      }
      return results;
    } finally {
      await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Create spreadsheet
   */
  async createSpreadsheet(input: {
    filename: string;
    sheets: Array<{
      name: string;
      data?: Any[][];
      headers?: Any[];
      rows?: Any[][];
      numberFormats?: Any[];
    }>;
  }): Promise<{
    success: boolean;
    path: string;
    formulas?: FormulaReportSummary;
    warnings?: string[];
  }> {
    if (!this.workspace.permissions.write) {
      throw new Error("Write permission not granted");
    }

    if (!Array.isArray(input.sheets) || input.sheets.length === 0) {
      throw new Error("At least one spreadsheet sheet is required.");
    }

    const sheets = input.sheets.map((sheet, index) => {
      const name = typeof sheet?.name === "string" ? sheet.name.trim() : "";
      if (!name) {
        throw new Error(`Spreadsheet sheet ${index + 1} must have a name.`);
      }

      const data = Array.isArray(sheet.data)
        ? sheet.data
        : Array.isArray(sheet.headers) && Array.isArray(sheet.rows)
          ? [sheet.headers, ...sheet.rows]
          : undefined;
      if (!data || data.some((row) => !Array.isArray(row))) {
        throw new Error(
          `Spreadsheet sheet "${name}" must provide a 2D "data" array or both "headers" and "rows" arrays.`,
        );
      }

      return {
        name,
        data,
        ...(sheet.numberFormats !== undefined ? { numberFormats: sheet.numberFormats } : {}),
      };
    });

    const filename = input.filename.endsWith(".xlsx") ? input.filename : `${input.filename}.xlsx`;

    const outputPath = await this.assertPathAllowed(
      path.join(this.workspace.path, filename),
      "write",
      "spreadsheet output",
    );

    await this.prepareOutputDirectory(outputPath);
    const [report] = await this.writeExports([outputPath], (file) =>
      this.spreadsheetBuilder.create(file, sheets),
    );
    const { formulas, warning } = summarizeFormulaReport(report.formulas);
    const warnings = [...report.warnings, ...(warning ? [warning] : [])];

    this.daemon.logEvent(this.taskId, "file_created", {
      path: filename,
      type: "spreadsheet",
      sheets: sheets.length,
      ...(report.sha256 ? { sha256: report.sha256 } : {}),
    });

    return {
      success: true,
      path: filename,
      formulas,
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /**
   * Create document. With `formats`, every listed format is written from the
   * same content and options, so a DOCX and its PDF carry identical text.
   */
  async createDocument(input: {
    filename: string;
    format?: "docx" | "pdf";
    /** Write each of these formats from the same content, e.g. ["docx", "pdf"]. */
    formats?: Array<"docx" | "pdf">;
    /** Names for the `formats` files: an array in the same order, or a map from format to name. */
    filenames?: string[] | Partial<Record<"docx" | "pdf", string>>;
    content: ContentBlockInput[];
    pageNumbers?: boolean;
    accentColor?: string;
    /** Page budget; the PDF layout is tightened to fit it. */
    maxPages?: number;
  }): Promise<{
    success: boolean;
    /** The first file written; `files` lists every file. */
    path: string;
    /** Every file this call wrote, in the order of the requested formats. */
    files: Array<{
      path: string;
      format: DocumentFormat;
      pageCount?: number;
      fittedToMaxPages?: boolean;
    }>;
    contentBlocks?: number;
    requestedBlocks?: number;
    droppedBlocks?: Array<{ index: number; type: string; reason: string }>;
    warnings?: string[];
    /** Pages in the written PDF. */
    pageCount?: number;
    /** Whether the PDF is within maxPages; only when maxPages was given for a PDF. */
    fittedToMaxPages?: boolean;
    /** Why no page count is reported for a DOCX written with maxPages. */
    pageCountNote?: string;
  }> {
    if (!this.workspace.permissions.write) {
      throw new Error("Write permission not granted");
    }

    // Log input for debugging
    const contentSummary = Array.isArray(input.content)
      ? `${input.content.length} blocks`
      : typeof input.content;
    console.log(
      `[SkillTools] createDocument called with: filename=${input.filename}, format=${input.format}, content=${contentSummary}`,
    );

    // Validate content before processing
    if (!input.content) {
      throw new Error(
        'Missing required "content" parameter. ' +
          "Please provide document content as an array of blocks, e.g.: " +
          '[{ type: "heading", text: "Title", level: 1 }, { type: "paragraph", text: "Content here" }]',
      );
    }

    // The requested names are kept exactly; only a missing extension is added.
    const outputs = resolveDocumentOutputs(input);
    const maxPages = parseMaxPages(input.maxPages);
    if (input.accentColor !== undefined && !/^#?[0-9a-f]{6}$/i.test(input.accentColor)) {
      throw new Error("accentColor must be a six-digit RGB hex color, e.g. #17324D.");
    }

    // Check every destination before writing any, so a denied path does not
    // leave one format written without the other.
    const outputPaths: string[] = [];
    for (const { filename } of outputs) {
      outputPaths.push(
        await this.assertPathAllowed(
          path.join(this.workspace.path, filename),
          "write",
          "document output",
        ),
      );
    }

    const files: Array<{
      path: string;
      format: DocumentFormat;
      pageCount?: number;
      fittedToMaxPages?: boolean;
    }> = [];
    for (const outputPath of outputPaths) await this.prepareOutputDirectory(outputPath);
    const reportWarnings: string[] = [];
    const [report] = await this.writeExports(
      outputPaths,
      (file, index) =>
        this.documentBuilder.create(file, outputs[index].format, input.content, {
          pageNumbers: input.pageNumbers === true,
          maxPages,
          accentColor: input.accentColor,
        }),
      (fileReport, index) => {
        const { filename, format } = outputs[index];
        for (const warning of fileReport.warnings) {
          const text = outputs.length > 1 ? `${filename}: ${warning}` : warning;
          if (!reportWarnings.includes(text)) reportWarnings.push(text);
        }

        // Count what was written, not what was sent: a block with nothing to
        // write is reported back instead.
        const blockCount = fileReport.renderedBlocks;
        console.log(
          `[SkillTools] Document created successfully: ${filename} with ${blockCount} content blocks`,
        );

        this.daemon.logEvent(this.taskId, "file_created", {
          path: filename,
          type: "document",
          format,
          contentBlocks: blockCount,
          ...(fileReport.sha256 ? { sha256: fileReport.sha256 } : {}),
        });
        files.push({
          path: filename,
          format,
          ...(fileReport.pageCount !== undefined ? { pageCount: fileReport.pageCount } : {}),
          ...(fileReport.fittedToMaxPages !== undefined
            ? { fittedToMaxPages: fileReport.fittedToMaxPages }
            : {}),
        });
      },
    );
    if (!report) throw new Error("No document format was requested.");

    // Every format renders the same blocks, so dropped blocks are the same for each.
    const warnings = [
      ...report.droppedBlocks.map(
        (block) =>
          `Content block ${block.index + 1} (${block.type}) was not written: ${block.reason}.`,
      ),
      ...reportWarnings,
    ];
    const pdf = files.find((file) => file.format === "pdf");
    const writesDocx = files.some((file) => file.format === "docx");
    // A requested page budget is a requirement, not a preference: a PDF that does not
    // fit is reported as a failed result (the file is kept for inspection) so the step
    // shortens the content and writes it again instead of continuing as if it fit.
    const overPageBudget = pdf?.fittedToMaxPages === false;
    return {
      success: !overPageBudget,
      ...(overPageBudget
        ? {
            error:
              `${pdf.path} has ${pdf.pageCount} pages, more than the requested maxPages ${maxPages}, ` +
              "even with the tightest readable layout. Shorten the content (trim long paragraphs, " +
              "list items and table cells, or drop a section) and call create_document again.",
          }
        : {}),
      path: files[0].path,
      files,
      contentBlocks: report.renderedBlocks,
      requestedBlocks: report.requestedBlocks,
      ...(report.droppedBlocks.length > 0 ? { droppedBlocks: report.droppedBlocks } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(pdf?.pageCount !== undefined ? { pageCount: pdf.pageCount } : {}),
      ...(pdf?.fittedToMaxPages !== undefined ? { fittedToMaxPages: pdf.fittedToMaxPages } : {}),
      ...(maxPages !== undefined && writesDocx
        ? {
            pageCountNote: pdf
              ? "DOCX page breaks are decided by the word processor that opens the file, so the DOCX " +
                "page count was not measured. The PDF written from the same content has the measured " +
                "pageCount."
              : "DOCX page breaks are decided by the word processor that opens the file, so the page " +
                "count was not measured and maxPages was not checked. When a PDF of the same content " +
                "is also requested, its pageCount is the measured length.",
          }
        : {}),
    };
  }

  /**
   * Edit an existing document with various operations
   * Supports: append (default), move_section, insert_after_section, list_sections
   */
  async editDocument(input: {
    sourcePath: string;
    destPath?: string;
    action?:
      | "append"
      | "move_section"
      | "insert_after_section"
      | "list_sections"
      | "replace_blocks";
    newContent?: Array<{
      type: string;
      text: string;
      level?: number;
      items?: string[];
      rows?: string[][];
    }>;
    blockIds?: string[];
    // For move_section action:
    sectionToMove?: string;
    afterSection?: string;
    // For insert_after_section action:
    insertAfterSection?: string;
  }): Promise<{
    success: boolean;
    path?: string;
    sectionsAdded?: number;
    message?: string;
    sections?: Array<{ number?: string; title: string; level: number }>;
  }> {
    if (!this.workspace.permissions.read) {
      throw new Error("Read permission not granted");
    }

    // Validate input
    if (!input.sourcePath) {
      throw new Error(
        'Missing required "sourcePath" parameter - the path to the existing document to edit',
      );
    }

    const action = input.action || "append";
    const inputPath = await this.assertPathAllowed(input.sourcePath, "read", "document source");
    // Editing in place is still a write. Reusing the read-checked source path
    // here would let a read-only profile mutate a document without a second
    // write-boundary evaluation.
    const outputPath =
      action === "list_sections"
        ? inputPath
        : await this.assertPathAllowed(
            input.destPath || input.sourcePath,
            "write",
            "document output",
          );

    console.log(`[SkillTools] editDocument called: action=${action}, source=${input.sourcePath}`);

    // Handle list_sections action (read-only)
    if (action === "list_sections") {
      const sections = await this.documentBuilder.listSections(inputPath);
      console.log(`[SkillTools] Listed ${sections.length} sections in ${input.sourcePath}`);
      return {
        success: true,
        path: input.sourcePath,
        sections,
        message: `Found ${sections.length} sections`,
      };
    }

    // All other actions require write permission
    if (!this.workspace.permissions.write) {
      throw new Error("Write permission not granted");
    }

    // Handle move_section action
    if (action === "move_section") {
      if (!input.sectionToMove) {
        throw new Error('Missing required "sectionToMove" parameter for move_section action');
      }
      if (!input.afterSection) {
        throw new Error('Missing required "afterSection" parameter for move_section action');
      }

      const result = await this.documentBuilder.moveSectionAfter(
        inputPath,
        outputPath,
        input.sectionToMove,
        input.afterSection,
      );

      if (!result.success) {
        throw new Error(result.message);
      }

      console.log(`[SkillTools] Section moved: ${result.message}`);

      this.daemon.logEvent(this.taskId, "file_modified", {
        path: input.destPath || input.sourcePath,
        type: "document",
        action: "move_section",
        sectionMoved: input.sectionToMove,
        afterSection: input.afterSection,
      });

      return {
        success: true,
        path: input.destPath || input.sourcePath,
        message: result.message,
      };
    }

    // Handle insert_after_section action
    if (action === "insert_after_section") {
      if (!input.insertAfterSection) {
        throw new Error(
          'Missing required "insertAfterSection" parameter for insert_after_section action',
        );
      }
      if (!input.newContent || !Array.isArray(input.newContent) || input.newContent.length === 0) {
        throw new Error(
          'Missing or empty "newContent" parameter for insert_after_section action. ' +
            "Please provide content blocks to insert.",
        );
      }

      const result = await this.documentBuilder.insertAfterSection(
        inputPath,
        outputPath,
        input.insertAfterSection,
        input.newContent,
      );

      if (!result.success) {
        throw new Error(result.message);
      }

      console.log(`[SkillTools] Content inserted after section: ${result.message}`);

      this.daemon.logEvent(this.taskId, "file_modified", {
        path: input.destPath || input.sourcePath,
        type: "document",
        action: "insert_after_section",
        afterSection: input.insertAfterSection,
        sectionsAdded: result.sectionsAdded,
      });

      return {
        success: true,
        path: input.destPath || input.sourcePath,
        sectionsAdded: result.sectionsAdded,
        message: result.message,
      };
    }

    if (action === "replace_blocks") {
      if (!input.blockIds || !Array.isArray(input.blockIds) || input.blockIds.length === 0) {
        throw new Error('Missing required "blockIds" parameter for replace_blocks action');
      }
      if (!input.newContent || !Array.isArray(input.newContent) || input.newContent.length === 0) {
        throw new Error(
          'Missing or empty "newContent" parameter for replace_blocks action. ' +
            "Please provide replacement content blocks.",
        );
      }

      const result = await this.documentBuilder.replaceBlocksById(
        inputPath,
        outputPath,
        input.blockIds,
        input.newContent,
      );

      if (!result.success) {
        throw new Error(result.message);
      }

      this.daemon.logEvent(this.taskId, "file_modified", {
        path: input.destPath || input.sourcePath,
        type: "document",
        action: "replace_blocks",
        blockIds: input.blockIds,
        sectionsAdded: result.sectionsAdded,
      });

      return {
        success: true,
        path: input.destPath || input.sourcePath,
        sectionsAdded: result.sectionsAdded,
        message: result.message,
      };
    }

    // Default action: append
    if (!input.newContent || !Array.isArray(input.newContent) || input.newContent.length === 0) {
      throw new Error(
        'Missing or empty "newContent" parameter. ' +
          "Please provide new content as an array of blocks, e.g.: " +
          '[{ type: "heading", text: "New Section", level: 2 }, { type: "paragraph", text: "Content here" }]',
      );
    }

    console.log(
      `[SkillTools] editDocument append: dest=${input.destPath || "same"}, newContent=${input.newContent.length} blocks`,
    );

    const result = await this.documentBuilder.appendToDocument(
      inputPath,
      outputPath,
      input.newContent,
    );

    console.log(
      `[SkillTools] Document edited successfully: ${outputPath} with ${result.sectionsAdded} new sections`,
    );

    this.daemon.logEvent(this.taskId, "file_modified", {
      path: input.destPath || input.sourcePath,
      type: "document",
      sectionsAdded: result.sectionsAdded,
    });

    return {
      success: true,
      path: input.destPath || input.sourcePath,
      sectionsAdded: result.sectionsAdded,
    };
  }

  async editPdfRegion(input: {
    sourcePath: string;
    destPath: string;
    pageIndex: number;
    bbox: { x: number; y: number; w: number; h: number };
    instruction: string;
  }): Promise<{ success: boolean; path: string; message?: string }> {
    if (!this.workspace.permissions.read) {
      throw new Error("Read permission not granted");
    }
    if (!this.workspace.permissions.write) {
      throw new Error("Write permission not granted");
    }
    if (!input.sourcePath || !input.destPath) {
      throw new Error("sourcePath and destPath are required");
    }
    if (!input.instruction || !input.instruction.trim()) {
      throw new Error("instruction is required");
    }

    const sourcePath = await this.assertPathAllowed(input.sourcePath, "read", "PDF source");
    const destPath = await this.assertPathAllowed(input.destPath, "write", "PDF output");
    await editPdfRegion({
      sourcePath,
      destPath,
      pageIndex: input.pageIndex,
      bbox: input.bbox,
      instruction: input.instruction,
    });

    this.daemon.logEvent(this.taskId, "file_created", {
      path: input.destPath,
      type: "document",
      format: "pdf",
      action: "edit_pdf_region",
      pageIndex: input.pageIndex,
      bbox: input.bbox,
    });

    return {
      success: true,
      path: input.destPath,
      message: "PDF region updated",
    };
  }

  /**
   * Create presentation
   */
  async createPresentation(input: {
    filename: string;
    title?: string;
    author?: string;
    audience?: string;
    tone?: string;
    visualMode?: "work" | "editorial" | "playful" | "premium" | "technical";
    styleBrief?: string;
    themeColor?: string;
    accentColor?: string;
    slides: Array<{
      title: string;
      content?: string[];
      subtitle?: string;
      imagePath?: string;
      layout?:
        | "title"
        | "titleContent"
        | "twoColumn"
        | "imageOnly"
        | "blank"
        | "section"
        | "quote"
        | "timeline"
        | "comparison"
        | "process"
        | "chart"
        | "table"
        | "product"
        | "metric"
        | "closing";
      slideType?:
        | "cover"
        | "content"
        | "image"
        | "quote"
        | "timeline"
        | "comparison"
        | "process"
        | "chart"
        | "table"
        | "section"
        | "product"
        | "metric"
        | "closing"
        | "blank";
      visualBrief?: string;
      notes?: string;
    }>;
  }): Promise<{ success: boolean; path: string; slideCount?: number; warnings?: string[] }> {
    if (!this.workspace.permissions.write) {
      throw new Error("Write permission not granted");
    }

    const filename = input.filename.endsWith(".pptx") ? input.filename : `${input.filename}.pptx`;

    const outputPath = await this.assertPathAllowed(
      path.join(this.workspace.path, filename),
      "write",
      "presentation output",
    );

    const slides = await Promise.all(
      input.slides.map(async (slide) => ({
        ...slide,
        ...(slide.imagePath
          ? {
              imagePath: await this.assertPathAllowed(
                slide.imagePath,
                "read",
                "presentation asset",
              ),
            }
          : {}),
      })),
    );

    await this.prepareOutputDirectory(outputPath);
    const [result] = await this.writeExports([outputPath], (file) =>
      this.presentationBuilder.create(file, slides, {
        title: input.title,
        author: input.author,
        audience: input.audience,
        tone: input.tone,
        visualMode: input.visualMode,
        styleBrief: input.styleBrief,
        themeColor: input.themeColor,
        accentColor: input.accentColor,
      }),
    );
    const warnings = result?.warnings ?? [];

    this.daemon.logEvent(this.taskId, "file_created", {
      path: filename,
      type: "presentation",
      slides: result?.slideCount ?? slides.length,
      ...(result?.sha256 ? { sha256: result.sha256 } : {}),
      ...(result?.previewCheck ? { previewCheck: result.previewCheck } : {}),
    });

    return {
      success: true,
      path: filename,
      ...(result ? { slideCount: result.slideCount } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /**
   * Organize folder
   */
  async organizeFolder(input: {
    path: string;
    strategy: "by_type" | "by_date";
  }): Promise<{ success: boolean; changes: number }> {
    if (!this.workspace.permissions.write) {
      throw new Error("Write permission not granted");
    }

    await this.assertPathAllowed(input.path, "write", "organizer folder");
    const changes = await this.folderOrganizer.organize(input.path, input.strategy);

    this.daemon.logEvent(this.taskId, "file_modified", {
      action: "organize",
      path: input.path,
      strategy: input.strategy,
      changes,
    });

    return {
      success: true,
      changes,
    };
  }
}
