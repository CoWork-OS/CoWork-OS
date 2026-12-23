import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

const { reviewSpy } = vi.hoisted(() => ({ reviewSpy: vi.fn() }));

vi.mock("../../utils/pdf-review", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../utils/pdf-review")>();
  reviewSpy.mockImplementation(actual.extractPdfReviewData);
  return { ...actual, extractPdfReviewData: reviewSpy };
});

import { PDFDocument } from "pdf-lib";

import { DocumentBuilder } from "../../agent/skills/document";
import { PdfParseLimitError } from "../../utils/bounded-pdf-parser";
import { DocumentEditorSessionService } from "../DocumentEditorSessionService";
import { editPdfRegion } from "../pdf-region-editor";
import { parsePdfBuffer } from "../../utils/pdf-parser";

const tempDirs: string[] = [];

function makeWorkspace(workspacePath: string) {
  return {
    id: "ws-1",
    name: "Workspace",
    path: workspacePath,
    createdAt: Date.now(),
    permissions: {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
      allowedPaths: [],
    },
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("DocumentEditorSessionService", () => {
  it("opens the latest sibling version and lists lineage", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-doc-editor-"));
    tempDirs.push(dir);
    const original = path.join(dir, "report.pdf");
    const latest = path.join(dir, "report-v2.pdf");
    fs.writeFileSync(original, Buffer.from("original"));
    fs.writeFileSync(latest, Buffer.from("latest"));

    const service = new DocumentEditorSessionService(
      {
        findAll: async () => [makeWorkspace(dir)],
        findById: async () => makeWorkspace(dir),
      } as Any,
      { findById: vi.fn().mockReturnValue(undefined) } as Any,
      {
        findLatestByPath: vi.fn((artifactPath: string) =>
          artifactPath === fs.realpathSync(latest)
            ? {
                id: "artifact-1",
                taskId: "task-1",
                path: fs.realpathSync(latest),
                createdAt: Date.now(),
              }
            : undefined,
        ),
      } as Any,
      {} as Any,
    );

    const session = await service.openSession(original, dir);

    expect(session.currentPath).toBe(fs.realpathSync(latest));
    expect(session.versions.map((item) => item.fileName)).toEqual(["report.pdf", "report-v2.pdf"]);
    expect(session.pdfDataBase64).toBeTruthy();
    expect(session.sourceTaskId).toBe("task-1");
  });

  it("opens the selected Library PDF and preserves its source when a newer sibling exists", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-doc-editor-"));
    tempDirs.push(dir);
    const original = path.join(dir, "report.pdf");
    fs.writeFileSync(original, "selected");
    fs.writeFileSync(path.join(dir, "report-v2.pdf"), "newer");
    const source = {
      artifact: {
        id: "original",
        taskId: "source",
        path: original,
        size: 8,
        sha256: "",
        createdAt: 0,
        mimeType: "application/pdf",
      },
      workspace: makeWorkspace(dir),
      includeRelatedVersions: true,
    };
    const service = new DocumentEditorSessionService(
      {} as Any,
      { findById: vi.fn() } as Any,
      { findLatestByPath: vi.fn() } as Any,
      {} as Any,
    );
    const session = await service.openSession(original, dir, source);
    expect(session.currentPath).toBe(fs.realpathSync(original));
    expect(session.sourceTaskId).toBe("source");
    expect(session.pdfDataBase64).toBe(Buffer.from("selected").toString("base64"));
    expect(session.versions.map((v) => [v.fileName, v.isCurrent])).toEqual([
      ["report.pdf", true],
      ["report-v2.pdf", false],
    ]);
    const guest = await service.openSession(original, dir, {
      ...source,
      includeRelatedVersions: false,
    });
    expect(guest.versions.map((v) => v.fileName)).toEqual(["report.pdf"]);
  });

  it("still opens a PDF whose review summary hits a parse limit", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-doc-editor-"));
    tempDirs.push(dir);
    const original = path.join(dir, "heavy.pdf");
    fs.writeFileSync(original, Buffer.from("%PDF-1.7 heavy"));
    reviewSpy.mockRejectedValueOnce(
      new PdfParseLimitError("PDF parsing did not finish within 30 seconds"),
    );
    const service = new DocumentEditorSessionService(
      {
        findAll: async () => [makeWorkspace(dir)],
        findById: async () => makeWorkspace(dir),
      } as Any,
      { findById: vi.fn().mockReturnValue(undefined) } as Any,
      { findLatestByPath: vi.fn().mockReturnValue(undefined) } as Any,
      {} as Any,
    );

    const session = await service.openSession(original, dir);

    expect(reviewSpy).toHaveBeenCalledOnce();
    expect(session.pdfDataBase64).toBe(Buffer.from("%PDF-1.7 heavy").toString("base64"));
    expect(session.pdfReviewSummary).toBeUndefined();
  });

  it("creates a child edit task for DOCX selections when the source artifact belongs to a task", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-doc-editor-"));
    tempDirs.push(dir);
    const original = path.join(dir, "proposal.docx");
    const builder = new DocumentBuilder(makeWorkspace(dir) as Any);
    await builder.create(original, "docx", [
      { type: "heading", text: "Proposal", level: 1 },
      { type: "paragraph", text: "Original body." },
    ]);

    const createChildTask = vi
      .fn()
      .mockResolvedValue({ id: "child-1", title: "Edit proposal.pdf" });
    const createTask = vi.fn();
    const recordPointedEdit = vi.fn();
    const service = new DocumentEditorSessionService(
      {
        findAll: async () => [makeWorkspace(dir)],
        findById: async () => makeWorkspace(dir),
      } as Any,
      { findById: vi.fn().mockReturnValue({ id: "parent-1" }) } as Any,
      {
        findLatestByPath: vi.fn(() => ({
          id: "artifact-1",
          taskId: "parent-1",
          path: original,
          createdAt: Date.now(),
        })),
      } as Any,
      { createChildTask, createTask, recordPointedEdit } as Any,
    );

    const session = await service.openSession(original, dir);
    const blockId = session.docxBlocks?.[0]?.id;
    expect(blockId).toBeTruthy();
    await service.startEditTask({
      sessionId: session.sessionId,
      instruction: "Rewrite the title",
      selection: {
        kind: "docx",
        startBlockId: blockId!,
        endBlockId: blockId!,
        blockIds: [blockId!],
      },
    });

    expect(createChildTask).toHaveBeenCalledOnce();
    expect(createTask).not.toHaveBeenCalled();
    // The selected block is recorded on the edit task: anchor, instruction, and the new version.
    expect(recordPointedEdit).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: "child-1",
        surfaceType: "artifact",
        body: "Rewrite the title",
        intent: "change",
        targetRef: expect.objectContaining({
          surfaceType: "artifact",
          filePath: expect.stringMatching(/proposal\.docx$/),
          fileType: "docx",
          blockId,
        }),
        outputPath: expect.stringMatching(/proposal-v\d+\.docx$/),
      }),
    );
  });

  it("runs PDF edits directly without routing through the agent planner", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-doc-editor-"));
    tempDirs.push(dir);
    const original = path.join(dir, "sample.pdf");
    fs.writeFileSync(original, Buffer.from("original"));

    const tasks = new Map<string, Any>();
    const taskRepo = {
      create: vi.fn((task: Any) => {
        const created = {
          ...task,
          id: "task-direct-1",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        tasks.set(created.id, created);
        return created;
      }),
      findById: vi.fn((id: string) => tasks.get(id)),
      update: vi.fn((id: string, patch: Any) => {
        const next = { ...tasks.get(id), ...patch, updatedAt: Date.now() };
        tasks.set(id, next);
        return next;
      }),
    };
    const daemon = {
      createChildTask: vi.fn(),
      createTask: vi.fn(),
      logEvent: vi.fn(),
      registerArtifact: vi.fn(),
      updateTaskStatus: vi.fn((id: string, status: string) => {
        taskRepo.update(id, { status });
      }),
      completeTask: vi.fn((id: string, summary: string) => {
        taskRepo.update(id, {
          status: "completed",
          completedAt: Date.now(),
          resultSummary: summary,
        });
      }),
      failTask: vi.fn((id: string, message: string, metadata?: { failureClass?: string }) => {
        taskRepo.update(id, {
          status: "failed",
          completedAt: Date.now(),
          error: message,
          terminalStatus: "failed",
          failureClass: metadata?.failureClass,
        });
      }),
    };
    const pdfRegionEditor = {
      isAvailable: vi.fn().mockResolvedValue(true),
      edit: vi.fn().mockImplementation(async ({ destPath }: { destPath: string }) => {
        fs.writeFileSync(destPath, Buffer.from("edited"));
      }),
    };
    const service = new DocumentEditorSessionService(
      {
        findAll: async () => [makeWorkspace(dir)],
        findById: async () => makeWorkspace(dir),
      } as Any,
      taskRepo as Any,
      { findLatestByPath: vi.fn().mockReturnValue(undefined) } as Any,
      daemon as Any,
      pdfRegionEditor,
    );

    const session = await service.openSession(original, dir);
    const task = await service.startEditTask({
      sessionId: session.sessionId,
      instruction: "Make it italic",
      selection: { kind: "pdf", pageIndex: 0, x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
    });

    expect(taskRepo.create).toHaveBeenCalledOnce();
    expect(daemon.createTask).not.toHaveBeenCalled();
    expect(daemon.createChildTask).not.toHaveBeenCalled();

    await new Promise((resolve) => setTimeout(resolve, 120));

    expect(pdfRegionEditor.edit).toHaveBeenCalledOnce();
    expect(daemon.registerArtifact).toHaveBeenCalledOnce();
    expect(daemon.completeTask).toHaveBeenCalledOnce();
    expect(tasks.get(task.id)?.status).toBe("completed");
  });

  it("fails direct PDF edit tasks through the daemon terminal helper", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-doc-editor-"));
    tempDirs.push(dir);
    const original = path.join(dir, "sample.pdf");
    fs.writeFileSync(original, Buffer.from("original"));

    const tasks = new Map<string, Any>();
    const taskRepo = {
      create: vi.fn((task: Any) => {
        const created = {
          ...task,
          id: "task-direct-fail-1",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        tasks.set(created.id, created);
        return created;
      }),
      findById: vi.fn((id: string) => tasks.get(id)),
      update: vi.fn((id: string, patch: Any) => {
        const next = { ...tasks.get(id), ...patch, updatedAt: Date.now() };
        tasks.set(id, next);
        return next;
      }),
    };
    const daemon = {
      createChildTask: vi.fn(),
      createTask: vi.fn(),
      logEvent: vi.fn(),
      registerArtifact: vi.fn(),
      completeTask: vi.fn(),
      failTask: vi.fn((id: string, message: string, metadata?: { failureClass?: string }) => {
        taskRepo.update(id, {
          status: "failed",
          completedAt: Date.now(),
          error: message,
          terminalStatus: "failed",
          failureClass: metadata?.failureClass,
        });
      }),
    };
    const pdfRegionEditor = {
      edit: vi.fn().mockRejectedValue(new Error("Ghostscript not installed")),
    };
    const service = new DocumentEditorSessionService(
      {
        findAll: async () => [makeWorkspace(dir)],
        findById: async () => makeWorkspace(dir),
      } as Any,
      taskRepo as Any,
      { findLatestByPath: vi.fn().mockReturnValue(undefined) } as Any,
      daemon as Any,
      pdfRegionEditor,
    );

    const session = await service.openSession(original, dir);
    const task = await service.startEditTask({
      sessionId: session.sessionId,
      instruction: "Make it italic",
      selection: { kind: "pdf", pageIndex: 0, x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
    });

    await new Promise((resolve) => setTimeout(resolve, 120));

    expect(daemon.failTask).toHaveBeenCalledWith(
      task.id,
      "Ghostscript not installed",
      expect.objectContaining({
        terminalStatus: "failed",
        failureClass: "dependency_unavailable",
      }),
    );
    expect(tasks.get(task.id)?.status).toBe("failed");
  });

  it("applies a local PDF edit without external tooling", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-doc-editor-"));
    tempDirs.push(dir);
    const original = path.join(dir, "sample.pdf");
    const edited = path.join(dir, "sample-edited.pdf");

    const builder = new DocumentBuilder(makeWorkspace(dir) as Any);
    await builder.create(original, "pdf", [
      { type: "heading", text: "Hello world", level: 1 },
      { type: "paragraph", text: "This is a test document." },
    ]);

    const originalBytes = fs.readFileSync(original);
    await editPdfRegion({
      sourcePath: original,
      destPath: edited,
      pageIndex: 0,
      bbox: { x: 0.08, y: 0.08, w: 0.45, h: 0.18 },
      instruction: "make the selected text italic",
      selectionText: "Hello world",
    });

    const editedBytes = fs.readFileSync(edited);
    expect(editedBytes.equals(originalBytes)).toBe(false);
    const parsed = await parsePdfBuffer(editedBytes);
    expect(parsed.text).toContain("Hello world");
  });
  it("allocates beyond the highest existing suffix when versions have gaps", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-version-gap-"));
    tempDirs.push(dir);
    const original = path.join(dir, "report.pdf");
    const latest = path.join(dir, "report-v3.pdf");
    fs.writeFileSync(original, "original");
    fs.writeFileSync(latest, "current");
    const service = new DocumentEditorSessionService(
      { findAll: async () => [makeWorkspace(dir)] } as Any,
      {} as Any,
      { findLatestByPath: async () => undefined } as Any,
      {} as Any,
    );
    expect(await (service as Any).buildNextVersionPath(latest)).toBe(
      path.join(fs.realpathSync(dir), "report-v4.pdf"),
    );
    expect(fs.readFileSync(latest, "utf8")).toBe("current");
  });

  it("refuses to overwrite a PDF destination created after version allocation", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-pdf-exclusive-"));
    tempDirs.push(dir);
    const sourcePath = path.join(dir, "source.pdf");
    const destPath = path.join(dir, "source-v2.pdf");
    const pdf = await PDFDocument.create();
    pdf.addPage([600, 800]);
    fs.writeFileSync(sourcePath, await pdf.save());
    fs.writeFileSync(destPath, "existing version");
    await expect(
      editPdfRegion({
        sourcePath,
        destPath,
        pageIndex: 0,
        bbox: { x: 0.1, y: 0.1, w: 0.6, h: 0.3 },
        instruction: "make italic",
        selectionText: "Hello",
      }),
    ).rejects.toMatchObject({ code: "EEXIST" });
    expect(fs.readFileSync(destPath, "utf8")).toBe("existing version");
  });

  it.each([
    ["İstanbul şehrinde", "make italic"],
    ["Привет мир", "make bold"],
    ["你好世界", "make italic"],
  ])("preserves Unicode text %s in a formatted PDF edit", async (selectionText, instruction) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-pdf-unicode-"));
    tempDirs.push(dir);
    const sourcePath = path.join(dir, "source.pdf");
    const destPath = path.join(dir, "source-v2.pdf");
    const pdf = await PDFDocument.create();
    pdf.addPage([600, 800]);
    fs.writeFileSync(sourcePath, await pdf.save());
    await editPdfRegion({
      sourcePath,
      destPath,
      pageIndex: 0,
      bbox: { x: 0.1, y: 0.1, w: 0.6, h: 0.3 },
      instruction,
      selectionText,
    });
    const parsed = await parsePdfBuffer(fs.readFileSync(destPath));
    expect(parsed.text).toContain(selectionText);
  });
});
