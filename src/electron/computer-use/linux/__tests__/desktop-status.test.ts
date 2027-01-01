import { mkdtemp, rm, writeFile } from "fs/promises";
import { createHash } from "crypto";
import { tmpdir } from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { LinuxDriverFileError, resolveLinuxDriver } from "../driver-binary";
import {
  describeLinuxDesktop,
  driverFileState,
  linuxDesktopProblem,
  linuxSession,
} from "../desktop-status";

const checks = (capture: string, accessibility: string) => [
  { name: "screen_capture_capability", status: capture },
  { name: "ax_capability", status: accessibility },
];

describe("Linux desktop state", () => {
  it("tells X11, Wayland and no desktop apart", () => {
    expect(linuxSession({ DISPLAY: ":0" })).toBe("x11");
    expect(linuxSession({ DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" })).toBe("wayland");
    expect(
      linuxSession({ DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", XDG_SESSION_TYPE: "x11" }),
    ).toBe("x11");
    expect(linuxSession({})).toBe("none");
  });

  it("is ready on X11 and limited on Wayland", () => {
    expect(describeLinuxDesktop("x11", checks("pass", "pass")).kind).toBe("ready");
    const wayland = describeLinuxDesktop("wayland", checks("pass", "pass"));
    expect(wayland.kind).toBe("limited");
    expect(wayland.detail).toMatch(/can't press keys, scroll, drag/);
    expect(linuxDesktopProblem(wayland)).toBeNull();
  });

  it("names the missing package", () => {
    const state = describeLinuxDesktop("x11", checks("pass", "fail"));
    expect(state.kind).toBe("missing");
    expect(state.fix).toContain("at-spi2-core");
    expect(linuxDesktopProblem(state)).toContain("at-spi2-core");
  });

  it("says when the session can't do it, also when a check is absent", () => {
    expect(describeLinuxDesktop("wayland", checks("fail", "pass"))).toMatchObject({
      kind: "unavailable",
      title: "Not possible in this Wayland session",
    });
    expect(describeLinuxDesktop("x11", []).kind).toBe("unavailable");
  });

  it("says that GNOME and KDE on Wayland show no single window", () => {
    // What the driver reports there: its check passes, but only for the whole screen.
    const portal = {
      name: "screen_capture_capability",
      status: "pass",
      message:
        "Wayland session: no native screencopy globals, but xdg-desktop-portal Screenshot is reachable; capture will go through the portal (one consent prompt per session).",
    };
    const others = (backend: string) => [
      { name: "ax_capability", status: "pass" },
      { name: "wayland_backend", status: backend },
    ];
    const state = describeLinuxDesktop("wayland", [portal, ...others("fail")]);
    expect(state).toMatchObject({
      kind: "unavailable",
      title: "Not possible in this Wayland session",
    });
    expect(linuxDesktopProblem(state)).toMatch(/choose an X11/);
    // A helper in the desktop, or a desktop that hands out windows itself, makes it possible.
    expect(describeLinuxDesktop("wayland", [portal, ...others("pass")]).kind).toBe("limited");
    const native = {
      ...portal,
      message: "Wayland session: ext-image-copy-capture-v1 advertised; capture is functional.",
    };
    expect(describeLinuxDesktop("wayland", [native, ...others("fail")]).kind).toBe("limited");
  });

  it("tells a missing part from a processor that isn't supported", () => {
    expect(driverFileState("x11", new LinuxDriverFileError("missing")).kind).toBe("missing");
    expect(driverFileState("x11", new LinuxDriverFileError("changed")).kind).toBe("missing");
    expect(driverFileState("x11", new LinuxDriverFileError("unsupported")).kind).toBe(
      "unavailable",
    );
  });
});

describe("resolveLinuxDriver", () => {
  let dir = "";
  afterEach(async () => await rm(dir, { recursive: true, force: true }));

  it("accepts only the pinned file, also after a change while the app runs", async () => {
    dir = await mkdtemp(path.join(tmpdir(), "linux-driver-"));
    const file = path.join(dir, "cua-driver");
    const hash = createHash("sha256").update("driver").digest("hex");
    await expect(resolveLinuxDriver([file], hash)).rejects.toMatchObject({ problem: "missing" });
    await writeFile(file, "driver");
    await expect(resolveLinuxDriver([file], hash)).resolves.toBe(file);
    await writeFile(file, "changed driver");
    await expect(resolveLinuxDriver([file], hash)).rejects.toMatchObject({ problem: "changed" });
    await expect(resolveLinuxDriver([file], "")).rejects.toMatchObject({ problem: "unsupported" });
  });
});
