import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CODE_EDITOR_PROBLEM_EVENT,
  chooseCodeEditor,
  openInCodeEditor,
  shortcutProject,
} from "../code-editor-store";

const api = { chooseCodeEditor: vi.fn(), openInCodeEditor: vi.fn() };

describe("opening in a code editor", () => {
  const said = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    const target = new EventTarget();
    target.addEventListener(CODE_EDITOR_PROBLEM_EVENT, (event) =>
      said((event as CustomEvent).detail),
    );
    vi.stubGlobal("window", Object.assign(target, { electronAPI: api }));
    return () => vi.unstubAllGlobals();
  });

  it("says why nothing opened, without the channel's name", async () => {
    api.openInCodeEditor.mockRejectedValueOnce(
      new Error("Error invoking remote method 'code-editor:open': Error: Couldn't open Zed."),
    );
    await openInCodeEditor({ workspacePath: "/work/shop" });
    api.chooseCodeEditor.mockRejectedValueOnce(undefined);
    await chooseCodeEditor("zed");
    expect(said.mock.calls).toEqual([["Couldn't open Zed."], ["Couldn't open the editor."]]);
  });

  it("doesn't open the local project for a session that is somewhere else", () => {
    const project = { id: "p", path: "/work/shop" };
    expect(shortcutProject(false, project)).toBe("/work/shop");
    expect(shortcutProject(true, project)).toBeNull();
    expect(shortcutProject(false, { ...project, isTemp: true })).toBeNull();
    expect(shortcutProject(false, null)).toBeNull();
  });

  it("opens the editor that was named, and stays quiet", async () => {
    const cursor = { id: "cursor", name: "Cursor" };
    api.chooseCodeEditor.mockResolvedValueOnce({
      editors: [cursor],
      chosen: null,
      current: cursor,
    });
    await chooseCodeEditor(null);
    await openInCodeEditor({ workspacePath: "/work/shop", path: "app.ts:4" });
    expect(api.openInCodeEditor).toHaveBeenCalledWith({
      workspacePath: "/work/shop",
      path: "app.ts:4",
      editor: "cursor",
    });
    expect(said).not.toHaveBeenCalled();
  });
});
