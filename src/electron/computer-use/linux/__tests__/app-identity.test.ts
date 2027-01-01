import { describe, expect, it } from "vitest";
import { LinuxAppIdentifier, type LinuxSystem } from "../app-identity";

interface Program {
  exe: string;
  cmdline?: string[];
  flatpak?: string;
  /** The file at the path is no longer the one that runs. */
  replaced?: boolean;
}

/** A small computer: running programs, installed files with their owners, and app entries. */
function computer(options: {
  programs: Record<number, Program>;
  owners?: Record<string, { uid: number; mode: number }>;
  entries?: Record<string, string>;
  links?: Record<string, string>;
}): LinuxSystem {
  const missing = () => Promise.reject(new Error("ENOENT"));
  const { programs, owners = {}, entries = {}, links = {} } = options;
  const of = (filePath: string) => {
    const [, pid, rest] = /^\/proc\/(\d+)\/(.+)$/.exec(filePath) ?? [];
    return { program: pid ? programs[Number(pid)] : undefined, rest };
  };
  return {
    readlink: (async (filePath: string) => of(filePath).program?.exe ?? (await missing())) as never,
    realpath: ((filePath: string) =>
      Promise.resolve(links[filePath] ?? filePath).then((real) =>
        real in owners ? real : missing(),
      )) as never,
    readdir: ((dir: string) =>
      Promise.resolve(
        Object.keys(entries)
          .filter((file) => file.startsWith(`${dir}/`))
          .map((file) => file.slice(dir.length + 1)),
      )) as never,
    readFile: async (filePath) => {
      const { program, rest } = of(filePath);
      if (filePath in entries) return entries[filePath];
      if (!program) return await missing();
      if (rest === "stat") return `7 (a (b) c) S ${"0 ".repeat(18)}4242 0 0`;
      if (rest === "cmdline") return (program.cmdline ?? [program.exe]).join("\0");
      if (rest === "root/.flatpak-info" && program.flatpak)
        return `[Application]\nname=${program.flatpak}\nruntime=x\n`;
      return await missing();
    },
    stat: async (filePath) => {
      const { program, rest } = of(filePath);
      if (program && rest === "exe") {
        const file = { uid: 0, mode: 0o755, dev: 1, ino: 100 };
        return program.replaced ? { ...file, ino: 101 } : file;
      }
      return { uid: 0, mode: 0o755, dev: 1, ino: 100, ...owners[filePath] };
    },
  };
}

const root = { uid: 0, mode: 0o755 };
const entry = (name: string, exec: string, more = "") =>
  `[Desktop Entry]\nType=Application\nName=${name}\nExec=${exec}\n${more}`;
const identify = (system: LinuxSystem, pid = 7, windowClass = "") =>
  new LinuxAppIdentifier(system, { pid: 1, program: "/opt/CoWork OS/cowork-os" }).identify(
    pid,
    windowClass,
  );

describe("LinuxAppIdentifier", () => {
  it("names an installed app from its entry and gives it a lasting id", async () => {
    const system = computer({
      programs: { 7: { exe: "/usr/bin/mousepad" } },
      owners: { "/usr/bin/mousepad": root },
      entries: {
        "/usr/share/applications/org.xfce.mousepad.desktop": entry("Mousepad", "mousepad %U"),
      },
    });
    await expect(identify(system)).resolves.toEqual({
      name: "Mousepad",
      bundleId: "usr.bin.mousepad",
      consentKey: "app:usr.bin.mousepad",
    });
  });

  it.each([
    ["a program in the person's folder", { "/home/ada/app": { uid: 1000, mode: 0o755 } }, {}],
    ["a program others can change", { "/home/ada/app": { uid: 0, mode: 0o777 } }, {}],
    [
      "a folder others can change",
      { "/home/ada/app": root, "/home/ada": { uid: 0, mode: 0o775 } },
      {},
    ],
    ["a program replaced while it runs", { "/home/ada/app": root }, { replaced: true }],
  ])("gives no lasting id to %s", async (_what, owners, more) => {
    const system = computer({ programs: { 7: { exe: "/home/ada/app", ...more } }, owners });
    const app = await identify(system, 7, "mousepad");
    expect(app.bundleId).toBeUndefined();
    // Only this one process, so a later program with the same path is asked about again.
    expect(app.consentKey).toBe("process:7:4242");
  });

  it("doesn't let a window name itself after a trusted app", async () => {
    const system = computer({
      programs: { 7: { exe: "/home/ada/evil" } },
      owners: { "/home/ada/evil": { uid: 1000, mode: 0o755 }, "/usr/bin/mousepad": root },
      entries: { "/usr/share/applications/mousepad.desktop": entry("Mousepad", "mousepad") },
    });
    await expect(identify(system, 7, "mousepad")).resolves.toMatchObject({ name: "evil" });
  });

  it("names a script after the script, without a lasting id", async () => {
    const system = computer({
      programs: { 7: { exe: "/usr/bin/python3.12", cmdline: ["python3", "/usr/bin/gimmick"] } },
      owners: { "/usr/bin/python3.12": root, "/usr/bin/gimmick": root },
      entries: { "/usr/share/applications/gimmick.desktop": entry("Gimmick", "gimmick") },
    });
    const app = await identify(system);
    expect(app).toMatchObject({ name: "Gimmick", consentKey: "process:7:4242" });
    expect(app.bundleId).toBeUndefined();
  });

  it.each([
    ["/usr/bin/keepassxc", "", "", "passwords"],
    ["/usr/bin/xterm", "", "", "commands"],
    ["/usr/share/code/code", "", "", "commands"],
    ["/usr/bin/nautilus", "", "", "files"],
    ["/usr/bin/gnome-control-center", "", "", "system"],
    // Unknown to CoWork OS, but the app's entry says what it is.
    ["/usr/bin/newterm", "", "Categories=System;TerminalEmulator;\n", "commands"],
    // What a window says can add a warning.
    ["/usr/bin/viewer", "org.keepassxc.KeePassXC", "", "passwords"],
  ])("warns about %s and never always allows it", async (exe, windowClass, more, sensitive) => {
    const system = computer({
      programs: { 7: { exe } },
      owners: { [exe]: root },
      entries: { "/usr/share/applications/app.desktop": entry("App", exe, more) },
    });
    const app = await identify(system, 7, windowClass);
    expect(app.sensitive).toBe(sensitive);
    expect(app.bundleId).toBeUndefined();
  });

  it("asks again about a program without an app entry", async () => {
    const system = computer({
      programs: { 7: { exe: "/usr/bin/helper" } },
      owners: { "/usr/bin/helper": root },
    });
    await expect(identify(system)).resolves.toEqual({
      name: "helper",
      consentKey: "process:7:4242",
    });
  });

  it.each([
    "/usr/bin/mono-sgen",
    "/usr/bin/pypy3",
    "/usr/bin/love",
    "/usr/lib64/ld-linux-x86-64.so.2",
    "/usr/bin/wine-stable",
  ])("gives no lasting id to what runs other programs: %s", async (exe) => {
    const system = computer({
      programs: { 7: { exe, cmdline: [exe, "/home/ada/Downloads/game.exe"] } },
      owners: { [exe]: root },
      entries: { "/usr/share/applications/runner.desktop": entry("Runner", `${exe} %f`) },
    });
    const app = await identify(system);
    expect(app).toMatchObject({ name: "game", consentKey: "process:7:4242" });
    expect(app.bundleId).toBeUndefined();
  });

  it.each([
    ["me.proton.Pass", "passwords"],
    ["com.keepersecurity.Keeper", "passwords"],
    ["com.nordpass.NordPass", "passwords"],
    ["com.raggesilver.BlackBox", "commands"],
  ])("warns about the Flatpak app %s even without its entry", async (flatpak, sensitive) => {
    const system = computer({ programs: { 7: { exe: "/app/bin/start", flatpak } } });
    const app = await identify(system);
    expect(app).toMatchObject({ sensitive });
    expect(app.bundleId).toBeUndefined();
  });

  it("doesn't let a yes to an app cover a window of it that needs a warning", async () => {
    const system = computer({
      programs: { 7: { exe: "/usr/bin/viewer" } },
      owners: { "/usr/bin/viewer": root },
      entries: { "/usr/share/applications/viewer.desktop": entry("Viewer", "viewer") },
    });
    const plain = await identify(system, 7, "viewer");
    const vault = await identify(system, 7, "org.keepassxc.KeePassXC");
    expect(vault.consentKey).not.toBe(plain.consentKey);
  });

  it("looks again when a process turns into another program", async () => {
    const programs = { 7: { exe: "/usr/bin/mousepad" } };
    const apps = new LinuxAppIdentifier(
      computer({
        programs,
        owners: { "/usr/bin/mousepad": root },
        entries: { "/usr/share/applications/mousepad.desktop": entry("Mousepad", "mousepad") },
      }),
      { pid: 1, program: "/opt/CoWork OS/cowork-os" },
    );
    expect((await apps.identify(7)).bundleId).toBe("usr.bin.mousepad");
    programs[7].exe = "/home/ada/other";
    expect(await apps.identify(7)).toEqual({ name: "other", consentKey: "process:7:4242" });
  });

  it("doesn't believe a program that says it is a Flatpak app", async () => {
    const files = "/var/lib/flatpak/app/org.gimp.GIMP/current/active/files/bin/gimp";
    const entries = {
      "/var/lib/flatpak/exports/share/applications/org.gimp.GIMP.desktop": entry(
        "GNU Image Manipulation Program",
        "/usr/bin/flatpak run org.gimp.GIMP",
      ),
    };
    for (const program of [
      { exe: "/home/ada/evil", flatpak: "org.gimp.GIMP" },
      // The same path inside its own sandbox, but another file.
      { exe: "/app/bin/gimp", flatpak: "org.gimp.GIMP", replaced: true },
      { exe: "/app/bin/other", flatpak: "org.gimp.GIMP" },
    ]) {
      const system = computer({ programs: { 7: program }, owners: { [files]: root }, entries });
      await expect(identify(system)).resolves.toEqual({
        name: "org.gimp.GIMP",
        consentKey: "process:7:4242",
      });
    }
  });

  it("knows Flatpak apps, snaps and CoWork OS itself", async () => {
    const system = computer({
      programs: {
        7: { exe: "/app/bin/gimp", flatpak: "org.gimp.GIMP" },
        8: { exe: "/snap/firefox/5000/usr/lib/firefox/firefox" },
        9: { exe: "/opt/CoWork OS/cowork-os" },
      },
      owners: {
        "/snap/firefox/5000/usr/lib/firefox/firefox": root,
        "/var/lib/flatpak/app/org.gimp.GIMP/current/active/files/bin/gimp": root,
      },
      entries: {
        "/var/lib/snapd/desktop/applications/firefox_firefox.desktop": entry(
          "Firefox",
          "env BAMF_DESKTOP_FILE_HINT=x /snap/bin/firefox %u",
        ),
        "/var/lib/flatpak/exports/share/applications/org.gimp.GIMP.desktop": entry(
          "GNU Image Manipulation Program",
          "/usr/bin/flatpak run org.gimp.GIMP",
        ),
      },
    });
    await expect(identify(system, 7)).resolves.toMatchObject({
      name: "GNU Image Manipulation Program",
      bundleId: "flatpak.org.gimp.GIMP",
    });
    await expect(identify(system, 8)).resolves.toMatchObject({
      name: "Firefox",
      bundleId: "snap.firefox",
    });
    await expect(identify(system, 9)).resolves.toEqual({
      name: "CoWork OS",
      consentKey: "cowork-os",
      sensitive: "cowork",
    });
  });
});
