/**
 * Conservative classifier for commands that can initiate network egress.
 *
 * This classifier supports early network-policy denials; it cannot prove that
 * arbitrary code is offline. A false positive may block a command where shell
 * networking is disabled. ShellTools requires invocation-specific network
 * consent for every command in on-request profiles, including classifier misses.
 *
 * Arguments that are only data to a command are masked before matching:
 * payloads written to local files, the search patterns of grep-like tools, and
 * git messages and history searches. Network library names (fetch, requests,
 * socket, ...) count only in code a command runs: inline interpreter code
 * (`python -c`, `node -e`, ...), a program piped or redirected into an
 * interpreter or shell, and the names of the scripts, package scripts and make
 * targets it runs. A command that cannot be tokenized is matched as a whole.
 */

import { endsOutsideQuotesAndComments, maskWrittenFileContents } from "./written-file-heredocs";

// A command name starts the text or follows whitespace, a shell operator, a
// quote (`sh -c "curl …"`), a backtick or a backslash, and ends the same way.
const NETWORK_COMMAND_PATTERNS: readonly RegExp[] = [
  /(?:^|[\s;&|()`'"\\])(?:curl|wget|httpie|aria2c|axel|ftp|sftp|scp|ssh|telnet|nc|netcat)(?=$|[\s;&|()`'"])/i,
  /(?:^|[\s;&|()`'"\\])git\s+(?:clone|fetch|pull|push|ls-remote|submodule)(?=$|[\s;&|()`'"])/i,
  /(?:^|[\s;&|()`'"\\])(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|update|upgrade|publish|pack|view|search|outdated)(?=$|[\s;&|()`'"])/i,
  /(?:^|[\s;&|()`'"\\])(?:pip|pip3)\s+(?:install|download|index)(?=$|[\s;&|()`'"])/i,
  /(?:^|[\s;&|()`'"\\])(?:cargo|go)\s+(?:install|get)(?=$|[\s;&|()`'"])/i,
  // Package installs that used to be caught only when a package shared a
  // network library's name (`poetry add requests`).
  /(?:^|[\s;&|()`'"\\])(?:poetry\s+(?:add|install|update)|pipenv\s+(?:install|update|sync)|uv\s+(?:add|sync)|(?:conda|mamba|micromamba)\s+(?:install|create|update)|deno\s+(?:add|install))(?=$|[\s;&|()`'"])/i,
  // Bash network redirections such as `exec 3<>/dev/tcp/host/80`.
  /\/dev\/(?:tcp|udp)\//i,
  /\b(?:resolvectl|nslookup|dig|host)\b/i,
];

const NETWORK_LIBRARY_PATTERN =
  /\b(?:fetch|axios|urllib|requests|socket|http\.client|net\.http)\b/i;
// Captures the authority (host, port and any userinfo) of each http(s) URL.
const URL_AUTHORITY_PATTERN = /\bhttps?:\/\/([^\s/?#'"`]*)/gi;
const LOOPBACK_AUTHORITY_PATTERN =
  /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(?::\d*)?$/i;
const NETWORK_TOOLS = new Set([
  "curl",
  "wget",
  "httpie",
  "aria2c",
  "axel",
  "ftp",
  "sftp",
  "scp",
  "ssh",
  "telnet",
  "nc",
  "netcat",
]);
const GIT_NETWORK_SUBCOMMANDS = new Set([
  "clone",
  "fetch",
  "pull",
  "push",
  "ls-remote",
  "submodule",
]);
const GIT_MESSAGE_SUBCOMMANDS = new Set(["commit", "tag", "merge", "stash", "notes"]);
const GIT_HISTORY_SEARCH_SUBCOMMANDS = new Set(["log", "show", "whatchanged"]);
const GIT_GLOBAL_ARG_OPTIONS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
]);
const COMMAND_WRAPPERS = new Set([
  "sudo",
  "doas",
  "env",
  "nice",
  "nohup",
  "time",
  "command",
  "exec",
  "builtin",
  "timeout",
  "stdbuf",
  "xargs",
]);
const DATA_ARGUMENT_PLACEHOLDER = "DATA_ARGUMENT";
// Commands that can change what `grep` or `git` resolves to.
const COMMAND_REDEFINERS = new Set(["alias", "function", "hash", "eval", "source", ".", "enable"]);
// Commands that run code named by an operand: a package script or binary, a
// program run through a runner (`uv run`, `go run`), a make target, a Java
// class or a sourced file.
const SCRIPT_RUNNERS = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "npx",
  "bunx",
  "uv",
  "uvx",
  "pipx",
  "poetry",
  "pdm",
  "hatch",
  "go",
  "dotnet",
  "swift",
  "make",
  "just",
  "java",
  "rscript",
  "watch",
  "source",
  ".",
]);
// Runners whose every operand names code to run (targets, class and script paths).
const ALL_OPERAND_RUNNERS = new Set(["make", "just", "java", "rscript"]);

const GREP_ARG_OPTIONS = new Set([
  "-A",
  "-B",
  "-C",
  "-m",
  "-f",
  "-d",
  "-D",
  // git grep: -O runs a pager command, so its value must stay visible.
  "-O",
  "--open-files-in-pager",
  "--max-depth",
  "--threads",
  "--file",
  "--include",
  "--exclude",
  "--exclude-dir",
  "--context",
  "--after-context",
  "--before-context",
  "--max-count",
  "--label",
]);
const RG_ARG_OPTIONS = new Set([
  "-A",
  "-B",
  "-C",
  "-m",
  "-f",
  "-g",
  "-t",
  "-T",
  "-j",
  "-M",
  "-r",
  "-E",
  "--file",
  "--glob",
  "--iglob",
  "--type",
  "--type-not",
  "--type-add",
  "--threads",
  "--max-count",
  "--max-columns",
  "--replace",
  "--encoding",
  "--max-depth",
  "--pre",
  "--pre-glob",
  "--sort",
  "--sortr",
  "--context",
  "--after-context",
  "--before-context",
  "--ignore-file",
  "--max-filesize",
  "--engine",
]);
const AG_ARG_OPTIONS = new Set([
  "-A",
  "-B",
  "-C",
  "-m",
  "-G",
  "-g",
  "-p",
  "--ignore",
  "--ignore-dir",
  "--depth",
  "--file-search-regex",
  "--after",
  "--before",
  "--context",
  "--max-count",
  "--pager",
  "--path-to-ignore",
  "--workers",
]);
const ACK_ARG_OPTIONS = new Set([
  "-A",
  "-B",
  "-C",
  "-m",
  "--type",
  "--ignore-dir",
  "--ignore-file",
  "--output",
  "--context",
  "--after-context",
  "--before-context",
  "--max-count",
  "--pager",
]);
const SEARCH_TOOL_ARG_OPTIONS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["grep", GREP_ARG_OPTIONS],
  ["egrep", GREP_ARG_OPTIONS],
  ["fgrep", GREP_ARG_OPTIONS],
  ["zgrep", GREP_ARG_OPTIONS],
  ["rg", RG_ARG_OPTIONS],
  ["ag", AG_ARG_OPTIONS],
  ["ack", ACK_ARG_OPTIONS],
  ["ack-grep", ACK_ARG_OPTIONS],
]);

type InterpreterFamily = "python" | "node" | "bun" | "deno" | "ruby" | "perl" | "php" | "shell";

// Interpreter options whose value is a separate argument, not a script path.
const INTERPRETER_ARG_OPTIONS: Record<InterpreterFamily, ReadonlySet<string>> = {
  python: new Set(["-W", "-X", "-Q"]),
  node: new Set([
    "-r",
    "--require",
    "--import",
    "--loader",
    "--experimental-loader",
    "-C",
    "--conditions",
    "--input-type",
    "--env-file",
    "--title",
  ]),
  bun: new Set(["-r", "--preload", "--cwd", "--env-file", "-c", "--config"]),
  deno: new Set(["-c", "--config", "--import-map", "--lock", "--cert"]),
  ruby: new Set(["-I", "-r", "-C", "-E", "-F"]),
  perl: new Set(["-I", "-M", "-m"]),
  php: new Set(["-c", "-d", "-z"]),
  shell: new Set(["-o", "+o", "-O", "+O", "--rcfile", "--init-file"]),
};

interface ShellToken {
  text: string;
  start: number;
  end: number;
  kind: "word" | "separator" | "redirect";
}

interface ShellSegment {
  words: ShellToken[];
  redirects: string[];
  pipedInto: boolean;
  end: number;
}

/**
 * Split a command into words, command separators and redirection operators.
 * Quotes and escapes stay part of their word. Returns null for unbalanced
 * quotes, which callers treat as "unsure".
 */
function tokenizeShell(command: string): ShellToken[] | null {
  const tokens: ShellToken[] = [];
  let wordStart = -1;
  let quote: string | null = null;
  const endWord = (end: number) => {
    if (wordStart >= 0) {
      tokens.push({ text: command.slice(wordStart, end), start: wordStart, end, kind: "word" });
    }
    wordStart = -1;
  };
  const pushOperator = (start: number, end: number, kind: ShellToken["kind"]) => {
    endWord(start);
    tokens.push({ text: command.slice(start, end), start, end, kind });
  };

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote) {
      if (char === "\\" && quote === '"') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      if (wordStart < 0) wordStart = index;
      quote = char;
      continue;
    }
    if (char === "\\") {
      if (wordStart < 0) wordStart = index;
      index += 1;
      continue;
    }
    if (char === " " || char === "\t" || char === "\r") {
      endWord(index);
      continue;
    }
    if (char === "#" && wordStart < 0) {
      // A comment runs to the end of the line; its quotes do not pair up.
      while (index + 1 < command.length && command[index + 1] !== "\n") index += 1;
      continue;
    }
    if (char === "<" || char === ">" || (char === "&" && command[index + 1] === ">")) {
      let end = index + 1;
      while (end < command.length && end - index < 3 && /[<>&|-]/.test(command[end])) end += 1;
      pushOperator(index, end, "redirect");
      index = end - 1;
      continue;
    }
    if (";&|()`\n".includes(char)) {
      const doubled =
        (char === "&" || char === "|") &&
        (command[index + 1] === char || (char === "|" && command[index + 1] === "&"));
      const end = doubled ? index + 2 : index + 1;
      pushOperator(index, end, "separator");
      index = end - 1;
      continue;
    }
    if (wordStart < 0) wordStart = index;
  }
  if (quote) return null;
  endWord(command.length);
  return tokens;
}

function splitSegments(tokens: ShellToken[], textLength: number): ShellSegment[] {
  const segments: ShellSegment[] = [];
  let current: ShellSegment = { words: [], redirects: [], pipedInto: false, end: textLength };
  let skipRedirectTarget = false;
  for (const token of tokens) {
    if (token.kind === "separator") {
      current.end = token.start;
      segments.push(current);
      current = {
        words: [],
        redirects: [],
        pipedInto: token.text === "|" || token.text === "|&",
        end: textLength,
      };
      skipRedirectTarget = false;
    } else if (token.kind === "redirect") {
      current.redirects.push(token.text);
      skipRedirectTarget = true;
    } else if (skipRedirectTarget) {
      // A redirection target or heredoc delimiter is not an argument.
      skipRedirectTarget = false;
    } else {
      current.words.push(token);
    }
  }
  segments.push(current);
  return segments;
}

function unquote(text: string): string {
  return text.replace(/["'\\]/g, "");
}

function commandName(token: ShellToken): string {
  return (unquote(token.text).split("/").pop() || "").toLowerCase();
}

/** Index of the command word, past environment assignments and wrappers like sudo or xargs. */
function commandWordIndex(words: ShellToken[]): number {
  const isAssignment = (text: string) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(text);
  let index = 0;
  while (index < words.length) {
    if (isAssignment(words[index].text)) {
      index += 1;
      continue;
    }
    if (!COMMAND_WRAPPERS.has(commandName(words[index]))) return index;
    index += 1;
    while (
      index < words.length &&
      (words[index].text.startsWith("-") ||
        isAssignment(words[index].text) ||
        /^\d+(?:\.\d+)?[smhd]?$/.test(words[index].text))
    ) {
      index += 1;
    }
  }
  return -1;
}

function pushDataSpan(spans: Array<[number, number]>, token: ShellToken | undefined): void {
  if (!token) return;
  // POSIX single-quoted text is literal. With other quoting, keep possible
  // substitutions visible, including when a pattern or git message contains one.
  if (
    /\$\(|`/.test(token.text) &&
    !(
      typeof process !== "undefined" &&
      process.platform !== "win32" &&
      /^'[^']*'$/.test(token.text)
    )
  )
    return;
  spans.push([token.start, token.end]);
}

function collectSearchPatterns(
  tool: string,
  args: ShellToken[],
  spans: Array<[number, number]>,
): void {
  const argOptions = SEARCH_TOOL_ARG_OPTIONS.get(tool) ?? GREP_ARG_OPTIONS;
  let patternOptionSeen = false;
  let firstOperand: ShellToken | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const text = args[index].text;
    if (text === "--") {
      firstOperand ??= args[index + 1];
      break;
    }
    if (text === "-e" || text === "--regexp" || (tool === "ack" && text === "--match")) {
      pushDataSpan(spans, args[index + 1]);
      patternOptionSeen = true;
      index += 1;
    } else if (/^(?:-e.|--regexp=|--match=)/.test(text)) {
      pushDataSpan(spans, args[index]);
      patternOptionSeen = true;
    } else if (argOptions.has(text)) {
      index += 1;
    } else if (!text.startsWith("-") || text === "-") {
      firstOperand ??= args[index];
    }
  }
  if (!patternOptionSeen) pushDataSpan(spans, firstOperand);
}

function gitSubcommandIndex(args: ShellToken[]): number {
  for (let index = 0; index < args.length; index += 1) {
    const text = args[index].text;
    if (GIT_GLOBAL_ARG_OPTIONS.has(text)) index += 1;
    else if (!text.startsWith("-")) return index;
  }
  return -1;
}

/** Mask git commit/tag/merge messages and history search strings (`log -S`, `--grep`). */
function collectGitDataArguments(args: ShellToken[], spans: Array<[number, number]>): void {
  const subcommandIndex = gitSubcommandIndex(args);
  if (subcommandIndex < 0) return;
  const subcommand = unquote(args[subcommandIndex].text).toLowerCase();
  const rest = args.slice(subcommandIndex + 1);
  if (subcommand === "grep") {
    collectSearchPatterns("grep", rest, spans);
    return;
  }
  const messages = GIT_MESSAGE_SUBCOMMANDS.has(subcommand);
  const historySearch = GIT_HISTORY_SEARCH_SUBCOMMANDS.has(subcommand);
  if (!messages && !historySearch) return;
  for (let index = 0; index < rest.length; index += 1) {
    const text = rest[index].text;
    const separateValue = messages
      ? /^-[A-Za-z]*m$/.test(text) || text === "--message"
      : text === "-S" || text === "-G" || text === "--grep";
    const attachedValue = messages
      ? /^(?:-m.|--message=)/.test(text)
      : /^(?:-[SG].|--grep=)/.test(text);
    if (separateValue) {
      pushDataSpan(spans, rest[index + 1]);
      index += 1;
    } else if (attachedValue) {
      pushDataSpan(spans, rest[index]);
    }
  }
}

/**
 * Whether the command may change what `grep` or `git` resolves to: an alias,
 * a function definition, a changed PATH, eval, or a sourced file.
 */
function mayRedefineCommands(tokens: ShellToken[], segments: ShellSegment[]): boolean {
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index].kind !== "word") continue;
    if (/^(?:PATH|path)\+?=/.test(unquote(tokens[index].text))) return true;
    if (tokens[index + 1]?.text === "(" && tokens[index + 2]?.text === ")") return true;
  }
  return segments.some((segment) => {
    const index = commandWordIndex(segment.words);
    return index >= 0 && COMMAND_REDEFINERS.has(commandName(segment.words[index]));
  });
}

/** Offsets of heredoc bodies: input for the command, never shell words to mask. */
function heredocBodyRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const match of text.matchAll(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_-]*)\1/g)) {
    const bodyStart = text.indexOf("\n", (match.index ?? 0) + match[0].length) + 1;
    if (bodyStart <= 0) continue;
    const end = text.slice(bodyStart).search(new RegExp(`^[\\t ]*${match[2]}[\\t ]*$`, "m"));
    ranges.push([bodyStart, end < 0 ? text.length : bodyStart + end]);
  }
  return ranges;
}

/** Replace arguments that are only data (search patterns, git messages) with a placeholder. */
function maskDataArguments(
  text: string,
  tokens: ShellToken[],
  segments: ShellSegment[],
  includeLiteralOutput = false,
  extraSpans: ReadonlyArray<[number, number]> = [],
  keepLength = false,
): string {
  if (mayRedefineCommands(tokens, segments)) return text;
  const spans: Array<[number, number]> = [...extraSpans];
  for (const segment of segments) {
    const index = commandWordIndex(segment.words);
    // Only the real tools: `./grep` could be anything.
    if (index < 0 || unquote(segment.words[index].text).includes("/")) continue;
    const name = commandName(segment.words[index]);
    const args = segment.words.slice(index + 1);
    if (SEARCH_TOOL_ARG_OPTIONS.has(name)) collectSearchPatterns(name, args, spans);
    else if (name === "git") collectGitDataArguments(args, spans);
    else if (
      includeLiteralOutput &&
      segments.length === 1 &&
      segment.redirects.length === 0 &&
      index === 0 &&
      /^(echo|printf)$/.test(segment.words[0].text)
    ) {
      // Only a standalone print to stdout: pipelines and redirects may feed an
      // interpreter. Never mask a dynamic argument or a printf option/variable target.
      if (args.some((arg) => unquote(arg.text).startsWith("-"))) continue;
      for (const arg of args) {
        if (/^'[^']*'$/.test(arg.text) || /^"[^"$`\\]*"$/.test(arg.text)) pushDataSpan(spans, arg);
      }
    }
  }
  const heredocBodies = heredocBodyRanges(text);
  let masked = text;
  for (const [start, end] of spans.sort((a, b) => b[0] - a[0])) {
    if (heredocBodies.some(([bodyStart, bodyEnd]) => start >= bodyStart && start < bodyEnd)) {
      continue;
    }
    const placeholder = keepLength ? "x".repeat(end - start) : DATA_ARGUMENT_PLACEHOLDER;
    masked = `${masked.slice(0, start)}${placeholder}${masked.slice(end)}`;
  }
  return masked;
}

/** One simple command, with the separators around it and the targets of its redirections. */
interface SimpleCommand {
  words: ShellToken[];
  redirects: Array<{ operator: string; target?: string }>;
  before?: string;
  after?: string;
}

function simpleCommands(tokens: ShellToken[]): SimpleCommand[] {
  const commands: SimpleCommand[] = [];
  let current: SimpleCommand = { words: [], redirects: [] };
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    const next = tokens[index + 1];
    if (token.kind === "separator") {
      current.after = token.text;
      commands.push(current);
      current = { words: [], redirects: [], before: token.text };
    } else if (token.kind === "redirect") {
      const target = next?.kind === "word" ? next.text : undefined;
      current.redirects.push({ operator: token.text, target });
      if (target !== undefined) index += 1;
    } else if (
      // The `2` of `2>/dev/null` is not an argument, and neither is a line continuation.
      !(/^\d+$/.test(token.text) && next?.kind === "redirect" && next.start === token.end) &&
      !/^(?:\\\r?\n)+$/.test(token.text)
    ) {
      current.words.push(token);
    }
  }
  commands.push(current);
  return commands;
}

/** Whether every redirection only reads a file, drops output or joins stdout and stderr. */
function redirectsWriteNothing({ redirects }: SimpleCommand): boolean {
  return redirects.every(({ operator, target }) => {
    if (target === undefined) return false;
    if (operator === "<") return true;
    if (operator === ">&" && /^[12]$/.test(target)) return true;
    return /^(?:>|>>|&>|&>>|>&)$/.test(operator) && target === "/dev/null";
  });
}

/** Drop the `if`, `then`, `do`, `{` … in front of the command itself. */
function withoutReservedWords(words: ShellToken[]): ShellToken[] {
  const first = words.findIndex((word) => !SHELL_RESERVED_WORDS.has(word.text));
  return first < 0 ? [] : words.slice(first);
}

// Every `dd` operand except `of=`. The value is plain text, quoted text or a variable; a glob,
// brace, escape or substitution outside quotes could expand to an operand not seen here.
const DD_READ_OPERAND =
  /^(?:if|bs|ibs|obs|cbs|count|skip|iseek|seek|oseek|iflag|oflag|conv|status)=(?:[\w./,:+%@~-]|\$\w+|\$\{\w+\}|"(?:[^"\\]|\\.)*"|'[^']*')*$/;
// `"$@"` and `"${list[@]}"` expand to several words even inside quotes.
const MULTI_WORD_EXPANSION = /\$\{?@|\[@\]/;

// The output of a whole group goes to a file: `(dd if=a) >b`, `{ dd if=a; } >b`, `done >b`.
const GROUP_OUTPUT =
  /(?:[)}]|\b(?:done|fi|esac))\s*(?:\d*<?>|&>)(?!&[12]|>?\s*\/dev\/null(?![\w./-]))/;

/**
 * The `dd` word of each `dd` that writes no file: no `of=`, no output redirected to a file, and
 * nothing in its arguments that could turn into either. Such a `dd` only prints what it reads,
 * as `cat` does.
 */
function readOnlyDdSpans(command: string): Array<[number, number]> {
  if (!/\bdd\b/.test(command) || GROUP_OUTPUT.test(command)) return [];
  // `skip=$((offset + 6))` is always one number. Same length, so offsets still fit.
  const text = command.replace(/\$\(\([\w\s+*/%$-]*\)\)/g, (match) => "0".repeat(match.length));
  const tokens = tokenizeShell(text);
  if (!tokens) return [];
  const namesOutput = unquote(text).includes("of=");
  const spans: Array<[number, number]> = [];
  for (const simple of simpleCommands(tokens)) {
    const words = withoutReservedWords(simple.words);
    const index = commandWordIndex(words);
    if (index < 0 || !/^(?:(?:\/usr)?\/bin\/)?dd$/.test(words[index].text)) continue;
    // `xargs dd` takes further operands from its input.
    if (words.slice(0, index).some((word) => commandName(word) === "xargs")) continue;
    // A substitution that opens here could add operands.
    if (simple.after === "(" || simple.after === "`") continue;
    const operandsOnlyRead = words.slice(index + 1).every(({ text: operand }) => {
      const unquoted = operand.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, "");
      return (
        DD_READ_OPERAND.test(operand) &&
        !MULTI_WORD_EXPANSION.test(operand) &&
        // An unquoted variable splits into words, so it could carry an `of=` set earlier.
        !(namesOutput && unquoted.includes("$"))
      );
    });
    if (operandsOnlyRead && redirectsWriteNothing(simple)) {
      spans.push([words[index].start, words[index].end]);
    }
  }
  return spans;
}

// Commands that only look up, compare or print a name given to them.
const NAME_CHECK_COMMANDS = new Set(["which", "type", "echo", "printf", "test", "[", "[["]);

function onlyChecksNames(simple: SimpleCommand): boolean {
  const words = withoutReservedWords(simple.words);
  const name = words[0]?.text ?? "";
  if (words.some((word) => /\$\(|`/.test(word.text))) return false;
  // `command dd` runs dd; `command -v dd` only looks it up.
  if (name === "command") return /^-[vV]$/.test(words[1]?.text ?? "");
  // `printf -v name` sets a variable that could run later.
  return NAME_CHECK_COMMANDS.has(name) && !(name === "printf" && /^["']?-/.test(words[1]?.text));
}

// The names that a consent or guardrail check looks for. Only these need to be read as data.
const GUARDED_NAME = /\b(?:sudo|su|doas|rm|dd|mkfs|diskutil|shutdown|reboot|killall)\b/gi;

function guardedNames(words: ShellToken[]): string[] {
  return words.flatMap((word) =>
    [...unquote(word.text).matchAll(GUARDED_NAME)].map(([name]) => name.toLowerCase()),
  );
}

// `$(command -v "$tool")` or `$(which sudo || true)`: prints where a command is, runs nothing.
const LOOKUP_SUBSTITUTION =
  /(?<!\\)\$\((?:command[ \t]+-[vV]|which|type(?:[ \t]+-[pPt])?)[ \t]+("?)(\$\w+|\$\{\w+\}|[\w./+-]+)\1(?:[ \t]+2>[ \t]*\/dev\/null)?(?:[ \t]*\|\|[ \t]*(?:true|echo[ \t]+[\w-]+))?[ \t]*\)/g;

/** Whether a command at the end of a pipe only prints what it reads, and writes no file. */
function onlyFiltersText({ words }: SimpleCommand): boolean {
  const name = words[0]?.text ?? "";
  const args = words.slice(1).map((word) => unquote(word.text));
  // `sort -o file` and `uniq - file` write one.
  if (name === "sort") return !args.some((arg) => /^-\w*o|^--o|^[$`]/.test(arg));
  if (name === "uniq") return args.every((arg) => arg.startsWith("-") && arg !== "-");
  return /^(?:cat|[ef]?grep|rg|head|tail|wc)$/.test(name);
}

/**
 * The words that only name a guarded command, to look it up, compare it or print it, as in
 * `command -v sudo && echo "sudo found"` or `for tool in dd sudo; do command -v "$tool"; done`.
 * They count as data only when every other use of the name, or of the loop variable that holds
 * it, does the same, and nothing in the command could run that output: no substitution or
 * subshell other than a lookup, no output file, and no pipe into anything but a text filter.
 */
function checkedNameSpans(command: string): Array<[number, number]> {
  // `$_` holds the last word of the command before it, `BASH_REMATCH` what `[[ … ]]` matched.
  if (/<<|\$(?:_\b|\{_\W)|BASH_REMATCH/.test(command)) return [];
  // A lookup reads as the name it looks up, so `s=$(command -v sudo)` still counts as a use of
  // that name. Same length, so offsets still fit.
  const text = command.replace(LOOKUP_SUBSTITUTION, (match, _quote, name: string) =>
    name.padEnd(match.length, ":"),
  );
  const tokens = tokenizeShell(text);
  if (!tokens) return [];
  const commands = simpleCommands(tokens);
  const outputCannotRun = commands.every(
    (simple) =>
      simple.after !== "(" &&
      simple.after !== "`" &&
      redirectsWriteNothing(simple) &&
      (!/^\|&?$/.test(simple.before ?? "") || onlyFiltersText(simple)),
  );
  if (!outputCannotRun) return [];

  const candidates: ShellToken[] = [];
  const usedNames = new Set<string>();
  for (const simple of commands) {
    const words = withoutReservedWords(simple.words);
    if (onlyChecksNames(simple)) {
      candidates.push(...words.slice(1));
      continue;
    }
    const [keyword, variable, separator, ...names] = words;
    const isLoop =
      keyword?.text === "for" && separator?.text === "in" && /^[A-Za-z_]\w*$/.test(variable.text);
    const mention = isLoop ? new RegExp(`\\b${variable.text}\\b`) : null;
    const onlyChecked =
      mention !== null &&
      commands.every(
        (other) =>
          other === simple ||
          !other.words.some((word) => mention.test(word.text)) ||
          onlyChecksNames(other),
      );
    if (onlyChecked) candidates.push(...names.filter((name) => /^[\w./+-]+$/.test(name.text)));
    else for (const name of guardedNames(simple.words)) usedNames.add(name);
  }
  return candidates
    .filter((word) => {
      const names = guardedNames([word]);
      return names.length > 0 && names.every((name) => !usedNames.has(name));
    })
    .map((word) => [word.start, word.end]);
}

/** Mask only arguments the shell parser recognizes as data. Keep ambiguous input intact. */
export function maskShellDataArguments(rawCommand: string): string {
  return maskDataIn(maskWrittenFileContents(rawCommand), false);
}

/**
 * The same, for quoting a part of the command: what stands at a place in `masked` stands at the
 * same place in `text`, which is the command without the contents of files it only writes.
 */
export function maskShellDataInPlace(rawCommand: string): { text: string; masked: string } {
  const text = maskWrittenFileContents(rawCommand);
  return { text, masked: maskDataIn(text, true) };
}

function maskDataIn(command: string, keepLength: boolean): string {
  // Single quotes and shell metacharacter escapes differ between cmd and PowerShell.
  if ((typeof process === "undefined" || process.platform === "win32") && /['`^%!]/.test(command))
    return command;
  const tokens = tokenizeShell(command);
  return tokens
    ? maskDataArguments(
        command,
        tokens,
        splitSegments(tokens, command.length),
        true,
        [...readOnlyDdSpans(command), ...checkedNameSpans(command)],
        keepLength,
      )
    : command;
}

/**
 * What may run beside such an `rm`. An unknown name could be a function of the person's shell that
 * changes the folder, as `z` does.
 */
const KEEPS_THE_FOLDER =
  /^(?:rm|cd|mkdir|rmdir|ls|cat|echo|printf|pwd|sleep|wait|test|\[|\[\[|\]\]|true|false|done|fi|seq|date|du|df|stat|file|wc|head|tail|grep|egrep|fgrep|sort|uniq|cut|tr|sed|awk|tee|touch|chmod|cp|cmp|diff|find|jobs|kill|pkill|pgrep|ps|nohup|caffeinate|python(?:3(?:\.\d+)?)?|node|ffmpeg|ffprobe|blender|magick|sips|clang|clang\+\+|gcc|g\+\+|cc|c\+\+|swiftc|rustc|cargo|go|xcrun|make|cmake)$/;

/** A plain relative path: no hidden part, no `..`, nothing the shell expands but `*`. */
const DELETE_TARGET = /^(?:[\w@%+=,][\w@%+=,.-]*\/)*[\w@%+=,*][\w@%+=,.*-]*\/?$/;

/**
 * The commands of a text with what stands in quoted heredocs blanked out, at the same places.
 * Null when it can't be told where a heredoc ends.
 */
function withoutHeredocBodies(command: string): string | null {
  const lines = command.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].includes("<<")) continue;
    const operator = /<<(-?)[ \t]*(['"])([A-Za-z_]\w*)\2/.exec(lines[index]);
    if (!operator || /<<<|\(\(/.test(lines[index]) || lines[index].split("<<").length !== 2) {
      return null;
    }
    const before = [...lines.slice(0, index), lines[index].slice(0, operator.index)].join("\n");
    if (!endsOutsideQuotesAndComments(before)) return null;
    const end = lines.findIndex(
      (line, at) => at > index && (operator[1] ? line.replace(/^\t+/, "") : line) === operator[3],
    );
    if (end < 0) return null;
    for (let at = index + 1; at <= end; at += 1) lines[at] = " ".repeat(lines[at].length);
    index = end;
  }
  return lines.join("\n");
}

/**
 * Each `rm` in a command that only deletes files named by plain relative paths, with those paths,
 * and the folders the command changes to. Null when it does anything that could make such a path
 * lead out of the folder it starts in, such as an absolute `cd`, or that brings files in (`mv`).
 */
export function plainRelativeDeletes(command: string): {
  deletes: Array<{ start: number; end: number; targets: string[] }>;
  folders: string[];
} | null {
  if (!/\brm\b/.test(command) || /CDPATH/i.test(command)) return null;
  const text = withoutHeredocBodies(command)
    // `F=(75 98)` is a list of values, not commands in brackets.
    ?.replace(/(?<=^|[\s;&])\w+=\([\w \t.,-]*\)/g, (list) => " ".repeat(list.length));
  const tokens = text === undefined ? null : tokenizeShell(text);
  if (text === undefined || !tokens) return null;
  if (mayRedefineCommands(tokens, splitSegments(tokens, text.length))) return null;
  const all = simpleCommands(tokens);
  // What comes after the last `rm` can't change where it deletes, unless it runs again or beside it.
  const last = all
    .map(({ words }) => withoutReservedWords(words)[0]?.text === "rm")
    .lastIndexOf(true);
  const runsInOrder =
    !/\b(?:for|while|until|select|trap|function|coproc)\b|(?<![&>])&(?![&>])|\(\s*\)/.test(text);
  const commands = runsInOrder && last >= 0 ? all.slice(0, last + 1) : all;
  const folders: string[] = [];
  const staysInside = commands.every((simple) => {
    if (simple.words[0]?.text === "for") return true;
    const words = withoutReservedWords(simple.words);
    const written = words.find((word) => !/^(?:time$|\w+=)/.test(word.text))?.text;
    if (written === undefined) return true;
    // `B=/path/to/blender; $B …`, when the command sets it once.
    const variable = /^\$(\w+)$/.exec(written)?.[1];
    const value =
      variable && text.match(new RegExp(String.raw`(?<![$\w])${variable}\b`, "g"))?.length === 1
        ? new RegExp(String.raw`(?:^|[\s;&])${variable}=([^\s;&]*)`).exec(text)?.[1]
        : undefined;
    const name = variable ? (value ?? "") : written;
    // A program run by its path can't change the folder of the shell.
    if (!KEEPS_THE_FOLDER.test(name) && !/^[\w.-]*\/[\w./-]*\w$/.test(name)) return false;
    if (name !== "cd") return true;
    const target = words[1]?.text ?? "";
    folders.push(target);
    return words.length === 2 && !target.includes("*") && DELETE_TARGET.test(target);
  });
  if (!staysInside) return null;
  const deletes = commands.flatMap((simple) => {
    const words = withoutReservedWords(simple.words);
    if (words[0]?.text !== "rm" || simple.after === "(" || simple.after === "`") return [];
    const targets: string[] = [];
    for (const { text: word } of words.slice(1)) {
      if (/^-[rRfvd]+$/.test(word)) continue;
      const target = word.replace(/^(["'])(.*)\1$/, "$2");
      // A pattern needs a folder in front of it, so it can't mean everything there is.
      if (word.startsWith("-") || !DELETE_TARGET.test(target)) return [];
      if (target.includes("*") && !/^[^*]+\/[^/]+$/.test(target)) return [];
      targets.push(target);
    }
    return targets.length > 0 ? [{ start: words[0].start, end: words[0].end, targets }] : [];
  });
  return deletes.length > 0 ? { deletes, folders } : null;
}

/** Folders that Python and its tools fill again by themselves. */
const CACHE_FOLDER = /(?:^|\/)(?:__pycache__|\.(?:pytest|mypy|ruff)_cache)$/;
const PLAIN_PATH = /^[\w@%+=,./-]+$/;
const ASSIGNMENT = /^([A-Za-z_]\w*)=([\w@%+,./-]*)$/;

/**
 * Each `rm` whose paths are written out in full or only end in a cache folder, with those paths.
 * They mean the same wherever the command runs, so `cd` does not matter here. A variable counts
 * when the command sets it once, to a plain value, before anything that could skip that.
 * `movesFiles` is set when the command could bring in files from elsewhere first.
 */
export function literalDeletes(command: string): {
  deletes: Array<{ start: number; end: number; caches: boolean; targets: string[] }>;
  movesFiles: boolean;
} | null {
  if (!/\brm\b/.test(command)) return null;
  const text = withoutHeredocBodies(command);
  const tokens = text === null ? null : tokenizeShell(text);
  if (text === null || !tokens) return null;
  if (mayRedefineCommands(tokens, splitSegments(tokens, text.length))) return null;
  const commands = simpleCommands(tokens);
  const variables = new Map<string, string>();
  for (const { words, before, after } of commands) {
    const parts = words.map((word) => ASSIGNMENT.exec(word.text));
    if (words.length === 0 || !parts.every((part) => part !== null)) continue;
    if (![before, after].every((mark) => mark === undefined || /^(?:;|\n)+$/.test(mark))) continue;
    if (
      /[({]|\b(?:if|for|while|until|select|case|function)\b/.test(text.slice(0, words[0].start))
    ) {
      continue;
    }
    for (const part of parts) {
      const [, name, value] = part;
      const mentions = text.match(new RegExp(String.raw`(?<!\$|\$\{|\w)${name}\b`, "g"));
      if (mentions?.length === 1) variables.set(name, value);
    }
  }
  const setBefore = (name: string, index: number) =>
    text.search(new RegExp(String.raw`(?<!\$|\$\{|\w)${name}=`)) < index;
  const deletes = commands.flatMap(({ words: all, after }) => {
    const words = withoutReservedWords(all);
    if (words[0]?.text !== "rm" || after === "(" || after === "`") return [];
    const targets: string[] = [];
    for (const { text: word, start } of words.slice(1)) {
      if (/^-[rRfvd]+$/.test(word)) continue;
      const target = word
        .replace(/^(["'])(.*)\1$/, (whole, quote: string, inner: string) =>
          quote === "'" && inner.includes("$") ? whole : inner,
        )
        .replace(/\$(?:(\w+)|\{(\w+)\})/g, (whole, plain?: string, braced?: string) => {
          const name = plain ?? braced ?? "";
          return setBefore(name, start) ? (variables.get(name) ?? whole) : whole;
        });
      if (word.startsWith("-") || !PLAIN_PATH.test(target)) return [];
      targets.push(target);
    }
    const caches = targets.length > 0 && targets.every((target) => CACHE_FOLDER.test(target));
    return caches || (targets.length > 0 && targets.every((target) => target.startsWith("/")))
      ? [{ start: words[0].start, end: words[0].end, caches, targets }]
      : [];
  });
  // Read in scripts too, so in the whole command and not only in what the shell runs.
  const movesFiles =
    /\b(?:mv|ln|mount\w*|hdiutil|rsync|ditto|shutil|\w*(?:move|rename|replace|link)\w*)\b/i.test(
      command,
    );
  return deletes.length > 0 ? { deletes, movesFiles } : null;
}

/** Sensitive command names, matched where a command runs rather than anywhere in the text. */
const SENSITIVE_COMMAND_NAMES = new Set([
  "sudo",
  "rm",
  "dd",
  "mkfs",
  "diskutil",
  "shutdown",
  "reboot",
  "killall",
]);

/**
 * The commands that stay barred even once someone turns on
 * `cowork tools auto-approve run_command`: taking another identity, overwriting a device, and
 * stopping the machine. `rm` is deliberately absent — clearing a directory before rebuilding it
 * is the ordinary work that setting exists to allow. Under Full access no sandbox limits the path;
 * the guardrails still block `rm` of `/`, a home folder or a system folder.
 */
const AUTO_APPROVAL_BARRED_COMMAND_NAMES = new Set([
  "sudo",
  "doas",
  "dd",
  "mkfs",
  "diskutil",
  "shutdown",
  "reboot",
  "killall",
]);

/**
 * Commands that never run their arguments, so a sensitive name among them is text, not a
 * command: a message, a pattern, or a line written to a file. Every other command — an
 * interpreter, a shell keyword, anything unrecognized — is read the conservative way instead.
 */
const DATA_ONLY_COMMANDS = new Set([
  "echo",
  "printf",
  "cat",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "git",
  "head",
  "tail",
  "wc",
  "ls",
  "sort",
  "uniq",
  "diff",
  "comm",
  "true",
  "false",
  "test",
]);

/**
 * True when the command runs one of the sensitive commands, rather than only mentioning it:
 * `sudo apt-get install` does, `echo "run it with sudo" > README.md` and `grep sudo auth.log`
 * do not.
 *
 * Only a command that never runs its arguments can clear a sensitive word this way. Everything
 * else — an interpreter, a shell keyword, a name from a variable or a substitution, a command
 * this does not recognize, or text the parser cannot read at all — falls back to matching the
 * whole text, so an unforeseen shape is refused rather than allowed.
 */
export function runsSensitiveShellCommand(command: string): boolean {
  return runsListedCommand(command, SENSITIVE_COMMAND_NAMES, SENSITIVE_SHELL_COMMAND_WORD);
}

/**
 * True when the command runs one of the commands that no auto-approval setting may clear.
 * Narrower than {@link runsSensitiveShellCommand} by exactly one name, `rm`, so that
 * `cowork tools auto-approve run_command on` means what it says; everything else is read the
 * same conservative way, and an unreadable command is still barred.
 */
export function runsAutoApprovalBarredCommand(command: string): boolean {
  return runsListedCommand(
    command,
    AUTO_APPROVAL_BARRED_COMMAND_NAMES,
    AUTO_APPROVAL_BARRED_COMMAND_WORD,
  );
}

/** Shared walk: does `command` run one of `names`, rather than only mentioning one? */
function runsListedCommand(command: string, names: Set<string>, fallback: RegExp): boolean {
  // A file the command only writes is text, whatever words it holds.
  const text = maskWrittenFileContents(String(command || ""));
  if (!text) return false;
  const tokens = tokenizeShell(text);
  if (!tokens) return fallback.test(text);
  const segments = splitSegments(tokens, text.length);
  if (!segments.length || mayRedefineCommands(tokens, segments)) {
    return fallback.test(text);
  }
  // `$( … )` and backticks run commands wherever they sit, arguments included.
  if (tokens.some((token) => token.kind === "word" && /\$\(|`/.test(token.text))) {
    return fallback.test(text);
  }
  for (const segment of segments) {
    const index = commandWordIndex(segment.words);
    if (index < 0) return fallback.test(text);
    // The wrappers in front of the command word run too: `sudo rm`, `xargs -0 rm`.
    for (const word of segment.words.slice(0, index + 1)) {
      if (/[$`]/.test(word.text)) return fallback.test(text);
      const name = commandName(word);
      // `mkfs.ext4` and `rm.sh` carry the sensitive name; read the part before the suffix too.
      if (names.has(name) || names.has(name.split(".")[0])) {
        return true;
      }
    }
    if (!DATA_ONLY_COMMANDS.has(commandName(segment.words[index]))) {
      return fallback.test(text);
    }
  }
  return false;
}

/**
 * `dd` and `reboot` where they can be the program. In code `dd` is often a variable, as in
 * `dd=sqrt(x)`, `2*dd*y` or `f(dd, 1)`, and what follows it there can't follow the program's name;
 * `{dd,of=x}` is a list the shell expands to a command, and `(dd) >x` writes. `last reboot` prints when it started.
 */
export const DD_PROGRAM = String.raw`dd\b(?![=*:/\[\]-]|\s*[=+]|\s*\)(?!\s*\d*[<>])|\.(?!exe\b)|(?<!\{[^\s{}]*)\s*,)`;
export const REBOOT_PROGRAM = String.raw`(?<!\blast[ \t])reboot\b`;

/** Match sensitive command words in executable text, including shell command substitutions. */
export const SENSITIVE_SHELL_COMMAND_WORD = new RegExp(
  String.raw`(?:^|[\s;&|()\x60'"])(?:(?:\/usr)?\/s?bin\/)?(?:(?:sudo|rm|mkfs|diskutil|shutdown|killall)\b|${DD_PROGRAM}|${REBOOT_PROGRAM})`,
  "i",
);

/**
 * As {@link SENSITIVE_SHELL_COMMAND_WORD}, for the names no auto-approval setting may clear.
 * `=` counts as a boundary here, so `alias x=sudo` and `SUDO=sudo` are read as the privilege
 * escalation they set up; this predicate is only ever consulted for text the walk above could
 * not read plainly, where naming one of these at all is reason enough to keep asking.
 */
const AUTO_APPROVAL_BARRED_COMMAND_WORD = new RegExp(
  String.raw`(?:^|[\s;&|()\x60'"=])(?:(?:\/usr)?\/s?bin\/)?(?:(?:sudo|doas|mkfs|diskutil|shutdown|killall)\b|${DD_PROGRAM}|${REBOOT_PROGRAM})`,
  "i",
);

/**
 * URLs count as network access unless their authority is a bare loopback host.
 * Userinfo or a backslash next to a loopback name can hide another host
 * (`http://evil.example\@localhost`), so those count as network access too.
 */
function containsNonLoopbackUrl(text: string): boolean {
  for (const match of text.matchAll(URL_AUTHORITY_PATTERN)) {
    if (!LOOPBACK_AUTHORITY_PATTERN.test(match[1] || "")) return true;
  }
  return false;
}

/**
 * Network tools named by path (`/usr/bin/curl`), git network subcommands after
 * global options (`git -C repo fetch`), and `fetch` subcommands of any tool
 * (`pnpm fetch`, `cargo fetch`).
 */
function isNetworkSegment(segment: ShellSegment): boolean {
  for (const word of segment.words) {
    const text = unquote(word.text);
    if (text.toLowerCase() === "fetch") return true;
    if (text.includes("/") && NETWORK_TOOLS.has(commandName(word))) return true;
  }
  const index = commandWordIndex(segment.words);
  if (index < 0 || commandName(segment.words[index]) !== "git") return false;
  const args = segment.words.slice(index + 1);
  const subcommandIndex = gitSubcommandIndex(args);
  return (
    subcommandIndex >= 0 &&
    GIT_NETWORK_SUBCOMMANDS.has(unquote(args[subcommandIndex].text).toLowerCase())
  );
}

function interpreterFamily(token: ShellToken): InterpreterFamily | null {
  const name = commandName(token);
  if (/^(?:python|pypy)[0-9.]*$/.test(name) || name === "py" || name === "ipython") return "python";
  if (name === "node" || name === "nodejs" || name === "tsx" || name === "ts-node") return "node";
  if (name === "bun" || name === "deno" || name === "ruby" || name === "perl" || name === "php") {
    return name;
  }
  if (/^(?:sh|bash|zsh|dash|ksh|mksh|ash|fish)$/.test(name)) return "shell";
  return null;
}

function isInlineCodeFlag(family: InterpreterFamily, text: string): boolean {
  switch (family) {
    case "python":
      return /^-[A-Za-z]*c$/.test(text) || /^-c\S/.test(text);
    case "shell":
      return /^-[A-Za-z]*c$/.test(text);
    case "node":
    case "bun":
      return (
        /^(?:-e|-p|-pe|--eval|--print)$/.test(text) || /^(?:--(?:eval|print)=|-[ep]\S)/.test(text)
      );
    case "ruby":
      return /^-[A-Za-z]*e$/.test(text) || /^-e\S/.test(text);
    case "perl":
      return /^-[A-Za-z]*[eE]$/.test(text) || /^-[eE]\S/.test(text);
    case "php":
      return /^-[rBRE]$/.test(text) || /^-r\S/.test(text);
    default:
      return false;
  }
}

/**
 * Where an interpreter's code comes from: an inline code flag, a script (or
 * module) path, or neither, in which case it reads its program from stdin.
 */
function locateInterpreterCode(
  family: InterpreterFamily,
  args: ShellToken[],
): { inline?: ShellToken; script?: ShellToken } {
  for (let index = 0; index < args.length; index += 1) {
    const text = args[index].text;
    if (isInlineCodeFlag(family, text)) return { inline: args[index] };
    if (text === "-" || (family === "shell" && /^-[A-Za-z]*s$/.test(text))) return {};
    if (
      text === "--" ||
      (family === "python" && text === "-m") ||
      (family === "php" && text === "-f")
    ) {
      return { script: args[index + 1] };
    }
    if (/^[-+]/.test(text)) {
      if (INTERPRETER_ARG_OPTIONS[family].has(text)) index += 1;
      continue;
    }
    if (family === "deno" && text === "eval") return { inline: args[index] };
    if ((family === "deno" || family === "bun") && text === "run") continue;
    // `python3 /dev/stdin <<EOF` reads its program from stdin too.
    if (/^\/dev\/(?:stdin|fd\/0)$/.test(text)) return {};
    return { script: args[index] };
  }
  return {};
}

/**
 * Code a command runs without showing it, by name: a file run by path, a
 * package script (`npm run fetch-data`), a package binary, a make target or a
 * sourced file.
 */
function entryPointNames(segment: ShellSegment): string[] {
  const index = commandWordIndex(segment.words);
  if (index < 0) return [];
  const word = segment.words[index];
  if (unquote(word.text).includes("/")) return [word.text];
  const name = commandName(word);
  if (!SCRIPT_RUNNERS.has(name)) return [];
  const operands: string[] = [];
  for (const token of segment.words.slice(index + 1)) {
    if (token.text === "--") break;
    if (!token.text.startsWith("-") && !token.text.includes("=")) operands.push(token.text);
  }
  if (ALL_OPERAND_RUNNERS.has(name)) return operands;
  const runIndex = operands.findIndex((operand) => operand === "run" || operand === "run-script");
  if (runIndex >= 0) return operands.slice(runIndex + 1, runIndex + 2);
  // npm only runs package scripts through `run`; the others accept a bare name.
  return name === "npm" ? [] : operands.slice(0, 1);
}

/** The interpreter, if any, that runs code at this word of the segment. */
function codeRunnerFamily(segment: ShellSegment, index: number): InterpreterFamily | null {
  const family = interpreterFamily(segment.words[index]);
  if (family) return family;
  // `source file` and `. file` run shell code, but `.` is also a common argument.
  const name = commandName(segment.words[index]);
  return (name === "source" || name === ".") && index === commandWordIndex(segment.words)
    ? "shell"
    : null;
}

/** The parts of a command that are code it runs; library names count only there. */
function codeScopes(text: string, segments: ShellSegment[]): string[] {
  const scopes: string[] = [];
  for (const segment of segments) {
    scopes.push(...entryPointNames(segment));
    const fedOnStdin = segment.pipedInto || segment.redirects.some((op) => op.startsWith("<"));
    for (let index = 0; index < segment.words.length; index += 1) {
      const family = codeRunnerFamily(segment, index);
      if (!family) continue;
      const code = locateInterpreterCode(family, segment.words.slice(index + 1));
      if (code.inline) scopes.push(text.slice(code.inline.start, segment.end));
      else if (code.script) scopes.push(code.script.text);
      // The program arrives on stdin from elsewhere in the command.
      else if (fedOnStdin) return [text];
    }
  }
  return scopes;
}

/**
 * Hide literal payloads that are only being written to a local file. URLs in
 * documentation text are data, not evidence that the shell will open a
 * socket. Executable heredocs (python/node/sh), pipelines, and special
 * /dev/tcp redirections intentionally remain unmasked and fail closed.
 */
function maskLocalFilePayloads(command: string): string {
  const lines = command.split(/\r?\n/);
  let dataOnlyDelimiter: string | null = null;
  const maskedLines: string[] = [];

  for (const line of lines) {
    if (dataOnlyDelimiter) {
      if (line.trim() === dataOnlyDelimiter) {
        maskedLines.push(line);
        dataOnlyDelimiter = null;
      } else {
        maskedLines.push("<local-file-payload>");
      }
      continue;
    }

    const catIndex = line.search(/\bcat\b/);
    const catSegment = catIndex >= 0 ? line.slice(catIndex) : "";
    const delimiterMatch = catSegment.match(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_-]*)\1/);
    const redirectionWithoutHeredoc = delimiterMatch
      ? catSegment.replace(delimiterMatch[0], "")
      : "";
    const hasLocalFileRedirection = /(?:^|\s)>>?\s*[^\s;&|]+/.test(redirectionWithoutHeredoc);
    const unsafeDataSink =
      !delimiterMatch ||
      !hasLocalFileRedirection ||
      /[|`]|\$\(/.test(catSegment) ||
      /\/dev\/(?:tcp|udp)\//i.test(catSegment);
    if (!unsafeDataSink) {
      dataOnlyDelimiter = delimiterMatch[2];
    }
    maskedLines.push(line);
  }

  const withoutDataOnlyHeredocs = maskedLines.join("\n");
  return withoutDataOnlyHeredocs.replace(
    /(\.write_text\(\s*)([rub]*)("""|''')[\s\S]*?\3(\s*\))/gi,
    "$1$2$3<local-file-payload>$3$4",
  );
}

/** Script files the command runs: interpreter scripts and files executed by path. */
function executedScripts(segments: ShellSegment[]): ShellToken[] {
  const scripts: ShellToken[] = [];
  for (const segment of segments) {
    const commandIndex = commandWordIndex(segment.words);
    if (commandIndex >= 0 && unquote(segment.words[commandIndex].text).includes("/")) {
      scripts.push(segment.words[commandIndex]);
    }
    for (let index = 0; index < segment.words.length; index += 1) {
      const family = codeRunnerFamily(segment, index);
      if (!family) continue;
      const script = locateInterpreterCode(family, segment.words.slice(index + 1)).script;
      if (script) scripts.push(script);
    }
  }
  return scripts;
}

/**
 * Whether the command runs a script that it also names elsewhere, as a redirect
 * target or as an argument of any command (`tee x.py`, `dd of=x.py`,
 * `cp /dev/stdin x.py`): the script may be written by the command itself, so
 * its content, a heredoc included, is code rather than data.
 */
function runsScriptItAlsoNames(tokens: ShellToken[], segments: ShellSegment[]): boolean {
  const normalizePath = (text: string) => unquote(text).replace(/^\.\//, "");
  const scripts = executedScripts(segments);
  if (scripts.length === 0) return false;
  const scriptStarts = new Set(scripts.map((script) => script.start));
  const named = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "word" || scriptStarts.has(token.start)) continue;
    named.add(normalizePath(token.text));
    // `of=x.py`, `--output=x.py`
    const equals = token.text.lastIndexOf("=");
    if (equals >= 0) named.add(normalizePath(token.text.slice(equals + 1)));
  }
  return scripts.some((script) => named.has(normalizePath(script.text)));
}

const NESTED_COMMAND_DEPTH_LIMIT = 3;
// A quoted string that names an interpreter, shell or script runner is likely
// code another command runs (`watch '…'`, `su -c '…'`, `alias x='…'`).
const NESTED_CODE_HINT =
  /(?:^|[\s;&|()`'"])(?:python[0-9.]*|pypy[0-9.]*|py|ipython|node|nodejs|tsx|ts-node|bun|deno|ruby|perl|php|sh|bash|zsh|dash|ksh|mksh|ash|fish|eval|source|npm|pnpm|yarn|npx|bunx|uv|uvx|pipx|poetry|pdm|hatch|go|dotnet|swift|make|just|java|rscript|watch)(?=$|[\s;&|()`'"])/i;

function stripOuterQuotes(text: string): string {
  const quote = text[0];
  if ((quote === "'" || quote === '"') && text.length >= 2 && text.endsWith(quote)) {
    const inner = text.slice(1, -1);
    return quote === '"' ? inner.replace(/\\(["\\$`])/g, "$1") : inner;
  }
  return unquote(text);
}

/** Command text nested in quoted arguments: everything `eval` runs and code-like strings. */
function nestedCommands(segments: ShellSegment[]): string[] {
  const nested: string[] = [];
  for (const segment of segments) {
    const index = commandWordIndex(segment.words);
    if (index >= 0 && commandName(segment.words[index]) === "eval") {
      nested.push(
        segment.words
          .slice(index + 1)
          .map((word) => stripOuterQuotes(word.text))
          .join(" "),
      );
    }
    for (const word of segment.words) {
      if (!/["']/.test(word.text)) continue;
      // Also the quoted value of `alias x='…'`, `VAR='…'` or `--option='…'`.
      const equals = word.text.indexOf("=");
      const value =
        equals > 0 && equals < word.text.search(/["']/) ? word.text.slice(equals + 1) : word.text;
      const inner = stripOuterQuotes(value);
      if (NESTED_CODE_HINT.test(inner)) nested.push(inner);
    }
  }
  return nested;
}

function matchesAnywhere(text: string): boolean {
  return (
    NETWORK_COMMAND_PATTERNS.some((pattern) => pattern.test(text)) ||
    containsNonLoopbackUrl(text) ||
    NETWORK_LIBRARY_PATTERN.test(text)
  );
}

function classifyCommand(command: string, depth: number): boolean {
  const executableText = maskLocalFilePayloads(command);
  const tokens = tokenizeShell(executableText);
  // Unbalanced quoting: nothing can be attributed to data, so match it all.
  if (!tokens) return matchesAnywhere(executableText);
  const commandSegments = splitSegments(tokens, executableText.length);
  // Even a heredoc written to a file is code once the command runs that file.
  if (runsScriptItAlsoNames(tokens, commandSegments)) return matchesAnywhere(command);
  const maskedText = maskDataArguments(executableText, tokens, commandSegments);
  if (NETWORK_COMMAND_PATTERNS.some((pattern) => pattern.test(maskedText))) return true;
  if (containsNonLoopbackUrl(maskedText)) return true;
  // Masking replaces whole words with a bare placeholder, so quoting stays balanced.
  const segments = splitSegments(tokenizeShell(maskedText) ?? [], maskedText.length);
  if (segments.some(isNetworkSegment)) return true;
  if (codeScopes(maskedText, segments).some((scope) => NETWORK_LIBRARY_PATTERN.test(scope))) {
    return true;
  }
  const nested = nestedCommands(segments);
  // Past the recursion limit, fail closed: match nested code as a whole.
  return depth < NESTED_COMMAND_DEPTH_LIMIT
    ? nested.some((inner) => classifyCommand(inner, depth + 1))
    : nested.some(matchesAnywhere);
}

export function isLikelyNetworkShellCommand(command: string | undefined | null): boolean {
  const normalized = typeof command === "string" ? command.trim() : "";
  return normalized ? classifyCommand(normalized, 0) : false;
}

const SHELL_RESERVED_WORDS = new Set([
  "if",
  "then",
  "elif",
  "else",
  "while",
  "until",
  "do",
  "!",
  "{",
]);
// Commands that take another command as arguments, after options of their own.
const COMMAND_CARRIERS = new Set([
  ...COMMAND_WRAPPERS,
  "find",
  "parallel",
  "watch",
  "ssh",
  "docker",
  "docker-compose",
  "podman",
  "nvm",
  "fnm",
  "volta",
  "mise",
  "direnv",
  "dotenv",
  "doppler",
]);
// Bounds the work on absurd input; real commands carry one or two others.
const CARRIED_COMMAND_LIMIT = 50;
const READS_COMMANDS_FROM_STDIN = /^(?:(?:ba|z|da|k|mk|a|fi)?sh|ssh)$/;

/** One program a shell command starts, with quotes removed from its arguments. */
export interface ShellInvocation {
  /** Program name in lower case, without its folder, version tag or Windows extension. */
  name: string;
  args: string[];
}

interface Heredoc {
  body: string;
  /** Words of the command that reads it, including commands it is piped into. */
  readerWords: string[];
  /** `<<'EOF'`: the shell expands nothing in the body. */
  quoted: boolean;
}

/** Words of the simple command around a heredoc operator. Quoted text with spaces becomes `Q`. */
function heredocReaderWords(before: string, after: string): string[] {
  const simplify = (text: string) =>
    text
      .replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g, (_, single?: string, double?: string) => {
        const inner = single ?? double ?? "";
        return /[^\w./~@%+:,=-]/.test(inner) ? "Q" : inner;
      })
      .replace(/\d*[<>]&[\d-]*|&>+/g, " ");
  const reader = simplify(before)
    .split(/[;&|(`]/)
    .pop();
  const pipeline = simplify(after).split(/;|&&|\|\||[)`]/)[0];
  return `${reader} ${pipeline}`.split(/[\s|<>]+/).filter(Boolean);
}

/** Take heredoc bodies out of a command. One without its end marker stays in the text. */
function extractHeredocs(command: string): { text: string; heredocs: Heredoc[] } {
  if (!command.includes("<<")) return { text: command, heredocs: [] };
  const lines = command.split("\n");
  const markers = new Map<string, { at: number[]; next: number }>();
  lines.forEach((line, index) => {
    const marker = line.trim();
    if (!/^[A-Za-z_][\w-]*$/.test(marker)) return;
    const entry = markers.get(marker);
    if (entry) entry.at.push(index);
    else markers.set(marker, { at: [index], next: 0 });
  });
  const kept: string[] = [];
  const heredocs: Heredoc[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    kept.push(line);
    let bodyStart = index + 1;
    for (const match of line.matchAll(/(?<!<)<<-?[ \t]*(['"]?)([A-Za-z_][\w-]*)\1/g)) {
      const marker = markers.get(match[2]);
      if (!marker) continue;
      while (marker.at[marker.next] < bodyStart) marker.next += 1;
      const bodyEnd = marker.at[marker.next];
      if (bodyEnd === undefined) continue;
      heredocs.push({
        body: lines.slice(bodyStart, bodyEnd).join("\n"),
        readerWords: heredocReaderWords(
          line.slice(0, match.index),
          line.slice(match.index + match[0].length),
        ),
        quoted: match[1] !== "",
      });
      bodyStart = bodyEnd + 1;
    }
    index = bodyStart - 1;
  }
  return { text: kept.join("\n"), heredocs };
}

/** Text inside `$(…)` and backticks that the shell runs: not escaped, not in single quotes. */
function commandSubstitutions(text: string, isHeredocBody = false): string[] {
  const found: string[] = [];
  let quote = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote === "'") {
      if (char === "'") quote = "";
    } else if (char === "\\") {
      index += 1;
    } else if (!isHeredocBody && (char === '"' || (char === "'" && !quote))) {
      quote = quote ? "" : char;
    } else if (
      !isHeredocBody &&
      !quote &&
      char === "#" &&
      (index === 0 || /[\s;&|(]/.test(text[index - 1]))
    ) {
      while (index + 1 < text.length && text[index + 1] !== "\n") index += 1;
    } else if (char === "`") {
      let end = index + 1;
      while (end < text.length && text[end] !== "`") end += text[end] === "\\" ? 2 : 1;
      found.push(text.slice(index + 1, end));
      index = end;
    } else if (char === "$" && text[index + 1] === "(") {
      const end = closingParenthesis(text, index + 2);
      found.push(text.slice(index + 2, end));
      index = end;
    }
  }
  return found;
}

/** Offset of the `)` that closes a group whose content starts at `start`, or the text's end. */
function closingParenthesis(text: string, start: number): number {
  let depth = 1;
  let quote = "";
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\" && quote !== "'") index += 1;
    else if (quote) quote = char === quote ? "" : quote;
    else if (char === "'" || char === '"') quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")" && --depth === 0) return index;
  }
  return text.length;
}

/** Shell scripts the command runs, as named, without `./`. `bash -n` only checks a script. */
function executedShellScripts(segments: ShellSegment[]): Set<string> {
  const running = segments.filter(
    (segment) =>
      !segment.words.some(
        (word, index) =>
          interpreterFamily(word) === "shell" &&
          /^-[A-Za-z]*n/.test(segment.words[index + 1]?.text ?? ""),
      ),
  );
  return new Set(
    executedScripts(running)
      .map((script) => unquote(script.text).replace(/^\.\//, ""))
      .filter((name) => !/\.(?!(?:sh|bash|zsh|ksh|command)$)[A-Za-z0-9]+$/i.test(name)),
  );
}

function matchesInvocation(
  command: string,
  programs: ReadonlySet<string>,
  matches: (invocation: ShellInvocation) => boolean,
  depth: number,
): boolean {
  const programName = (word = ""): string | undefined => {
    const name = (word.split("/").pop() || "")
      .toLowerCase()
      .replace(/[:@].*$/, "")
      .replace(/\.(?:exe|cmd|bat)$/, "");
    return programs.has(name) ? name : undefined;
  };
  const startsAt = (words: string[], index: number): boolean => {
    const name = programName(words[index]);
    return name !== undefined && matches({ name, args: words.slice(index + 1) });
  };
  const startsAnywhere = (words: string[]): boolean => {
    let candidates = 0;
    return words.some(
      (word, index) =>
        programName(word) !== undefined &&
        ++candidates <= CARRIED_COMMAND_LIMIT &&
        startsAt(words, index),
    );
  };
  const nested = (inner: string) => matchesInvocation(inner, programs, matches, depth + 1);

  const { text, heredocs } = extractHeredocs(command);
  const tokens = tokenizeShell(text);
  if (!tokens || depth > NESTED_COMMAND_DEPTH_LIMIT) {
    // The structure is unknown, so any word may start a command.
    return text
      .split(/[;&|()`\n]+/)
      .some((part) => startsAnywhere(part.split(/\s+/).map(unquote).filter(Boolean)));
  }
  // The `2` of `2>/dev/null` belongs to the redirection; it is not an argument.
  const words = tokens.filter(
    (token, index) =>
      !(/^\d+$/.test(token.text) && tokens[index + 1]?.kind === "redirect") ||
      tokens[index + 1].start !== token.end,
  );
  const segments = splitSegments(words, text.length);

  if (heredocs.length > 0) {
    const scripts = executedShellScripts(segments);
    for (const { body, readerWords, quoted } of heredocs) {
      // A heredoc is code when a shell reads it, or when it is written to a script run here.
      const isCode = readerWords.some(
        (word) =>
          READS_COMMANDS_FROM_STDIN.test(word.split("/").pop() || "") ||
          scripts.has(word.replace(/^of=/, "").replace(/^\.\//, "")),
      );
      if (isCode ? nested(body) : !quoted && commandSubstitutions(body, true).some(nested)) {
        return true;
      }
    }
  }
  if (commandSubstitutions(text).some(nested)) return true;

  // `bash <<< "…"`
  let shellReadsInput = false;
  for (const [index, token] of tokens.entries()) {
    if (token.kind === "separator") shellReadsInput = false;
    else if (token.kind === "word") shellReadsInput ||= interpreterFamily(token) === "shell";
    else if (shellReadsInput && token.text === "<<<" && tokens[index + 1]) {
      if (nested(stripOuterQuotes(tokens[index + 1].text))) return true;
    }
  }

  return segments.some((segment, segmentIndex) => {
    let first = 0;
    while (SHELL_RESERVED_WORDS.has(segment.words[first]?.text)) first += 1;
    // `function name { …`
    if (segment.words[first]?.text === "function") {
      first += segment.words[first + 2]?.text === "{" ? 3 : 2;
    }
    const parts = segment.words.slice(first);
    const plain = parts.map((word) => unquote(word.text));
    const index = commandWordIndex(parts);
    if (index < 0) return false;

    if (index > 0 || COMMAND_CARRIERS.has(commandName(parts[0]))) {
      // `xargs -I {} git …`, `find … -exec git …`: the carried command starts at a later word.
      if (startsAnywhere(plain)) return true;
    } else {
      if (startsAt(plain, index)) return true;
      // `aws-vault exec prod -- terraform …`
      const separator = plain.indexOf("--");
      if (separator > 0 && startsAt(plain, separator + 1)) return true;
    }

    const name = commandName(parts[index]).replace(/\.exe$/, "");
    if (name === "eval") {
      return nested(
        parts
          .slice(index + 1)
          .map((word) => stripOuterQuotes(word.text))
          .join(" "),
      );
    }
    // `echo "…" | bash`
    const next = segments[segmentIndex + 1];
    if (
      (name === "echo" || name === "printf") &&
      next?.pipedInto &&
      next.words.some((word) => READS_COMMANDS_FROM_STDIN.test(commandName(word))) &&
      parts.slice(index + 1).some((word) => nested(stripOuterQuotes(word.text)))
    ) {
      return true;
    }
    return parts.some((token, position) => {
      if (interpreterFamily(token) === "shell") {
        const rest = parts.slice(position + 1);
        const { inline } = locateInterpreterCode("shell", rest);
        const code = inline && rest[rest.indexOf(inline) + 1];
        return code !== undefined && nested(stripOuterQuotes(code.text));
      }
      if (!/^(?:cmd|powershell|pwsh|su|ssh|watch)(?:\.exe)?$/.test(commandName(token))) {
        return false;
      }
      return parts
        .slice(position + 1)
        .some((argument) => /\s/.test(argument.text) && nested(stripOuterQuotes(argument.text)));
    });
  });
}

/**
 * Whether a shell command starts one of the given programs in a way that `matches` accepts. It
 * looks at each simple command, commands nested in `sh -c`, `eval`, `$(…)`, `xargs` and
 * `find -exec`, text fed to a shell, and scripts the command writes and then runs. Quoted text,
 * comments and heredocs that are only data don't count. Commands hidden in files, package
 * scripts, aliases or variables can't be seen.
 */
export function someShellInvocation(
  command: string,
  programs: ReadonlySet<string>,
  matches: (invocation: ShellInvocation) => boolean,
): boolean {
  // A backslash at the end of a line continues the command on the next one.
  return matchesInvocation(command.replace(/\\\r?\n/g, " "), programs, matches, 0);
}
