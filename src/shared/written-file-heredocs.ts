/**
 * Text that a shell command only writes to a file is not a command. `cat > a.glsl <<'EOF' … EOF`
 * with a variable named `dd` in it does not run `dd`, so a search for command names must skip it.
 *
 * Security: this only ever removes text from that search, so anything unusual keeps the whole
 * command. The file must be source code or prose by its name, nothing in it may start another
 * program, and every other command in the text must be on a short list that can't run it.
 *
 * Two kinds of text need no such list, because no shell reads them by accident: source code for a
 * compiler (`cat > synth.cpp`, then `clang++ … && ./synth`), and a program that Python itself
 * reads (`python3 - <<'EOF'`). Beside those, only a shell and anything that could be one is ruled
 * out.
 */

export const WRITTEN_FILE_PLACEHOLDER = "WRITTEN_FILE_CONTENT";

const PATH_WORD = String.raw`(?:'[\w./ @+:-]+'|"[\w./ @+:-]+"|[\w./@+:-]+)`;
// The heredoc's own simple command: `cat > file <<'EOF'`, `cat <<'EOF' > file`, `tee file <<'EOF'`.
const BEFORE_OPERATOR = new RegExp(
  String.raw`(?:^|&&|;)[ \t]*(?:cat(?:[ \t]*>>?[ \t]*(${PATH_WORD}))?|tee(?:[ \t]+-a)?[ \t]+(${PATH_WORD})(?:[ \t]*>[ \t]*/dev/null)?)[ \t]*$`,
);
const AFTER_OPERATOR = new RegExp(
  String.raw`^(?:[ \t]*>>?[ \t]*(${PATH_WORD}))?[ \t]*(?:$|&&|;(?!;))`,
);
/** Only a quoted delimiter: otherwise the shell runs `$(…)` found in the text. */
const HEREDOC_OPERATOR = /<<(-?)[ \t]*(['"])([A-Za-z_]\w*)\2/;

const TEXT_FILE =
  /\.(?:glsl|vert|frag|comp|hlsl|metal|wgsl|c|cc|cpp|cxx|h|hpp|cu|cuh|rs|go|swift|java|kt|cs|m|mm|css|scss|html|svg|xml|md|txt|csv|tsv|tex|srt|vtt|py|js|mjs|cjs|jsx|ts|tsx)$/i;

/** Languages that are compiled first, so their text never reaches a shell as commands. */
const COMPILED_FILE =
  /\.(?:glsl|vert|frag|comp|hlsl|metal|wgsl|c|cc|cpp|cxx|h|hpp|cu|cuh|rs|go|swift|java|kt|cs|m|mm)$/i;
/** `python3 - <<'EOF'` or `python3 <<'EOF'`, alone on its line. */
const PYTHON_READS_IT = /(?:^|&&|;)[ \t]*python(?:3(?:\.\d+)?)?(?:[ \t]+-u)?(?:[ \t]+-)?[ \t]*$/;
/** Calls that turn the computer off without starting a program, and code in assembler. */
const ACTS_WITHOUT_A_PROGRAM = /\b(?:reboot|shutdown|syscall|asm|__asm\w*)\s*(?:volatile\s*)?\(/i;
/** A program that writes a script could have it run later in the same command. */
const WRITES_A_SCRIPT = /#!|chmod|\.(?:sh|bash|zsh|command|tool)\b/i;
/** A script that is run by its path, or a command name spelled with an escape or quotes. */
const RUNS_A_SCRIPT =
  /(?:^|[;&|(\n]|\b(?:do|then|else|time|nohup)\b)[ \t]*(?:\w+=\S*[ \t]+)*\S*(?:\.(?:sh|bash|zsh|command|tool|py|rb|pl)\b|["'\\*?[{])/;

/** `F="75 98 150"`: a value in quotes, not a command name. */
const QUOTED_SETTING = /(^|[;&\n])[ \t]*\w+=(?:"[^"$`\\]*"|'[^']*')(?=[ \t]*(?:$|[;&\n]))/g;

/** What a program needs to start another one. Files that use any of it are read in full. */
const STARTS_PROGRAMS =
  /subprocess|popen|spawn|child_process|execa|(?<![.\w])zx\b|pexpect|paramiko|fabric|\bpty\b|ctypes|cffi|importlib|__import__|__builtins__|getattr|globals|\bshell\b|osascript|applescript|\bCommand\b|\bProcess\b|ProcessBuilder|\bRuntime\b|\b(?:system|startfile|eval|exec\w*|posix\w*|fork\w*|compile|include_str|dlsym|dlopen)\s*[(!]|import\s*\(|require\s*\(\s*[^'"\s]|\bfrom\s+(?:os|posix)\s+import\b/i;

/** Commands that could run, or make runnable, a file that was just written. */
const HANDS_FILES_TO_A_SHELL =
  /(?:^|[\s;&|()'"`/=])(?:(?:ba|z|da|k|mk|a|fi|c|tc)?sh|source|eval|exec|xargs|parallel|env|chmod|install|ssh|make|cmake|ninja|just|npm|npx|pnpm|yarn|bunx?|watch|at|crontab|launchctl|perl|ruby|php|osascript|powershell|pwsh|cmd|find|ln|mv|cp|sed|awk)(?=$|[\s;&|()'"`])|(?:^|[\s;&|(])\.(?=\s)/i;

/** Text from a file could become a command: `$(cat notes.txt)`, `$line`. Counting is harmless. */
const RUNS_TEXT = /`|[$<>]\(|<<<|(?:^|[;&|(\n]|\b(?:do|then|else|time|nohup|command)\b)\s*["']?\$/;
const HARMLESS_SUBSTITUTION = /\$\((?:seq|date|nproc|pwd)\b[^()`$]*\)/g;

/** What may stand beside the heredoc. None of these runs a file, except the last two groups. */
const HARMLESS_COMMAND =
  /^(?:cat|cd|cmp|date|diff|du|echo|egrep|false|ffmpeg|ffprobe|fgrep|file|grep|head|ls|mkdir|printf|pwd|seq|sleep|stat|tail|test|touch|true|wait|wc|done|fi)$/;
/** These run a script by its name. What is written to that script is searched for programs. */
const SCRIPT_RUNNER = /^(?:(?:\.\/)?\.?venv\/bin\/)?(?:python(?:3(?:\.\d+)?)?|node)$/;
const SCRIPT_ARGUMENTS = /^(?:-[uB]\s+)*["']?[\w./@+-]+\.(?:py|js|mjs|cjs)["']?(?:\s|$)/;
const HARMLESS_REDIRECT =
  /(?:\d|&)?>>?[ \t]*(?:&\d|\/dev\/null|[\w./@+-]+\.(?:log|txt|csv|tsv|json|md))(?=$|[\s;&|)])/g;

/** Whether nothing in this text, the heredocs left out, could run a file. */
function onlyHarmlessCommands(text: string): boolean {
  const plain = text.replace(HARMLESS_REDIRECT, " ");
  // Escapes and braces can spell a command name in another way.
  if (/[<>\\{}]/.test(plain) || STARTS_PROGRAMS.test(plain)) return false;
  // Also splits inside of strings: a piece of one is not on the list, so that is read in full.
  return plain.split(/[;&|\n]/).every((piece) => {
    const command = piece
      .trim()
      .replace(/^(?:(?:do|then|else|if|while|until|time|nohup|!)(?:\s+|$))+/, "");
    if (!command || command.startsWith("#") || /^for\s+\w+\s+in\s/.test(command)) return true;
    const [name] = command.split(/\s/, 1);
    if (HARMLESS_COMMAND.test(name)) return true;
    return SCRIPT_RUNNER.test(name) && SCRIPT_ARGUMENTS.test(command.slice(name.length).trim());
  });
}

const unquote = (word: string): string => word.replace(/^(['"])(.*)\1$/, "$2");

/** Whether every quote in this text is closed, so the next line starts outside of a string. */
function quotesAreClosed(text: string): boolean {
  let quote = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\" && quote !== "'") index += 1;
    else if (quote) quote = char === quote ? "" : quote;
    else if (char === "'" || char === '"' || char === "`") quote = char;
  }
  return !quote;
}

/** The command with the contents of files it only writes replaced by a placeholder. */
export function maskWrittenFileContents(command: string): string {
  if (!command.includes("<<")) return command;
  const lines = command.split("\n");
  const outer: string[] = [];
  const beside: string[] = [];
  // Without a file, Python reads the text itself.
  const bodies: Array<{ file?: string; at: number; body: string }> = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.includes("<<")) {
      outer.push(line);
      beside.push(line);
      continue;
    }
    const operator = HEREDOC_OPERATOR.exec(line);
    if (!operator || line.split("<<").length !== 2 || !quotesAreClosed(outer.join("\n"))) {
      return command;
    }
    const before = BEFORE_OPERATOR.exec(line.slice(0, operator.index));
    const after = AFTER_OPERATOR.exec(line.slice(operator.index + operator[0].length));
    const files = [before?.[1], before?.[2], after?.[1]].filter(
      (file): file is string => file !== undefined,
    );
    const python = PYTHON_READS_IT.exec(line.slice(0, operator.index));
    const lead = before ?? python;
    if (!lead || !after || files.length !== (before ? 1 : 0)) return command;
    const isEnd = (text: string) => (operator[1] ? text.replace(/^\t+/, "") : text) === operator[3];
    const end = lines.findIndex((text, position) => position > index && isEnd(text));
    if (end < 0) return command;
    outer.push(line);
    // The command of the heredoc itself is known by now; what is before and after it is not.
    const rest = line.slice(operator.index + operator[0].length);
    beside.push(
      line.slice(0, lead.index) + "\n" + rest.slice(after[0].replace(/(?:&&|;)$/, "").length),
    );
    bodies.push({
      ...(before ? { file: unquote(files[0]) } : {}),
      at: outer.length,
      body: lines.slice(index + 1, end).join("\n"),
    });
    outer.push(WRITTEN_FILE_PLACEHOLDER, lines[end]);
    index = end;
  }
  const around = outer.join("\n");
  if (
    HANDS_FILES_TO_A_SHELL.test(around) ||
    RUNS_TEXT.test(around.replace(HARMLESS_SUBSTITUTION, "1"))
  ) {
    return command;
  }
  const others = beside.join("\n").replace(HARMLESS_SUBSTITUTION, "1");
  const onlyHarmless = onlyHarmlessCommands(others);
  // The names of a shell again, now without what could hide one.
  const noShell =
    !RUNS_A_SCRIPT.test(others.replace(QUOTED_SETTING, "$1")) &&
    !HANDS_FILES_TO_A_SHELL.test(around.replace(/["'\\]/g, ""));
  for (const { file, at, body } of bodies) {
    if (STARTS_PROGRAMS.test(body)) {
      outer[at] = body;
      continue;
    }
    if (file === undefined) {
      if (!noShell || ACTS_WITHOUT_A_PROGRAM.test(body) || WRITES_A_SCRIPT.test(body)) {
        outer[at] = body;
      }
      continue;
    }
    if (
      !onlyHarmless &&
      !(noShell && COMPILED_FILE.test(file) && !ACTS_WITHOUT_A_PROGRAM.test(body))
    ) {
      outer[at] = body;
      continue;
    }
    const isRunByPath = new RegExp(
      String.raw`(?:^|[;&|(\n])[ \t]*(?:\S+=\S*[ \t]+)*['"]?${file.replace(/[^\w/]/g, "\\$&").replace(/^(?:\\\.\/)?/, String.raw`(?:\./)?`)}['"]?(?=$|[\s;&|)])`,
    ).test(around);
    if (!TEXT_FILE.test(file) || body.startsWith("#!") || isRunByPath) outer[at] = body;
  }
  return outer.join("\n");
}
