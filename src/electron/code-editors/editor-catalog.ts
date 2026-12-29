import * as path from "node:path";

/** How an editor takes a folder, a file and a line on its command line. */
type EditorKind = "vscode" | "jetbrains" | "sublime" | "zed" | "plain";

export interface EditorSpec {
  id: string;
  name: string;
  kind: EditorKind;
  /** App bundle names on macOS, without ".app". */
  mac: readonly string[];
  /** Programs on Windows, below a Program Files folder. */
  windows?: readonly string[];
  /** Command names on Linux. */
  linux?: readonly string[];
}

const jetbrains = (
  id: string,
  name: string,
  command: string,
  editions: readonly string[] = [],
): EditorSpec => ({
  id,
  name,
  kind: "jetbrains",
  mac: [name, ...editions],
  // The folder carries the version: "JetBrains\\IntelliJ IDEA 2026.2\\bin\\idea64.exe".
  windows: [name, ...editions].flatMap((folder) => [
    `JetBrains\\${folder}*\\bin\\${command}64.exe`,
    `${folder}\\bin\\${command}64.exe`,
  ]),
  linux: [command, `${command}-ultimate`, `${command}-professional`, `${command}-community`],
});

/**
 * The only programs "Open in …" can start. A name that isn't here is refused, so nothing the
 * renderer, a workspace or an agent says can pick another one.
 */
export const EDITORS: readonly EditorSpec[] = [
  {
    id: "vscode",
    name: "VS Code",
    kind: "vscode",
    mac: ["Visual Studio Code"],
    windows: ["Microsoft VS Code\\Code.exe"],
    linux: ["code"],
  },
  {
    id: "cursor",
    name: "Cursor",
    kind: "vscode",
    mac: ["Cursor"],
    windows: ["cursor\\Cursor.exe"],
    linux: ["cursor"],
  },
  {
    id: "zed",
    name: "Zed",
    kind: "zed",
    mac: ["Zed"],
    windows: ["Zed\\bin\\zed.exe"],
    linux: ["zed", "zeditor"],
  },
  {
    id: "windsurf",
    name: "Windsurf",
    kind: "vscode",
    mac: ["Windsurf"],
    windows: ["Windsurf\\Windsurf.exe"],
    linux: ["windsurf"],
  },
  {
    id: "vscode-insiders",
    name: "VS Code Insiders",
    kind: "vscode",
    mac: ["Visual Studio Code - Insiders"],
    windows: ["Microsoft VS Code Insiders\\Code - Insiders.exe"],
    linux: ["code-insiders"],
  },
  {
    id: "vscodium",
    name: "VSCodium",
    kind: "vscode",
    mac: ["VSCodium"],
    windows: ["VSCodium\\VSCodium.exe"],
    linux: ["codium"],
  },
  {
    id: "sublime",
    name: "Sublime Text",
    kind: "sublime",
    mac: ["Sublime Text"],
    windows: ["Sublime Text\\subl.exe", "Sublime Text 3\\subl.exe"],
    linux: ["subl"],
  },
  jetbrains("intellij", "IntelliJ IDEA", "idea", ["IntelliJ IDEA Ultimate", "IntelliJ IDEA CE"]),
  jetbrains("webstorm", "WebStorm", "webstorm"),
  jetbrains("pycharm", "PyCharm", "pycharm", ["PyCharm Professional Edition", "PyCharm CE"]),
  jetbrains("goland", "GoLand", "goland"),
  jetbrains("rustrover", "RustRover", "rustrover"),
  jetbrains("phpstorm", "PhpStorm", "phpstorm"),
  jetbrains("rubymine", "RubyMine", "rubymine"),
  jetbrains("clion", "CLion", "clion"),
  jetbrains("rider", "Rider", "rider"),
  { id: "nova", name: "Nova", kind: "plain", mac: ["Nova"] },
  { id: "bbedit", name: "BBEdit", kind: "plain", mac: ["BBEdit"] },
  // A source editor too, but few folders are Xcode projects: last, unless it was used last.
  { id: "xcode", name: "Xcode", kind: "plain", mac: ["Xcode"] },
];

export interface EditorPlace {
  /** The folder the file belongs to: the project, or the session's checkout. */
  root: string;
  file?: string;
  line?: number;
  column?: number;
}

/** The program and arguments that show `place`. Every path in `place` is absolute. */
export function launchPlan(
  spec: Pick<EditorSpec, "kind">,
  program: string,
  place: EditorPlace,
  platform: NodeJS.Platform,
): { file: string; args: string[] } {
  const { root, file, line, column } = place;
  const position = line ? `:${line}${column ? `:${column}` : ""}` : "";
  const args = !file
    ? [root]
    : spec.kind === "vscode"
      ? [root, ...(line ? ["--goto"] : []), file + position]
      : spec.kind === "jetbrains"
        ? [root, ...(line ? ["--line", String(line)] : []), file]
        : spec.kind === "plain"
          ? [file]
          : [root, file + position];
  if (platform !== "darwin") return { file: program, args };

  // `open` starts the app with the person's own environment, never CoWork's.
  const open = "/usr/bin/open";
  if (!file || spec.kind === "plain") return { file: open, args: ["-a", program, ...args] };
  if (spec.kind === "sublime")
    return { file: path.posix.join(program, "Contents/SharedSupport/bin/subl"), args };
  // Zed's own command: a zed:// link would leave out the project.
  if (spec.kind === "zed") return { file: path.posix.join(program, "Contents/MacOS/cli"), args };
  // With -n the arguments reach an app that is already running, which then shows the file.
  return { file: open, args: ["-n", "-a", program, "--args", ...args] };
}
