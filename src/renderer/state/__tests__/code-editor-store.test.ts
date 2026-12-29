import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CODE_EDITOR_PROBLEM_EVENT,
  chooseCodeEditor,
  openInCodeEditor,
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

  it("stays quiet when it opened", async () => {
    await openInCodeEditor({ workspacePath: "/work/shop", path: "app.ts:4" });
    expect(api.openInCodeEditor).toHaveBeenCalledWith({
      workspacePath: "/work/shop",
      path: "app.ts:4",
    });
    expect(said).not.toHaveBeenCalled();
  });
});
