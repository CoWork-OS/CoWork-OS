import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SessionFolderContext,
  getSessionFolderState,
  usePreviewFileReader,
  type SessionFolderState,
} from "../preview-files";

afterEach(() => vi.unstubAllGlobals());

function readerFor(state: SessionFolderState) {
  const readFileForViewer = vi.fn().mockResolvedValue({ success: true });
  vi.stubGlobal("window", { electronAPI: { readFileForViewer } });
  let read!: ReturnType<typeof usePreviewFileReader>;
  const Probe = () => {
    read = usePreviewFileReader();
    return null;
  };
  renderToStaticMarkup(
    createElement(SessionFolderContext.Provider, { value: state }, createElement(Probe)),
  );
  return { read, readFileForViewer };
}

describe("getSessionFolderState", () => {
  const state = (session?: string, current?: string, missing: string | null = null) =>
    getSessionFolderState({
      sessionWorkspaceId: session,
      currentWorkspaceId: current,
      missingWorkspaceId: missing,
    });

  it("waits while the app still holds the last session's folder", () => {
    expect(state("a", "b")).toBe("pending");
    expect(state("a", undefined)).toBe("pending");
    expect(state("a", "b", "c")).toBe("pending");
  });

  it("is ready in the session's own folder, or with no session open", () => {
    expect(state("a", "a")).toBe("ready");
    expect(state("a", "a", "a")).toBe("ready");
    expect(state(undefined, "b")).toBe("ready");
  });

  it("says when the session's folder can't be opened", () => {
    expect(state("a", "b", "a")).toBe("missing");
  });
});

describe("usePreviewFileReader", () => {
  it("reads in the session's folder", async () => {
    const { read, readFileForViewer } = readerFor("ready");
    await expect(read("a.png", "/work")).resolves.toEqual({ success: true });
    expect(readFileForViewer).toHaveBeenCalledWith("a.png", "/work");
  });

  it("reads nothing in another session's folder while its own is on the way", async () => {
    const { read, readFileForViewer } = readerFor("pending");
    const settled = vi.fn();
    void read("a.png", "/other").then(settled, settled);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).not.toHaveBeenCalled();
    expect(readFileForViewer).not.toHaveBeenCalled();
  });

  it("fails without reading when the folder can't be opened", async () => {
    const { read, readFileForViewer } = readerFor("missing");
    await expect(read("a.png", "/other")).resolves.toMatchObject({ success: false });
    expect(readFileForViewer).not.toHaveBeenCalled();
  });
});
