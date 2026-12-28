import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Task, TaskEvent, Workspace } from "../../../shared/types";
import { RightPanel } from "../RightPanel";
import { AnswerTools } from "../MainContent/AnswerTools";
import { TurnOutputsRow } from "../MainContent/TurnOutputsRow";
import { repeatsFinalTurnFiles } from "../MainContent/turn-outputs";

const workspace = { id: "ws", path: "/work", name: "Work" } as Workspace;
const task = {
  id: "task",
  title: "Export orders",
  prompt: "Export orders",
  status: "completed",
} as Task;
function event(id: string, type: TaskEvent["type"], path?: string): TaskEvent {
  return { id, taskId: task.id, type, timestamp: 100, payload: path ? { path } : {} } as TaskEvent;
}
const entries = [
  event("q", "user_message"),
  event("write", "file_created", "/work/May/orders.csv"),
  event("edit", "file_modified", "June/orders.csv"),
  event("done", "task_completed"),
];
const files = [
  { path: "June/orders.csv", action: "updated" as const },
  { path: "May/orders.csv", action: "created" as const },
];

describe("one file list per finished answer", () => {
  it("folds only an identical set of full paths regardless of order", () => {
    expect(repeatsFinalTurnFiles(entries, files, workspace.path)).toBe(true);
    expect(repeatsFinalTurnFiles(entries, files)).toBe(false);
    expect(repeatsFinalTurnFiles(entries, [files[0], files[0]], workspace.path)).toBe(false);
    expect(
      repeatsFinalTurnFiles(
        entries,
        [files[0], { ...files[1], action: "deleted" }],
        workspace.path,
      ),
    ).toBe(false);
    expect(
      repeatsFinalTurnFiles(entries.concat(event("next", "user_message")), files, workspace.path),
    ).toBe(false);
    expect(
      repeatsFinalTurnFiles(
        [entries[0], entries[1], event("next", "user_message"), entries[2]],
        files,
        workspace.path,
      ),
    ).toBe(false);
  });
  it("leaves a complete, keyboard reachable file list including duplicate basenames", () => {
    const row = renderToStaticMarkup(
      <TurnOutputsRow
        files={files}
        onViewAll={() => {}}
        onOpenFile={() => {}}
        workspacePath={workspace.path}
      />,
    );
    expect(row).toContain("June/orders.csv");
    expect(row).toContain("May/orders.csv");
    expect(row).toContain('aria-label="More file actions" title="More file actions"');
    expect(row).not.toContain("Session files");
    expect(row.match(/aria-keyshortcuts="Shift\+F10"/g)).toHaveLength(2);
  });
  it("preserves explicit navigation to Files and never folds working or incomplete results", () => {
    const panel = (props: Partial<React.ComponentProps<typeof RightPanel>> = {}) =>
      renderToStaticMarkup(
        <RightPanel events={entries} task={task} workspace={workspace} {...props} />,
      );
    expect(panel()).toContain('aria-label="2 files"');
    expect(panel()).not.toContain('class="cli-file-list"');
    for (const html of [
      panel({ highlightOutputPath: files[0].path }),
      panel({ filesFocusRequest: 1 }),
      panel({ task: { ...task, status: "executing" } }),
      panel({ events: entries.concat(event("next", "user_message")) }),
    ]) {
      expect(html).toContain('class="cli-file-list"');
      expect(html).toContain("More actions for June/orders.csv");
    }
  });
  it("keeps the existing native actions in a labelled keyboard disclosure", () => {
    const tools = renderToStaticMarkup(
      <AnswerTools>
        <button type="button">Retry</button>
      </AnswerTools>,
    );
    expect(tools).toContain('aria-label="More answer actions"');
    expect(tools).toContain('aria-expanded="false"');
    expect(tools).toContain("aria-controls=");
    expect(tools).toContain('hidden=""');
    expect(tools).toContain(">Retry<");
  });
});
