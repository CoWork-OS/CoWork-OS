/**
 * Which app a window belongs to, for the approval card and "Always allow".
 *
 * Windows name themselves, so nothing here trusts a window's own title or class to give access.
 * The running program decides. "Always allow" is offered only for an app that the system
 * installed with an entry of its own and only an administrator can replace: a package, a
 * system-wide Flatpak app or a snap. A program in the person's own folders, a script and an app
 * that needs a warning are asked about in each task.
 * What a window says about itself can add a warning, never remove one.
 */

import * as fsPromises from "fs/promises";
import * as path from "path";
import type { SensitiveAppCategory } from "../../../shared/approval-app-card";
import { isValidBundleId } from "../always-allowed-apps";

export interface LinuxAppIdentity {
  name: string;
  /** Set only when "Always allow" may be offered: a stable id that names this program alone. */
  bundleId?: string;
  /** Binds a consent to this program, or to this one process when it has no stable id. */
  consentKey: string;
  sensitive?: SensitiveAppCategory;
}

/** The parts of the file system this reads, so tests can describe a computer. */
export type LinuxSystem = Pick<typeof fsPromises, "readlink" | "readdir" | "realpath"> & {
  readFile(filePath: string, encoding: "utf8"): Promise<string>;
  stat(filePath: string): Promise<{ uid: number; mode: number; dev: number; ino: number }>;
};

interface DesktopEntry {
  id: string;
  name: string;
  command: string;
  /** The program the command starts, with links resolved. */
  program?: string;
  args: number;
  categories: string[];
  windowClass?: string;
  hidden: boolean;
}

/** Folders with app entries that only an administrator can change. */
const ENTRY_DIRS = [
  "/usr/share/applications",
  "/usr/local/share/applications",
  "/var/lib/flatpak/exports/share/applications",
  "/var/lib/snapd/desktop/applications",
];
const FLATPAK_APPS = "/var/lib/flatpak/app";
const PROGRAM_DIRS = ["/usr/bin", "/bin", "/usr/local/bin", "/snap/bin", "/usr/games"];
/** Folders many programs share, so a neighbour there says nothing about an app. */
const SHARED_DIRS =
  /^(\/usr(\/local)?)?\/(s?bin|games|libexec|lib(32|64|x32)?(\/[a-z0-9_]+-linux-[a-z0-9]+)?)$/;
const ENTRY_CACHE_MS = 60_000;
const MAX_ENTRIES = 5_000;

/** Programs that run other people's programs: their own name says nothing about the app. */
const INTERPRETER =
  /^(python|pypy|perl|ruby|node|nodejs|deno|bun|java|gjs|gjs-console|bash|dash|sh|zsh|fish|electron|wine[a-z0-9-]*|mono(-[a-z0-9]+)?|dotnet|php|lua|luajit|love|tclsh|wish|guile|qml(scene|-qt\d)?|dosbox(-x)?|godot.*|ld-(linux|musl).*|qemu-[a-z0-9_]+|appimage.*)[-\d.]*$/;

const PATTERNS: ReadonlyArray<readonly [SensitiveAppCategory, RegExp]> = [
  [
    "passwords",
    /keepass|keeweb|(^|\.)keeper|1password|bitwarden|enpass|lastpass|dashlane|nordpass|roboform|buttercup|padloc|psono|qtpass|gopass|proton[.-]?pass|password|authy|seahorse|kwalletmanager|gnome\.world\.secrets|gcr-prompter|pinentry|ssh-askpass|ksshaskpass|authenticator|yubi(key|co)|kleopatra/,
  ],
  [
    "commands",
    /terminal|konsole|xterm|uxterm|rxvt|alacritty|kitty|wezterm|ghostty|ptyxis|kgx|gnome\.console|tilix|terminator|terminology|yakuake|guake|tilda|qterminal|lxterm|termite|sakura|cosmic-term|cool-retro-term|contour|(^|\.)(st|rio|foot|blackbox|footclient|hyper|warp|tabby|zed|zeditor|cursor|windsurf|code|codium|emacs|gvim|geany|kate|idea|rider|studio|webstorm|pycharm|phpstorm|clion|goland|rubymine|rustrover|datagrip)(\d*)$|vscode|vscodium|code-(oss|insiders)|sublime|jetbrains|android-studio|gnome-builder|kdevelop/,
  ],
  [
    "files",
    /nautilus|(^|\.)(dolphin|thunar|nemo|caja|pcmanfm(-qt)?|krusader|doublecmd|spacefm)$|(^|\.)ssh$|filezilla|remmina|vinagre|krdc|vncviewer|rustdesk|anydesk|teamviewer|virt-manager|virtualbox|gnome-boxes|gnome-connections|docker|podman-desktop/,
  ],
  [
    "system",
    /gnome-control-center|org\.gnome\.settings|systemsettings|system-settings|cinnamon-settings|xfce4-settings|mate-control-center|lxqt-config|gnome-tweaks|gnome-extensions|dconf-editor|gparted|gnome-disk|partitionmanager|system-monitor|systemmonitor|ksysguard|synaptic|gnome-software|plasma-discover|software-properties|update-manager|firewall|timeshift|polkit|pkexec|yast|dnfdragora/,
  ],
];

const CATEGORY_WORDS: ReadonlyArray<readonly [SensitiveAppCategory, ReadonlySet<string>]> = [
  ["commands", new Set(["TerminalEmulator", "IDE"])],
  ["files", new Set(["FileManager", "FileTools", "RemoteAccess"])],
  ["system", new Set(["Settings", "PackageManager", "Security", "System", "Monitor"])],
];

function firstCommandWord(command: string): string {
  const words = command.match(/"(?:\\.|[^"\\])*"|\S+/g) ?? [];
  let index = 0;
  const bare = (word: string) => word.replace(/^"|"$/g, "").replace(/\\(.)/g, "$1");
  if (words[0] && /^(.*\/)?env$/.test(bare(words[0]))) index = 1;
  while (words[index] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[index])) index += 1;
  return words[index] ? bare(words[index]) : "";
}

export function parseDesktopEntry(id: string, text: string): DesktopEntry | null {
  const fields = new Map<string, string>();
  let inEntry = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("[")) {
      if (inEntry) break;
      inEntry = line.trim() === "[Desktop Entry]";
      continue;
    }
    const at = line.indexOf("=");
    if (!inEntry || at <= 0 || line.startsWith("#")) continue;
    fields.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
  const name = fields.get("Name");
  const exec = fields.get("Exec");
  if (!name || !exec || (fields.get("Type") ?? "Application") !== "Application") return null;
  return {
    id,
    name,
    command: firstCommandWord(exec),
    args: exec.split(/\s+/).filter((word) => !word.startsWith("%")).length,
    categories: (fields.get("Categories") ?? "").split(";").filter(Boolean),
    windowClass: fields.get("StartupWMClass") || undefined,
    hidden: fields.get("NoDisplay") === "true" || fields.get("Hidden") === "true",
  };
}

const same = (a: string | undefined, b: string | undefined) =>
  Boolean(a) && Boolean(b) && a!.toLowerCase() === b!.toLowerCase();

export class LinuxAppIdentifier {
  private entries: { at: number; list: Promise<DesktopEntry[]> } | null = null;
  private readonly known = new Map<string, LinuxAppIdentity>();

  constructor(
    private readonly system: LinuxSystem = fsPromises as unknown as LinuxSystem,
    private readonly own: { pid: number; program: string } = {
      pid: process.pid,
      program: process.execPath,
    },
  ) {}

  /** `windowClass` is the name the window gives itself. */
  async identify(pid: number, windowClass = ""): Promise<LinuxAppIdentity> {
    const [started, link] = await Promise.all([
      this.startTime(pid),
      this.system.readlink(`/proc/${pid}/exe`).then(String, () => ""),
    ]);
    // A process can turn into another program, so the program is part of the key.
    const key = `${pid}:${started}:${link}:${windowClass}`;
    const known = started ? this.known.get(key) : undefined;
    if (known) return known;
    const identity = await this.resolve(pid, started, link, windowClass);
    if (started) {
      if (this.known.size > 500) this.known.clear();
      this.known.set(key, identity);
    }
    return identity;
  }

  private async resolve(
    pid: number,
    started: string,
    link: string,
    windowClass: string,
  ): Promise<LinuxAppIdentity> {
    const processKey = `process:${pid}:${started}`;
    const program = link.replace(/ \(deleted\)$/, "");
    if (pid === this.own.pid || (program && program === this.own.program)) {
      return { name: "CoWork OS", consentKey: "cowork-os", sensitive: "cowork" };
    }
    const flatpak = await this.flatpakId(pid);
    const snap = /^\/snap\/([a-z0-9-]+)\/[^/]+\//.exec(program)?.[1];
    const file = path.posix.basename(program);
    const interpreter = INTERPRETER.test(file);
    const script = interpreter ? await this.scriptOf(pid) : "";
    const { entry, certain } = this.bestEntry(await this.desktopEntries(), {
      program: interpreter ? script : program,
      flatpak,
      snap,
      windowClass,
    });
    let id: string | undefined;
    if (interpreter || !certain || link !== program) id = undefined;
    else if (flatpak) {
      // The app's own files say which app it is, so the running file has to be the installed one.
      const file = /^\/app\/(.+)$/.exec(program)?.[1];
      const installed = await this.system
        .realpath(`${FLATPAK_APPS}/${flatpak}/current/active/files/${file}`)
        .catch(() => "");
      if (file && (await this.isSystemProgram(pid, String(installed)))) id = `flatpak.${flatpak}`;
    } else if (await this.isSystemProgram(pid, program)) {
      id = snap ? `snap.${snap}` : program.slice(1).replaceAll("/", ".");
    }
    const name =
      (flatpak && !id ? flatpak : entry?.name) ||
      flatpak ||
      snap ||
      (interpreter ? path.posix.basename(script).replace(/\.[a-z]{1,3}$/, "") : file) ||
      windowClass ||
      "Unknown app";
    const sensitive = categoryOf(
      [flatpak, snap, file, path.posix.basename(script), windowClass, entry?.id, entry?.command],
      entry?.categories ?? [],
    );
    return {
      name,
      // A yes to an app without a warning doesn't cover a window of it that needs one.
      consentKey: [id ? `app:${id}` : processKey, sensitive].filter(Boolean).join(":"),
      ...(id && !sensitive && isValidBundleId(id) ? { bundleId: id } : {}),
      ...(sensitive ? { sensitive } : {}),
    };
  }

  /** When the process started, so a reused process number is a different app. */
  private async startTime(pid: number): Promise<string> {
    const text = await this.system.readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
    // The second field is the program's name in brackets and can hold spaces.
    return text.slice(text.lastIndexOf(")") + 2).split(" ")[19] ?? "";
  }

  private async flatpakId(pid: number): Promise<string | undefined> {
    const info = await this.system
      .readFile(`/proc/${pid}/root/.flatpak-info`, "utf8")
      .catch(() => "");
    const id = /^\[Application\][^[]*?^name=(\S+)$/m.exec(info)?.[1];
    return id && /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$/.test(id) ? id : undefined;
  }

  private async scriptOf(pid: number): Promise<string> {
    const line = await this.system.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
    const word = line
      .split("\0")
      .slice(1)
      .find((part) => part && !part.startsWith("-"));
    if (!word) return "";
    return word.startsWith("/") ? await this.system.realpath(word).catch(() => word) : word;
  }

  /** A program and all its folders belong to the administrator, and it is the one running. */
  private async isSystemProgram(pid: number, program: string): Promise<boolean> {
    if (!path.posix.isAbsolute(program)) return false;
    try {
      const running = await this.system.stat(`/proc/${pid}/exe`);
      const installed = await this.system.stat(program);
      if (running.dev !== installed.dev || running.ino !== installed.ino) return false;
      for (let at = program; ; at = path.posix.dirname(at)) {
        const info = await this.system.stat(at);
        if (info.uid !== 0 || (info.mode & 0o022) !== 0) return false;
        if (at === "/") return true;
      }
    } catch {
      return false;
    }
  }

  private async desktopEntries(): Promise<DesktopEntry[]> {
    if (!this.entries || Date.now() - this.entries.at > ENTRY_CACHE_MS) {
      this.entries = { at: Date.now(), list: this.readEntries() };
    }
    return await this.entries.list;
  }

  private async readEntries(): Promise<DesktopEntry[]> {
    const found: DesktopEntry[] = [];
    for (const dir of ENTRY_DIRS) {
      const names = await this.system.readdir(dir).catch(() => [] as string[]);
      for (const name of names) {
        if (!name.endsWith(".desktop") || found.length >= MAX_ENTRIES) continue;
        const text = await this.system.readFile(path.posix.join(dir, name), "utf8").catch(() => "");
        const entry = parseDesktopEntry(name.slice(0, -".desktop".length), text);
        if (!entry) continue;
        const program = await this.programFor(entry.command);
        found.push({ ...entry, ...(program ? { program } : {}) });
      }
    }
    return found;
  }

  private async programFor(command: string): Promise<string | undefined> {
    if (!command) return undefined;
    const candidates = command.startsWith("/")
      ? [command]
      : PROGRAM_DIRS.map((dir) => path.posix.join(dir, command));
    for (const candidate of candidates) {
      const real = await this.system.realpath(candidate).catch(() => "");
      if (real) return String(real);
    }
    return undefined;
  }

  /** `certain` when the entry starts this app, not only when a window says it belongs to it. */
  private bestEntry(
    entries: DesktopEntry[],
    app: { program: string; flatpak?: string; snap?: string; windowClass: string },
  ): { entry?: DesktopEntry; certain: boolean } {
    if (app.flatpak) {
      const entry = entries.find((candidate) => same(candidate.id, app.flatpak));
      return { entry, certain: Boolean(entry) };
    }
    if (!app.program) return { certain: false };
    const inSystemFolder = /^\/(usr|opt|bin|snap)\//.test(app.program);
    const dir = path.posix.dirname(app.program);
    const file = path.posix.basename(app.program);
    const shared = SHARED_DIRS.test(dir);
    const claimed = (entry: DesktopEntry) =>
      same(entry.windowClass, app.windowClass) || same(entry.id, app.windowClass);
    const match = (entry: DesktopEntry): number => {
      if (entry.program === app.program) return 4;
      if (!shared && entry.program && path.posix.dirname(entry.program) === dir) return 3;
      // Only a program in a system folder takes a name by its file name or the window's claim.
      if (!inSystemFolder) return 0;
      if (app.snap) return entry.id.startsWith(`${app.snap}_`) ? 2 : 0;
      if (same(path.posix.basename(entry.command), file)) return 2;
      return claimed(entry) ? 1 : 0;
    };
    const best = entries
      .map((entry) => ({ entry, score: match(entry) }))
      .filter(({ score }) => score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          Number(claimed(b.entry)) - Number(claimed(a.entry)) ||
          Number(a.entry.hidden) - Number(b.entry.hidden) ||
          a.entry.args - b.entry.args ||
          a.entry.id.localeCompare(b.entry.id),
      )[0];
    return { entry: best?.entry, certain: (best?.score ?? 0) >= 2 };
  }
}

function categoryOf(
  names: Array<string | undefined>,
  categories: string[],
): SensitiveAppCategory | undefined {
  const texts = names.filter((name): name is string => Boolean(name)).map((n) => n.toLowerCase());
  return (
    PATTERNS.find(([, pattern]) => texts.some((text) => pattern.test(text)))?.[0] ??
    CATEGORY_WORDS.find(([, words]) => categories.some((word) => words.has(word)))?.[0]
  );
}
