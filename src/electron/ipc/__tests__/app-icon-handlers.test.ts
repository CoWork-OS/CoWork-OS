import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const thumbnail = vi.hoisted(() => vi.fn());
const findInstalledApp = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  nativeImage: { createThumbnailFromPath: thumbnail },
}));
vi.mock("../../computer-use/installed-app", () => ({ findInstalledApp }));
import { readAppIcon } from "../app-icon-handlers";

describe("readAppIcon", () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), "app-icon-"));
    thumbnail.mockReset().mockResolvedValue({
      isEmpty: () => false,
      toDataURL: () => "data:image/png;base64,AA==",
    });
    findInstalledApp.mockReset();
  });
  afterEach(() => rm(folder, { recursive: true, force: true }));

  it("reads the icon of the app behind a link, as Safari is installed", async () => {
    const real = path.join(folder, "Real.app");
    await mkdir(real);
    await symlink(real, path.join(folder, "Safari.app"));
    findInstalledApp.mockResolvedValue(path.join(folder, "Safari.app"));
    expect(await readAppIcon({ bundleId: "com.apple.Safari", name: "Safari" })).toBe(
      "data:image/png;base64,AA==",
    );
    expect(thumbnail.mock.calls[0][0]).toBe(await realpath(real));
  });

  it("has no icon for an app it cannot find or a malformed request", async () => {
    findInstalledApp.mockResolvedValue(undefined);
    expect(await readAppIcon({ name: "Nothing" })).toBeNull();
    expect(await readAppIcon({ name: "A", path: "/etc" })).toBeNull();
    expect(thumbnail).not.toHaveBeenCalled();
  });
});
