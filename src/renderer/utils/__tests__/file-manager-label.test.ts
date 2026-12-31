import { afterEach, describe, expect, it, vi } from "vitest";
import { showInFileManagerLabel } from "../file-manager-label";

describe("showInFileManagerLabel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["darwin", "Show in Finder"],
    ["win32", "Show in File Explorer"],
    ["linux", "Show in folder"],
  ])("names the file manager of %s", (platform, label) => {
    vi.stubGlobal("window", { electronAPI: { getPlatform: () => platform } });
    expect(showInFileManagerLabel()).toBe(label);
  });
});
