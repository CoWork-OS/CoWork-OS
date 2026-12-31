import { describe, expect, it, vi } from "vitest";
import { opensInCodeEditor, splitFilePosition } from "../../../shared/code-editors";
import { CodeEditors, editorEnvironment, type CodeEditorsDeps } from "../CodeEditors";
import { launchPlan } from "../editor-catalog";

const vscode = "/Applications/Visual Studio Code.app";
const cursor = "/Users/dana/Applications/Cursor.app";
const root = "/work/shop";
const file = "/work/shop/src/app.ts";

describe("file positions", () => {
  it("reads a line and column off a link, and leaves other names alone", () => {
    expect(splitFilePosition("src/app.ts:42")).toEqual({ path: "src/app.ts", line: 42 });
    expect(splitFilePosition("C:\\shop\\app.ts:42:7")).toEqual({
      path: "C:\\shop\\app.ts",
      line: 42,
      column: 7,
    });
    for (const path of ["src/app.ts", "C:\\shop\\app.ts", "notes:today", "app.ts:0"])
      expect(splitFilePosition(path)).toEqual({ path });
  });

  it("offers a code editor for text, not for documents and pictures", () => {
    for (const path of ["src/app.ts:4", "Makefile", "notes.md", "logo.svg", "src/"])
      expect(opensInCodeEditor(path)).toBe(true);
    for (const path of ["report.pdf", "Plan.DOCX", "photo.png", "data.xlsx"])
      expect(opensInCodeEditor(path)).toBe(false);
  });
});

describe("how each editor is started", () => {
  const place = { root, file, line: 42 };
  it("gives a macOS app the folder, the file and the line", () => {
    const plan = (kind: Parameters<typeof launchPlan>[0]["kind"], at = place) =>
      launchPlan({ kind }, vscode, at, "darwin");
    expect(plan("vscode")).toEqual({
      file: "/usr/bin/open",
      args: ["-n", "-a", vscode, "--args", root, "--goto", `${file}:42`],
    });
    expect(plan("jetbrains").args.slice(4)).toEqual([root, "--line", "42", file]);
    expect(plan("sublime")).toEqual({
      file: `${vscode}/Contents/SharedSupport/bin/subl`,
      args: [root, `${file}:42`],
    });
    // Plain arguments: in a link, "#" would end the path.
    expect(plan("zed", { ...place, file: "/work/C#/my notes.md" })).toEqual({
      file: `${vscode}/Contents/MacOS/cli`,
      args: [root, "/work/C#/my notes.md:42"],
    });
    expect(plan("plain").args).toEqual(["-a", vscode, file]);
  });

  it("opens a folder as a document, and starts the program itself elsewhere", () => {
    for (const kind of ["vscode", "jetbrains", "sublime", "zed", "plain"] as const)
      expect(launchPlan({ kind }, cursor, { root }, "darwin")).toEqual({
        file: "/usr/bin/open",
        args: ["-a", cursor, root],
      });
    expect(launchPlan({ kind: "vscode" }, "/usr/bin/code", { root, file }, "linux")).toEqual({
      file: "/usr/bin/code",
      args: [root, file],
    });
  });

  it("keeps CoWork's own process settings and vault tokens to itself", () => {
    expect(
      editorEnvironment({
        PATH: "/usr/bin",
        ELECTRON_RUN_AS_NODE: "1",
        NODE_OPTIONS: "--inspect",
        COWORK_USER_DATA_DIR: "/tmp/x",
        BWS_ACCESS_TOKEN: "vault",
      }),
    ).toEqual({ PATH: "/usr/bin" });
  });
});

describe("the editors on this computer", () => {
  let chosen: string | null = null;
  const launch = vi.fn(async () => undefined);
  const editors = (installed: string[], more: Partial<CodeEditorsDeps> = {}) => {
    chosen = null;
    launch.mockClear();
    return new CodeEditors({
      loadChosen: () => chosen,
      saveChosen: (id) => void (chosen = id),
      platform: "darwin",
      home: "/Users/dana",
      env: {},
      exists: async (path) => installed.includes(path),
      lastUsed: async (apps) => apps.map(() => undefined),
      launch,
      ...more,
    });
  };

  it("uses the one used last until the person chooses", async () => {
    const service = editors([vscode, cursor], {
      lastUsed: async (apps) => apps.map((app) => (app === cursor ? 200 : 100)),
    });
    expect(await service.state()).toEqual({
      editors: [
        { id: "cursor", name: "Cursor" },
        { id: "vscode", name: "VS Code" },
      ],
      chosen: null,
      current: { id: "cursor", name: "Cursor" },
    });
    expect((await service.choose("vscode")).current?.name).toBe("VS Code");
    await service.open({ root });
    expect(launch).toHaveBeenCalledExactlyOnceWith("/usr/bin/open", ["-a", vscode, root], {});
    expect((await service.choose(null)).current?.name).toBe("Cursor");
  });

  it("opens the editor the menu named, even when another was used since", async () => {
    let latest = cursor;
    const service = editors([vscode, cursor], {
      lastUsed: async (apps) => apps.map((app) => (app === latest ? 200 : 100)),
    });
    const named = (await service.state()).current?.id;
    latest = vscode;
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    expect((await service.state()).current?.id).toBe("vscode");
    vi.restoreAllMocks();
    await service.open({ root }, named);
    expect(launch).toHaveBeenCalledWith("/usr/bin/open", ["-a", cursor, root], {});
    await expect(service.open({ root }, "zed")).rejects.toThrow("isn't installed");
  });

  it("refuses an editor that isn't here, and forgets one that was removed", async () => {
    const service = editors([vscode]);
    for (const id of ["cursor", "/bin/sh", "constructor"])
      await expect(service.choose(id)).rejects.toThrow("isn't installed");
    chosen = "cursor";
    expect(await service.state()).toMatchObject({ chosen: null, current: { id: "vscode" } });
    await expect(editors([]).open({ root })).rejects.toThrow("found no code editor");
  });

  it("says so when the editor doesn't start, and looks again", async () => {
    const exists = vi.fn(async (path: string) => path === vscode);
    const service = editors([], {
      exists,
      launch: () => Promise.reject(new Error("exit code 1")),
    });
    await expect(service.open({ root })).rejects.toThrow("Couldn't open VS Code.");
    const looks = exists.mock.calls.length;
    await service.state();
    expect(exists.mock.calls.length).toBeGreaterThan(looks);
  });

  it("finds programs on Windows and Linux, the newest version first", async () => {
    const jetbrains = "C:\\Program Files\\JetBrains";
    const windows = editors([], {
      platform: "win32",
      env: { ProgramFiles: "C:\\Program Files", LOCALAPPDATA: "C:\\Users\\dana\\AppData\\Local" },
      readdir: async (folder) =>
        folder === jetbrains
          ? [
              "IntelliJ IDEA 2025.3",
              "IntelliJ IDEA 2026.1",
              "IntelliJ IDEA Community Edition 2024.1",
            ]
          : [],
      exists: async (path) => path.startsWith(jetbrains),
    });
    await windows.open({ root: "C:\\shop" });
    expect(launch).toHaveBeenCalledWith(
      `${jetbrains}\\IntelliJ IDEA 2026.1\\bin\\idea64.exe`,
      ["C:\\shop"],
      expect.anything(),
    );
    const linux = editors(["/snap/bin/code"], { platform: "linux" });
    await linux.open({ root, file, line: 3 });
    expect(launch).toHaveBeenCalledWith("/snap/bin/code", [root, "--goto", `${file}:3`], {});
  });
});
