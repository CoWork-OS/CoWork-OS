import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { returnsTrackerDefinition } from "../../../../shared/personal-app-examples";
import type { InstalledPersonalApp } from "../../../../shared/personal-apps";
import { AppRecordFields } from "../PersonalAppForms";
import { PersonalAppFolderImport, folderCandidateStatus } from "../PersonalAppFolderImport";
import { PersonalAppRecords } from "../PersonalAppRecords";
import {
  candidateValues,
  extractFolderSelection,
  readFolderSelection,
  saveFolderCandidate,
  type FolderCandidate,
  type FolderImportAPI,
  type ImportFile,
} from "../folder-import";

const app: InstalledPersonalApp = {
  workspaceId: "ws",
  id: "tracker",
  definition: returnsTrackerDefinition,
  revision: 2,
  pinned: false,
};
const file: ImportFile = { id: "one", name: "receipt.txt", size: 5 };
const signal = () => new AbortController().signal;
const ready = (overrides: Partial<FolderCandidate> = {}): FolderCandidate => ({
  file,
  source: "Desk lamp",
  state: "ready",
  message: "",
  selected: true,
  skipped: false,
  reviewed: false,
  extracted: {},
  entered: {},
  evidence: {},
  ...overrides,
});
const saved = { id: "r1", revision: 1, values: { item: "Edited lamp" } };
function api() {
  return {
    chooseImportFolder: vi.fn(),
    closeImportFolder: vi.fn(),
    readImportFile: vi.fn().mockResolvedValue(new TextEncoder().encode("Desk lamp")),
    findImportedSource: vi.fn().mockResolvedValue(null),
    extractImportSource: vi.fn().mockResolvedValue({
      status: "extracted",
      draft: { values: { item: "Lamp" }, evidence: { item: "Desk lamp" } },
    }),
    saveRow: vi.fn().mockResolvedValue(saved),
  } satisfies FolderImportAPI;
}
afterEach(() => {
  vi.useRealTimers();
});

describe("installed app folder import", () => {
  it("reads only selected sources locally; groups matching documents and exposes existing record values", async () => {
    const host = api(),
      candidates: FolderCandidate[] = [];
    const alias = { ...file, id: "copy", name: "copy.md" };
    const existing = { ...file, id: "existing", name: "second.txt" };
    host.readImportFile
      .mockResolvedValueOnce(new TextEncoder().encode("Desk lamp \r\n"))
      .mockResolvedValueOnce(new TextEncoder().encode("Desk lamp"))
      .mockResolvedValueOnce(new TextEncoder().encode("Already saved"));
    host.findImportedSource.mockResolvedValueOnce(null).mockResolvedValueOnce(saved);
    await readFolderSelection(host, app, "folder", [file, alias, existing], signal(), (item) =>
      candidates.push(item),
    );
    expect(candidates.map((item) => item.state)).toEqual(["ready", "duplicate", "duplicate"]);
    expect(candidates[1].duplicateOfId).toBe(file.id);
    expect(candidates[2].savedRow).toBe(saved);
    expect(host.findImportedSource).toHaveBeenCalledTimes(2);
    expect(host.extractImportSource).not.toHaveBeenCalled();
    expect(host.saveRow).not.toHaveBeenCalled();
  });

  it("continues after an unreadable file and preserves successful sources for manual review", async () => {
    const host = api(),
      candidates: FolderCandidate[] = [];
    host.readImportFile.mockRejectedValueOnce(new Error("File was replaced"));
    await readFolderSelection(
      host,
      app,
      "folder",
      [file, { ...file, id: "other", name: "other.txt" }],
      signal(),
      (item) => candidates.push(item),
    );
    expect(candidates.map((item) => item.state)).toEqual(["unreadable", "ready"]);
    expect(candidates[0].message).toContain("replaced");
    expect(candidates[1].source).toBe("Desk lamp");
  });

  it("checks dedup again before dispatch, sends no skipped or deselected sources, and never saves on extraction", async () => {
    const host = api();
    const newer = ready({ file: { ...file, id: "new" }, source: "New source" });
    host.findImportedSource.mockResolvedValueOnce(saved).mockResolvedValueOnce(null);
    const patch = vi.fn();
    await extractFolderSelection(
      host,
      app,
      [ready({ selected: false }), ready({ skipped: true }), ready(), newer],
      signal(),
      patch,
    );
    expect(patch).toHaveBeenCalledWith(
      "one",
      expect.objectContaining({ state: "duplicate", savedRow: saved }),
    );
    expect(host.extractImportSource).toHaveBeenCalledTimes(1);
    expect(host.extractImportSource).toHaveBeenCalledWith({
      workspaceId: "ws",
      appId: "tracker",
      expectedRevision: 2,
      text: "New source",
    });
    expect(host.saveRow).not.toHaveBeenCalled();
  });

  it("waits for the local quota without resending to a provider, then extracts when eligible", async () => {
    vi.useFakeTimers();
    const host = api(),
      patch = vi.fn(),
      progress = vi.fn();
    host.extractImportSource.mockResolvedValueOnce({ status: "rate_limited", retryAfterMs: 1500 });
    const pending = extractFolderSelection(host, app, [ready()], signal(), patch, progress);
    await vi.advanceTimersByTimeAsync(1499);
    expect(host.extractImportSource).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledWith(file, 1500);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(host.extractImportSource).toHaveBeenCalledTimes(2);
    expect(patch).toHaveBeenCalledWith("one", expect.objectContaining({ state: "extracted" }));
  });

  it("canceling a quota wait prevents further provider or DB calls for the remaining batch", async () => {
    const host = api(),
      controller = new AbortController(),
      patch = vi.fn();
    host.extractImportSource.mockResolvedValue({ status: "rate_limited", retryAfterMs: 60000 });
    const pending = extractFolderSelection(
      host,
      app,
      [ready(), ready()],
      controller.signal,
      patch,
      (_file, delay) => {
        if (delay) controller.abort();
      },
    );
    await expect(pending).rejects.toThrow();
    expect(host.extractImportSource).toHaveBeenCalledTimes(1);
    expect(host.findImportedSource).toHaveBeenCalledTimes(1);
    expect(host.saveRow).not.toHaveBeenCalled();
  });

  it("closing while a source is in flight prevents later calls after the workspace changes", async () => {
    const host = api(),
      controller = new AbortController(),
      patch = vi.fn();
    let release!: () => void;
    let started!: () => void;
    const began = new Promise<void>((resolve) => {
      started = resolve;
    });
    host.extractImportSource.mockImplementationOnce(() => {
      started();
      return new Promise((resolve) => {
        release = () =>
          resolve({
            status: "extracted",
            draft: { values: { item: "Lamp" }, evidence: { item: "Desk lamp" } },
          });
      });
    });
    const batch = extractFolderSelection(
      host,
      app,
      [ready(), ready({ file: { ...file, id: "other" } })],
      controller.signal,
      patch,
    );
    await began;
    controller.abort();
    release();
    await expect(batch).rejects.toThrow();
    expect(patch).not.toHaveBeenCalled();
    expect(host.extractImportSource).toHaveBeenCalledTimes(1);
    expect(host.saveRow).not.toHaveBeenCalled();
  });

  it("permits manual entry after a provider failure, retains edits and associates the exact selected source on save", async () => {
    const host = api();
    host.extractImportSource.mockRejectedValueOnce(new Error("Model unavailable"));
    let item = ready({ entered: { item: "Edited lamp" } });
    await extractFolderSelection(host, app, [item], signal(), (_id, patch) => {
      item = { ...item, ...patch };
    });
    expect(item.state).toBe("failed");
    expect(host.saveRow).not.toHaveBeenCalled();
    await saveFolderCandidate(host, app, item, signal());
    expect(host.saveRow).toHaveBeenCalledWith({
      workspaceId: "ws",
      appId: "tracker",
      expectedAppRevision: 2,
      sourceName: file.name,
      sourceText: "Desk lamp",
      values: { item: "Edited lamp", status: "Purchased" },
    });
    expect(candidateValues(app, { ...item, extracted: { item: "Lamp" } }).item).toBe("Edited lamp");
    const html = renderToStaticMarkup(
      <AppRecordFields
        fields={app.definition.fields}
        values={candidateValues(app, item)}
        evidence={{ item: "Lamp" }}
        disabled={false}
        onChange={() => {}}
        isFieldEdited={() => true}
      />,
    );
    expect(html).toContain("Edited value. Original excerpt");
  });

  it("keeps a failed reviewed save individually identified and retryable", async () => {
    const host = api(),
      item = ready({ state: "save_failed", reviewed: true, entered: { item: "Lamp" } });
    expect(folderCandidateStatus(item)).toBe("Save failed");
    expect(await saveFolderCandidate(host, app, item, signal())).toEqual(saved);
  });

  it("shows candidate selection before reading and omits the native picker in an interactive app preview", () => {
    const host = api();
    const html = renderToStaticMarkup(
      <PersonalAppFolderImport
        app={app}
        folder={{
          sessionId: "session",
          folderName: "Receipts",
          files: [file],
          truncated: false,
          skipped: 0,
        }}
        api={host}
        onClose={() => {}}
      />,
    );
    expect(html).toContain('aria-label="receipt.txt"');
    expect(html).toContain("one record");
    expect(host.readImportFile).not.toHaveBeenCalled();
    const preview = renderToStaticMarkup(
      <PersonalAppRecords
        app={app}
        api={{ queryRows: vi.fn(), saveRow: vi.fn(), deleteRow: vi.fn(), extract: vi.fn() }}
        folderApi={host}
        preview
      />,
    );
    expect(preview).not.toContain("Import folder");
  });
});
