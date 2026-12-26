/**
 * Text that a shell command only writes to a file is not a command. `cat > a.glsl <<'EOF' … EOF`
 * with a variable named `dd` in it does not run `dd`, so a search for command names must skip it.
 *
 * Security: this only ever removes text from that search, so anything unusual keeps the whole
 * command. The file must be source code or prose by its name, nothing in it may start another
 * program, and every other command in the text must be on a short list that can't run it.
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

/** What a program needs to start another one. Files that use any of it are read in full. */
const STARTS_PROGRAMS =
  /subprocess|popen|spawn|child_process|execa|zx|pexpect|paramiko|fabric|\bpty\b|ctypes|cffi|importlib|__import__|__builtins__|getattr|globals|\bshell\b|osascript|applescript|\bCommand\b|\bProcess\b|ProcessBuilder|\bRuntime\b|\b(?:system|startfile|eval|exec\w*|posix\w*|fork\w*|compile|include_str|dlsym|dlopen)\s*[(!]|import\s*\(|require\s*\(\s*[^'"\s]|\bfrom\s+(?:os|posix)\s+import\b/i;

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
  const bodies: Array<{ file: string; at: number; body: string }> = [];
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
    if (!before || !after || files.length !== 1) return command;
    const isEnd = (text: string) => (operator[1] ? text.replace(/^\t+/, "") : text) === operator[3];
    const end = lines.findIndex((text, position) => position > index && isEnd(text));
    if (end < 0) return command;
    outer.push(line);
    // The command of the heredoc itself is known by now; what is before and after it is not.
    const rest = line.slice(operator.index + operator[0].length);
    beside.push(
      line.slice(0, before.index) + "\n" + rest.slice(after[0].replace(/(?:&&|;)$/, "").length),
    );
    bodies.push({
      file: unquote(files[0]),
      at: outer.length,
      body: lines.slice(index + 1, end).join("\n"),
    });
    outer.push(WRITTEN_FILE_PLACEHOLDER, lines[end]);
    index = end;
  }
  const around = outer.join("\n");
  if (
    HANDS_FILES_TO_A_SHELL.test(around) ||
    RUNS_TEXT.test(around.replace(HARMLESS_SUBSTITUTION, "1")) ||
    !onlyHarmlessCommands(beside.join("\n").replace(HARMLESS_SUBSTITUTION, "1"))
  ) {
    return command;
  }
  for (const { file, at, body } of bodies) {
    const isRunByPath = new RegExp(
      String.raw`(?:^|[;&|(\n])[ \t]*(?:\S+=\S*[ \t]+)*['"]?${file.replace(/[^\w/]/g, "\\$&").replace(/^(?:\\\.\/)?/, String.raw`(?:\./)?`)}['"]?(?=$|[\s;&|)])`,
    ).test(around);
    if (!TEXT_FILE.test(file) || body.startsWith("#!") || STARTS_PROGRAMS.test(body) || isRunByPath)
      outer[at] = body;
  }
  return outer.join("\n");
}
