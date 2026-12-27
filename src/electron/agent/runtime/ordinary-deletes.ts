/**
 * Which `rm` in a command is everyday work: clearing build output, previews, probes and other
 * named files. In Full access an external runtime is not asked about those. It is still asked
 * about a delete that reaches far: a home or system folder, a whole project or repository, Git's
 * own files, settings in the home folder, or a place that can't be told from the text, such as
 * `$DIR/*` when DIR may be empty.
 *
 * Security: this guards against an agent's mistakes, not against code that hides what it does;
 * such a command could delete through a script just as well. It only blanks out words for the
 * consent check. Every other rule still reads the rest of the command.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const RM = /(?<![\w./~$@%+=:\\-])(?:\\|(?:\/usr)?\/bin\/)?rm(?=[ \t]|\\\r?\n)/g;
const MAX_VALUES = 32;
/** How many entries of a folder are looked at for repositories. */
const MAX_CHILDREN = 5_000;

const HOME_FOLDERS =
  /^(?:applications|desktop|documents|downloads|library|movies|music|pictures|public|sites|videos)$/i;
/** Places in the home folder that programs fill again by themselves. */
const REFILLED = /^(?:\.cache|library\/caches|library\/developer\/xcode\/deriveddata)\/./i;

/** Stand for a `$` and for a wildcard that quotes or a backslash make plain text. */
const GIVEN_DOLLAR = "\u0001";
const GIVEN_WILDCARD = "\u0002";

/** The words after a command's name, up to where that command ends. Null when that is unclear. */
function readWords(command: string, from: number): string[] | null {
  const words: string[] = [];
  let text: string | null = null;
  let skipNext = false;
  const endWord = () => {
    if (text !== null && !skipNext) words.push(text);
    if (text !== null) skipNext = false;
    text = null;
  };
  for (let index = from; index < command.length; index += 1) {
    const char = command[index];
    if (char === "\\") {
      const next = command[(index += 1)];
      if (next === undefined) break;
      if (next === "\r" && command[index + 1] === "\n") index += 1;
      else if (next !== "\n") text = (text ?? "") + (next === "$" ? GIVEN_DOLLAR : next);
    } else if (char === "'" || char === '"') {
      const end = command.indexOf(char, index + 1);
      const inner = end < 0 ? "" : command.slice(index + 1, end);
      if (text === null && (end < 0 || /[\n;]/.test(inner))) return null;
      // The quote belongs to text around the command: `ssh host 'rm -rf build'`.
      if (end < 0 || /[\n;]/.test(inner) || (text !== null && /^[\s),\]]/.test(inner))) break;
      if (char === '"' && inner.includes("\\")) return null;
      text =
        (text ?? "") +
        (char === "'" ? inner.replaceAll("$", GIVEN_DOLLAR) : inner).replace(
          /[*?[~]|(?<!\$)\{/g,
          GIVEN_WILDCARD,
        );
      index = end;
    } else if (char === " " || char === "\t") {
      endWord();
    } else if (char === ">" || char === "<" || (char === "&" && command[index + 1] === ">")) {
      if (text !== null && /^\d$/.test(text)) text = null;
      endWord();
      while (/[<>&]/.test(command[index + 1] ?? "")) index += 1;
      skipNext = true;
    } else if (/[;&|\n)]/.test(char) || (char === "#" && text === null)) {
      break;
    } else if (char === "`" || char === "(") {
      return null;
    } else {
      text = (text ?? "") + char;
    }
  }
  endWord();
  return words;
}

/** What each variable can hold, as far as the command says. "" stands for one that is unknown. */
function readVariables(command: string): Map<string, string[]> {
  const variables = new Map<string, string[]>([
    ["HOME", [os.homedir()]],
    ["TMPDIR", [os.tmpdir()]],
    ["PWD", ["."]],
  ]);
  const add = (name: string, value: string) =>
    variables.set(name, [...new Set([...(variables.get(name) ?? []), value])]);
  const plain = (value: string) => {
    const inner = value.replace(/^(["'])(.*)\1$/, "$2");
    return /[`*?{\\\s]|\$\(/.test(inner) ? "" : inner;
  };
  const assignment =
    /(?:^|[\s;&|(])([A-Za-z_]\w*)=("[^"\n]*"|'[^'\n]*'|(?:\$\([^)]*\)|[^\s;&|()])*)/g;
  for (const [, name, value] of command.matchAll(assignment)) add(name, plain(value));
  for (const [, name, list] of command.matchAll(/\bfor\s+(\w+)\s+in\s+([^;\n]*)/g)) {
    for (const value of list.trim().split(/\s+/).slice(0, MAX_VALUES)) add(name, plain(value));
  }
  for (const [, name] of command.matchAll(/\b(?:read(?:[ \t]+-\w+)*|unset)[ \t]+([A-Za-z_]\w*)/g)) {
    add(name, "");
  }
  return variables;
}

/** Every text a word can stand for. Null when that can't be told or there are too many. */
function expand(word: string, variables: Map<string, string[]>): string[] | null {
  let texts = [word];
  for (let round = 0; round < 6; round += 1) {
    if (!texts.some((text) => text.includes("$"))) {
      return texts.map((text) => text.replaceAll(GIVEN_DOLLAR, "$"));
    }
    texts = texts.flatMap((text) => {
      const found = /\$(?:\{(\w+)\}|(\w+|[@*#?!$-]))/.exec(text);
      if (!found) return [text];
      const values = variables.get(found[1] ?? found[2]) ?? [""];
      return values.map(
        (value) => text.slice(0, found.index) + value + text.slice(found.index + found[0].length),
      );
    });
    if (texts.length > MAX_VALUES) return null;
  }
  return null;
}

/** `a/{b,c}` as `a/b` and `a/c`. */
function expandBraces(text: string): string[] {
  const found = /\{([^{}]*,[^{}]*)\}/.exec(text);
  if (!found) return [text];
  const rest = text.slice(found.index + found[0].length);
  return found[1]
    .split(",")
    .slice(0, MAX_VALUES)
    .flatMap((part) => expandBraces(text.slice(0, found.index) + part + rest));
}

const isDarwin = process.platform === "darwin";
const comparable = (value: string) => (isDarwin ? value.toLowerCase() : value);

/** The parts of a path below a folder, [] for the folder itself, null when it is not inside. */
function partsBelow(folder: string, target: string): string[] | null {
  const [root, full] = [comparable(folder), comparable(target)];
  if (full === root) return [];
  return full.startsWith(`${root}/`) ? target.slice(folder.length + 1).split("/") : null;
}

function realPath(target: string): string {
  // A link itself is deleted, not what it leads to; the folders before it are followed.
  let folder = path.dirname(target);
  const rest = [path.basename(target)];
  while (folder !== path.dirname(folder)) {
    try {
      return path.join(fs.realpathSync(folder), ...rest);
    } catch {
      rest.unshift(path.basename(folder));
      folder = path.dirname(folder);
    }
  }
  return target;
}

/** Whether a folder is a repository or holds some directly, with work that may not be saved. */
function holdsRepository(folder: string): boolean {
  try {
    if (!fs.lstatSync(folder).isDirectory()) return false;
    if (fs.existsSync(path.join(folder, ".git"))) return true;
    return fs
      .readdirSync(folder)
      .slice(0, MAX_CHILDREN)
      .some((name) => fs.existsSync(path.join(folder, name, ".git")));
  } catch {
    return false;
  }
}

/** Git's own files and what CoWork keeps in a workspace. A lock left behind may go. */
const isKeptPart = (parts: string[]) =>
  parts.some((part) => /^\.(?:git|cowork)$/i.test(part)) && !parts.at(-1)?.endsWith(".lock");

/** Whether deleting this place is everyday work. `whole` means all that is in it goes. */
function isOrdinaryPlace(target: string, whole: boolean, workspace: string): boolean {
  if (isKeptPart(target.split("/"))) return false;
  const inWorkspace = partsBelow(workspace, target);
  if (whole && (inWorkspace?.length === 0 || partsBelow(target, workspace))) return false;
  const temporary = [...new Set(["/tmp", "/private/tmp", os.tmpdir(), realPath(os.tmpdir())])]
    .map((root) => partsBelow(root.replace(/\/$/, ""), target))
    .find((parts) => parts !== null);
  if (temporary) {
    // The folders of all sessions are in one; the folder of a session is not cleared whole.
    const ofSession = temporary[0] === "cowork-os-temp" ? 2 : 0;
    if (temporary.length === 0 || (whole && temporary.length <= ofSession)) return false;
    return !whole || !holdsRepository(target);
  }
  const home = [os.homedir(), /^\/home\/[^/]+/.exec(target)?.[0]]
    .map((root) => (root ? partsBelow(root, target) : null))
    .find((parts) => parts !== null);
  if (home) {
    if (home.length === 0) return false;
    if (REFILLED.test(home.join("/"))) return true;
    const isHomeFolder = HOME_FOLDERS.test(home[0]);
    if (!inWorkspace?.length && (home[0].startsWith(".") || /^library$/i.test(home[0]))) {
      return false;
    }
    // `~/Documents/x` is often a whole project; `~/x` always may be.
    if (whole && home.length <= (isHomeFolder ? 2 : 1)) return false;
  } else {
    const volume = partsBelow("/Volumes", target);
    if (!inWorkspace?.length && !(volume && volume.length > 2)) return false;
  }
  return !whole || !holdsRepository(target);
}

/** Folders that Python and its tools fill again by themselves. */
const CACHE_FOLDER = /(?:^|\/)(?:__pycache__|\.(?:pytest|mypy|ruff)_cache)\/?$/;

/** Text that a wildcard could make mean everything there: `*`, `.*`, `**`. */
const ANYTHING = /^[.*?]*[*?][.*?]*$/;

function isOrdinaryTarget(
  given: string,
  recursive: boolean,
  folder: { path: string; certain: boolean } | null,
  workspace: string,
): boolean {
  if (!given || /[`{}]|\$/.test(given)) return false;
  if (CACHE_FOLDER.test(given) && !/[*?[]/.test(given)) return true;
  let target = given;
  if (/^~(?:\/|$)/.test(target)) target = os.homedir() + target.slice(1);
  else if (target.startsWith("~")) return false;
  let whole = recursive;
  const parts = target.split("/").filter((part) => part && part !== ".");
  const last = parts.at(-1) ?? "";
  // A wildcard in the middle could lead anywhere below; judge the folder in front of it.
  const wildcard = parts.findIndex((part) => /[*?[]/.test(part));
  const all = wildcard >= 0 && (wildcard < parts.length - 1 || ANYTHING.test(last));
  if (all) {
    whole = true;
    parts.length = wildcard;
  }
  if (!target.startsWith("/")) {
    if (folder && (folder.certain || (!all && parts.length > 0))) {
      parts.unshift(...folder.path.split("/").filter(Boolean));
    } else {
      // Where the shell is can't be told. A named place below it is fine, all of it is not.
      const up = parts.findLastIndex((part) => part === "..") + 1;
      const named = parts.slice(up);
      if (parts.slice(0, up).some((part) => part !== "..") || isKeptPart(named)) return false;
      if (named.length === 0) return false;
      if (!whole) return true;
      return named.length > (up > 0 ? 1 : 0) && !(named.length === 1 && HOME_FOLDERS.test(last));
    }
  }
  const full = path.posix.normalize(`/${parts.join("/")}`);
  return (
    isOrdinaryPlace(full, whole, workspace) && isOrdinaryPlace(realPath(full), whole, workspace)
  );
}

/** Where the last `cd` before a place leads. `certain` when the command stops if that fails. */
function folderAt(
  command: string,
  index: number,
  variables: Map<string, string[]>,
): { path: string; certain: boolean } | null {
  const before = command.slice(0, index);
  let current: { path: string; certain: boolean } | null = null;
  for (const match of before.matchAll(/(?:^|[;&|\n({]|\b(?:do|then|else))[ \t]*cd(?=[ \t])/g)) {
    const end = match.index + match[0].length;
    const words = readWords(command, end);
    const targets = words?.length === 1 ? expand(words[0], variables) : null;
    const after = before.slice(end);
    // A `cd` in brackets ends with them.
    if (targets?.length !== 1 || !targets[0] || /[*?[{}]/.test(targets[0]) || after.includes(")")) {
      current = null;
      continue;
    }
    const target = targets[0].replace(/^~(?=\/|$)/, os.homedir());
    const next = /^[^;&|\n]*(.*)/s.exec(after)?.[1] ?? "";
    const certain =
      /^(?:&&|\|\|\s*(?:exit|return)\b)/.test(next) || /(?:^|[;\n])\s*set -\w*e/.test(before);
    if (target.startsWith("/")) current = { path: path.posix.normalize(target), certain };
    else if (current) {
      current = {
        path: path.posix.join(current.path, target),
        certain: certain && current.certain,
      };
    }
  }
  return current;
}

/** What Python needs to start a program. Without it, commands in its text are only text. */
const PYTHON_STARTS_PROGRAMS =
  /\bsubprocess\b|\bos\s*\.\s*(?:system|popen|exec\w*|spawn\w*|posix_spawn\w*)\b|\bfrom\s+(?:os|posix)\s+import\b|\bimport\s+(?:os\s+as|posix|pty)\b|\b(?:importlib|ctypes|pexpect|getattr|globals)\b|(?<![.\w])(?:exec|eval|__import__)\s*\(/;

const PYTHON_READS =
  /(?:^|[;&|])[ \t]*(?:[\w./+-]*\/)?python(?:3(?:\.\d+)?)?(?:[ \t]+-[A-Za-z]+)*(?:[ \t]+-)?[ \t]*$/;
/** `cat > a.ts` and the like: source code or prose by its name, never a shell script. */
const WRITES_SOURCE =
  /(?:^|[;&|])[ \t]*(?:cat[ \t]*>>?|tee(?:[ \t]+-a)?)[ \t]*["']?[^\s"';&|<>]+\.(?:[cm]?[jt]sx?|py|json|md|txt|css|scss|html|svg|xml|ya?ml|toml|csv|glsl|metal|c|cc|cpp|h|hpp|m|mm|swift|rs|go|java|kt)["']?[ \t]*$/;

/**
 * Blanks out quoted heredocs that no shell reads: source code that is only written to a file,
 * which the program could also do with its own tool for writing files, and Python programs that
 * can't start another program.
 */
function withoutProgramText(command: string): string {
  const lines = command.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const operator = /<<(-?)[ \t]*(['"])([A-Za-z_]\w*)\2/.exec(lines[index]);
    if (!operator) continue;
    const end = lines.findIndex(
      (line, at) => at > index && (operator[1] ? line.replace(/^\t+/, "") : line) === operator[3],
    );
    if (end < 0) break;
    const reader = lines[index].slice(0, operator.index);
    const isText =
      (WRITES_SOURCE.test(reader) &&
        !/\|/.test(lines[index].slice(operator.index + operator[0].length))) ||
      (PYTHON_READS.test(reader) &&
        !PYTHON_STARTS_PROGRAMS.test(lines.slice(index + 1, end).join("\n")));
    if (isText) {
      for (let at = index + 1; at < end; at += 1) lines[at] = "x".repeat(lines[at].length);
    }
    index = end;
  }
  return lines.join("\n");
}

/**
 * The command with each everyday `rm` blanked out, at the same places, and program text
 * that no shell reads. For the consent check of Full access only.
 */
export function withoutOrdinaryDeletes(command: string, workspace: string): string {
  // Paths and quotes are read another way there.
  if (process.platform === "win32") return command;
  const text = withoutProgramText(command);
  const root = workspace ? path.resolve(workspace) : "/";
  let result = text;
  for (const match of text.matchAll(RM)) {
    const end = match.index + match[0].length;
    const words = readWords(text, end);
    if (!words) continue;
    // What is set further on does not count yet.
    const variables = readVariables(text.slice(0, match.index));
    let options = true;
    let recursive = false;
    let known = true;
    const targets: string[] = [];
    for (const word of words) {
      if (options && word === "--") options = false;
      else if (options && /^-[A-Za-z]+$/.test(word)) recursive ||= /r/i.test(word);
      else if (options && word.startsWith("--")) {
        if (word === "--recursive") recursive = true;
        else if (!/^--(?:force|verbose|dir)$/.test(word)) known = false;
      } else {
        const values = expand(word, variables);
        if (values) targets.push(...values.flatMap(expandBraces));
        else known = false;
      }
    }
    if (!known || targets.length === 0) continue;
    const folder = folderAt(text, match.index, variables);
    if (!targets.every((target) => isOrdinaryTarget(target, recursive, folder, root))) continue;
    result = `${result.slice(0, match.index)}${"x".repeat(end - match.index)}${result.slice(end)}`;
  }
  return result;
}
