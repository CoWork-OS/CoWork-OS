import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { CodeEditorState } from "../../shared/code-editors";
import { withoutVaultTokens } from "../security/secret-references/secret-cli";
import { createLogger } from "../utils/logger";
import { EDITORS, launchPlan, type EditorPlace, type EditorSpec } from "./editor-catalog";

const log = createLogger("CodeEditors");
const FRESH_MS = 20_000;

type Installed = { spec: EditorSpec; program: string };

export interface CodeEditorsDeps {
  loadChosen(): string | null | undefined;
  saveChosen(id: string | null): void;
  platform?: NodeJS.Platform;
  home?: string;
  env?: NodeJS.ProcessEnv;
  exists?(file: string): Promise<boolean>;
  readdir?(folder: string): Promise<string[]>;
  /** When each app was last used, in the order asked; undefined when unknown. */
  lastUsed?(apps: string[]): Promise<Array<number | undefined>>;
  launch?(file: string, args: string[], env: NodeJS.ProcessEnv): Promise<void>;
}

/** Our own process settings would change how another Electron or Node app starts. */
export function editorEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(withoutVaultTokens(source)).filter(
      ([key]) => !/^(?:ELECTRON_|COWORK_|VSCODE_|NODE_OPTIONS$|NODE_ENV$)/i.test(key),
    ),
  );
}

function macLastUsed(apps: string[]): Promise<Array<number | undefined>> {
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/mdls",
      ["-raw", "-name", "kMDItemLastUsedDate", ...apps],
      { timeout: 3_000 },
      (_error, stdout) => {
        const values = String(stdout || "").split("\0");
        resolve(apps.map((_app, index) => Date.parse(values[index] ?? "") || undefined));
      },
    );
  });
}

function launchProgram(file: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env, cwd: os.homedir(), detached: true, stdio: "ignore" });
    // `open` answers at once; an editor started directly keeps running.
    const settled = setTimeout(resolve, 4_000);
    child.once("error", (error) => {
      clearTimeout(settled);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(settled);
      if (code) reject(new Error(`exit code ${code}`));
      else resolve();
    });
    child.unref();
  });
}

/** Finds the code editors on this computer and opens a folder or file in one. */
export class CodeEditors {
  private found: { at: number; editors: Promise<Installed[]> } | undefined;

  constructor(private readonly deps: CodeEditorsDeps) {}

  private get platform() {
    return this.deps.platform ?? process.platform;
  }

  private exists(file: string): Promise<boolean> {
    if (this.deps.exists) return this.deps.exists(file);
    return fs.access(file).then(
      () => true,
      () => false,
    );
  }

  private async candidates(spec: EditorSpec): Promise<string[]> {
    const env = this.deps.env ?? process.env;
    const home = this.deps.home ?? os.homedir();
    if (this.platform === "darwin")
      return spec.mac.flatMap((name) => [
        path.posix.join("/Applications", `${name}.app`),
        path.posix.join(home, "Applications", `${name}.app`),
      ]);
    if (this.platform === "win32") {
      const local = env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, "Programs");
      const bases = [local, env.ProgramFiles, env["ProgramFiles(x86)"]].filter(
        (base): base is string => Boolean(base),
      );
      const files = bases.flatMap((base) =>
        (spec.windows ?? []).map((relative) => path.win32.join(base, relative)),
      );
      return (await Promise.all(files.map((file) => this.versions(file)))).flat();
    }
    const folders = [
      "/usr/bin",
      "/usr/local/bin",
      "/snap/bin",
      path.posix.join(home, ".local/bin"),
    ];
    return (spec.linux ?? []).flatMap((command) =>
      folders.map((folder) => path.posix.join(folder, command)),
    );
  }

  /** "…\\IntelliJ IDEA*\\bin\\idea64.exe" as the installed versions, newest first. */
  private async versions(pattern: string): Promise<string[]> {
    const [before, after] = pattern.split("*");
    if (after === undefined) return [pattern];
    const folder = path.win32.dirname(before);
    const prefix = path.win32.basename(before);
    const names = await (this.deps.readdir ?? fs.readdir)(folder).catch(() => []);
    return names
      .filter((name) => name.startsWith(prefix) && /^[\d. ]*$/.test(name.slice(prefix.length)))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((name) => path.win32.join(folder, name) + after);
  }

  private async find(): Promise<Installed[]> {
    const found = await Promise.all(
      EDITORS.map(async (spec) => {
        for (const program of await this.candidates(spec))
          if (await this.exists(program)) return { spec, program };
        return undefined;
      }),
    );
    const editors = found.filter((item): item is Installed => Boolean(item));
    if (this.platform !== "darwin" || editors.length < 2) return editors;
    const used = await (this.deps.lastUsed ?? macLastUsed)(editors.map((item) => item.program));
    return editors
      .map((item, index) => ({ item, at: used[index] ?? 0 }))
      .sort((a, b) => b.at - a.at)
      .map(({ item }) => item);
  }

  private installed(): Promise<Installed[]> {
    const now = Date.now();
    if (!this.found || now - this.found.at > FRESH_MS)
      this.found = { at: now, editors: this.find() };
    return this.found.editors;
  }

  private async pick(): Promise<{ all: Installed[]; chosen: string | null; current?: Installed }> {
    const all = await this.installed();
    const saved = this.deps.loadChosen() ?? null;
    // An editor that was removed gives way to the automatic choice.
    const own = all.find((item) => item.spec.id === saved);
    return { all, chosen: own ? saved : null, current: own ?? all[0] };
  }

  async state(): Promise<CodeEditorState> {
    const { all, chosen, current } = await this.pick();
    const shown = ({ spec }: Installed) => ({ id: spec.id, name: spec.name });
    return {
      editors: all.map(shown).sort((a, b) => a.name.localeCompare(b.name)),
      chosen,
      current: current ? shown(current) : null,
    };
  }

  async choose(id: string | null): Promise<CodeEditorState> {
    if (id !== null && !(await this.installed()).some((item) => item.spec.id === id))
      throw new Error("That editor isn't installed on this computer.");
    this.deps.saveChosen(id);
    return this.state();
  }

  /** `named` is the editor the menu showed: the last used one may have changed since. */
  async open(place: EditorPlace, named?: string): Promise<void> {
    const picked = await this.pick();
    const current = named ? picked.all.find((item) => item.spec.id === named) : picked.current;
    if (!current && named) throw new Error("That editor isn't installed on this computer.");
    if (!current) throw new Error("CoWork OS found no code editor on this computer.");
    const plan = launchPlan(current.spec, current.program, place, this.platform);
    try {
      await (this.deps.launch ?? launchProgram)(
        plan.file,
        plan.args,
        editorEnvironment(this.deps.env ?? process.env),
      );
    } catch (error) {
      log.warn(`Could not start ${current.spec.name}.`, error);
      // It may have been moved or removed since the last look.
      this.found = undefined;
      throw new Error(`Couldn't open ${current.spec.name}.`, { cause: error });
    }
  }
}
