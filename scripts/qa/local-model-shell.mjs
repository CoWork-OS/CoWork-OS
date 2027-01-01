// The read-only commands of the made-up workspace in local-model-tool-cases.mjs: ls, pwd, find, cat,
// echo, head, tail and node --version. They answer from files in memory; nothing is run for real.
import path from "node:path";

const NOT_HERE = { exitCode: 127, stdout: "", stderr: "This command is not available here." };
const OPERATORS = ["&&", "||", ";", "|", "\n"];
const TO_NOWHERE = /^(?:2>&1|(?:[12&])?>\s*\/dev\/null)(?=[\s;|&)]|$)/;

/** Words and operators, or null for anything that is more than a simple command. */
function split(line) {
  const parts = [];
  let word = null;
  const end = () => {
    if (word) parts.push(word);
    word = null;
  };
  for (let i = 0; i < line.length;) {
    const rest = line.slice(i);
    const nowhere = word ? null : TO_NOWHERE.exec(rest);
    const operator = OPERATORS.find((entry) => rest.startsWith(entry));
    const char = line[i];
    if (nowhere) {
      i += nowhere[0].length;
    } else if (operator) {
      end();
      parts.push({ operator: operator === "\n" ? ";" : operator });
      i += operator.length;
    } else if (/\s/.test(char)) {
      end();
      i += 1;
    } else if (char === "'" || char === '"') {
      const close = line.indexOf(char, i + 1);
      const text = line.slice(i + 1, close);
      if (close < 0 || (char === '"' && /[$`\\]/.test(text))) return null;
      word = { text: (word?.text ?? "") + text, isPattern: word?.isPattern ?? false };
      i = close + 1;
    } else if (/[<>&$`()#]/.test(char)) {
      return null;
    } else {
      const isEscaped = char === "\\";
      word = {
        text: (word?.text ?? "") + (isEscaped ? (line[i + 1] ?? "") : char),
        isPattern: (word?.isPattern ?? false) || (!isEscaped && /[*?]/.test(char)),
      };
      i += isEscaped ? 2 : 1;
    }
  }
  end();
  return parts;
}

const wildcard = (pattern, flags) =>
  new RegExp(
    `^${pattern
      .replace(/[.+^$()|[\]\\{}]/g, "\\$&")
      .replaceAll("*", ".*")
      .replaceAll("?", ".")}$`,
    flags,
  );

/** `find`'s conditions as a function of one entry, or null when one of them isn't known here. */
function conditions(words) {
  let at = 0;
  let isKnown = true;
  let hasPrint = false;
  const primary = () => {
    const name = words[at++];
    if (name === "!" || name === "-not") {
      const inner = primary();
      return (entry) => !inner(entry);
    }
    if (name === "(") {
      const inner = either();
      if (words[at++] !== ")") isKnown = false;
      return inner;
    }
    if (name === "-print") {
      hasPrint = true;
      return (entry) => (entry.isPrinted = true);
    }
    // Nothing here is worth leaving out, so it only has to be true.
    if (name === "-prune") return () => true;
    const value = words[at++] ?? "";
    if (name === "-type") return ({ isFolder }) => value === (isFolder ? "d" : "f");
    if (name === "-maxdepth") return ({ depth }) => depth <= Number(value);
    if (name === "-mindepth") return ({ depth }) => depth >= Number(value);
    if (name === "-name" || name === "-iname") {
      const matcher = wildcard(value, name === "-iname" ? "i" : "");
      return ({ shown }) => matcher.test(path.posix.basename(shown));
    }
    if (name === "-path") {
      const matcher = wildcard(value);
      return ({ shown }) => matcher.test(shown);
    }
    isKnown = false;
    return () => false;
  };
  const both = () => {
    const all = [primary()];
    while (isKnown && at < words.length && !["-o", ")"].includes(words[at])) {
      if (words[at] === "-a") at += 1;
      all.push(primary());
    }
    return (entry) => all.every((matches) => matches(entry));
  };
  function either() {
    const any = [both()];
    while (isKnown && words[at] === "-o") {
      at += 1;
      any.push(both());
    }
    return (entry) => any.some((matches) => matches(entry));
  }
  const matches = words.length === 0 ? () => true : either();
  if (!isKnown || at < words.length) return null;
  return (entry) => {
    const result = matches(entry);
    return hasPrint ? entry.isPrinted === true : result;
  };
}

/**
 * Answers `command` in `workspace`, whose `files` is a map from a relative path to its content.
 * `special(words)` may answer a command of its own before anything else does.
 */
export function runShell(command, { files, workspace, cwd = workspace, special = () => null }) {
  const parts = split(String(command).trim());
  if (!parts) return special([String(command)]) ?? NOT_HERE;

  const ok = (stdout) => ({ exitCode: 0, stdout, stderr: "" });
  const wrong = (stderr) => ({ exitCode: 1, stdout: "", stderr: `${stderr}\n` });
  const lines = (list) => (list.length > 0 ? `${list.join("\n")}\n` : "");
  let folder = path.posix.resolve(workspace, cwd);
  const full = (name) => path.posix.resolve(folder, name);
  const entries = new Map([[workspace, null]]);
  for (const [name, content] of files) {
    const file = path.posix.join(workspace, name);
    for (let up = path.posix.dirname(file); up !== workspace; up = path.posix.dirname(up)) {
      entries.set(up, null);
    }
    entries.set(file, content);
  }
  const isFolder = (place) => entries.has(place) && entries.get(place) === null;
  const children = (place) =>
    [...entries.keys()].filter((entry) => path.posix.dirname(entry) === place).sort();
  /** Names in place of an unquoted pattern, as a shell gives them. */
  const expand = ({ text, isPattern }) => {
    if (!isPattern) return [text];
    const matcher = new RegExp(
      wildcard(full(text))
        .source.replaceAll(".*", "[^/]*")
        .replaceAll(/(?<!\\)\.(?!\*)/g, "[^/]"),
    );
    const found = [...entries.keys()].filter((entry) => matcher.test(entry)).sort();
    const shown = (entry) =>
      text.startsWith("/") ? entry : path.posix.relative(folder, entry) || ".";
    return found.length > 0 ? found.map(shown) : [text];
  };

  const list = (args) => {
    const flags = args.filter((arg) => /^-\w/.test(arg)).join("");
    const names = args.filter((arg) => !/^-\w/.test(arg));
    const missing = names.find((name) => !entries.has(full(name)));
    if (missing) return wrong(`ls: ${missing}: No such file or directory`);
    const line = (place, name) => {
      if (!flags.includes("l")) return name;
      const size = String(entries.get(place)?.length ?? 96).padStart(6);
      return `${typeof entries.get(place) === "string" ? "-rw-r--r--" : "drwxr-xr-x"}  1 sam  staff ${size} Dec 31 09:00 ${name}`;
    };
    const inside = (place) => [
      ...(flags.includes("a") ? [line(place, "."), line(path.posix.dirname(place), "..")] : []),
      ...children(place).map((child) => line(child, path.posix.basename(child))),
    ];
    const targets = names.length > 0 ? names : ["."];
    const isPlain = (name) => flags.includes("d") || !isFolder(full(name));
    const blocks = [];
    const plain = targets.filter(isPlain).map((name) => line(full(name), name));
    if (plain.length > 0) blocks.push(plain);
    const show = (name, hasTitle) => {
      const place = full(name);
      blocks.push([...(hasTitle ? [`${name}:`] : []), ...inside(place)]);
      if (!flags.includes("R")) return;
      for (const child of children(place).filter(isFolder)) {
        show(`${name.replace(/\/$/, "")}/${path.posix.basename(child)}`, true);
      }
    };
    for (const name of targets.filter((entry) => !isPlain(entry))) show(name, targets.length > 1);
    return ok(blocks.map(lines).join("\n"));
  };

  const find = (args) => {
    const first = args.findIndex((arg) => /^[-!(]/.test(arg));
    const places = first < 0 ? args : args.slice(0, first);
    const matches = conditions(first < 0 ? [] : args.slice(first));
    if (!matches) return NOT_HERE;
    const missing = places.find((name) => !entries.has(full(name)));
    if (missing) return wrong(`find: ${missing}: No such file or directory`);
    const walk = (place, shown, depth) => {
      const entry = { shown, depth, isFolder: isFolder(place) };
      return [
        ...(matches(entry) ? [shown] : []),
        ...children(place).flatMap((child) =>
          walk(child, `${shown.replace(/\/$/, "")}/${path.posix.basename(child)}`, depth + 1),
        ),
      ];
    };
    return ok(
      lines((places.length > 0 ? places : ["."]).flatMap((name) => walk(full(name), name, 0))),
    );
  };

  /** The text of the named files, or what the command before gave. */
  const text = (name, names, input) => {
    if (names.length === 0) return ok(input);
    const bad = names.find((entry) => typeof entries.get(full(entry)) !== "string");
    if (bad) {
      const why = isFolder(full(bad)) ? "Is a directory" : "No such file or directory";
      return wrong(`${name}: ${bad}: ${why}`);
    }
    return ok(names.map((entry) => entries.get(full(entry))).join(""));
  };

  const part = (name, args, input) => {
    const joined = args.join(" ");
    const count = Number(/^-(?:n ?)?(\d+)/.exec(joined)?.[1] ?? 10);
    const names = joined.startsWith("-") ? args.slice(args[0] === "-n" ? 2 : 1) : args;
    if (names.some((arg) => arg.startsWith("-"))) return NOT_HERE;
    const whole = text(name, names, input);
    const all = whole.stdout.split("\n").slice(0, whole.stdout.endsWith("\n") ? -1 : undefined);
    const some = name === "head" ? all.slice(0, count) : all.slice(-count);
    return { ...whole, stdout: whole.stdout ? lines(some) : "" };
  };

  const runOne = (words, input) => {
    const [name, ...args] = words.flatMap(expand);
    if (name === "pwd") return ok(`${folder}\n`);
    if (name === "echo") {
      return args[0] === "-n" ? ok(args.slice(1).join(" ")) : ok(`${args.join(" ")}\n`);
    }
    if (name === "cd") {
      const place = full(args[0] ?? workspace);
      if (!isFolder(place)) return wrong(`cd: no such file or directory: ${args[0]}`);
      folder = place;
      return ok("");
    }
    if (name === "true") return ok("");
    if (name === "ls") return list(args);
    if (name === "find") return find(args);
    if (name === "head" || name === "tail") return part(name, args, input);
    if (name === "cat") {
      return args.some((arg) => arg.startsWith("-")) ? NOT_HERE : text(name, args, input);
    }
    if (name === "node" && /^(--version|-v)$/.test(args.join(" "))) return ok("v24.11.1\n");
    return special([name, ...args]) ?? NOT_HERE;
  };

  const output = { exitCode: 0, stdout: "", stderr: "" };
  let words = [];
  let input = "";
  let isSkipped = false;
  for (const next of [...parts, { operator: ";" }]) {
    if (!next.operator) {
      words.push(next);
      continue;
    }
    if (words.length > 0 && !isSkipped) {
      const result = runOne(words, input);
      output.exitCode = result.exitCode;
      output.stderr += result.stderr;
      input = next.operator === "|" ? result.stdout : "";
      if (next.operator !== "|") output.stdout += result.stdout;
    }
    words = [];
    // What follows a skipped command in the same pipe is skipped with it.
    if (next.operator !== "|") {
      isSkipped =
        (next.operator === "&&" && output.exitCode !== 0) ||
        (next.operator === "||" && output.exitCode === 0);
    }
  }
  return output;
}
