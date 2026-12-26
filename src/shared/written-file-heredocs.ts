/**
 * Text that a shell command only writes to a file is not a command. `cat > a.glsl <<'EOF' … EOF`
 * with a variable named `dd` in it does not run `dd`, so a search for command names must skip it.
 *
 * Security: this only ever removes text from that search, so anything unusual keeps the whole
 * command. The file must be source code or prose by its name, nothing in it may start another
 * program, and every other command in the text must be on a short list that can't run it.
 *
 * Two kinds of text have a wider list, because no shell reads them by accident: source code for a
 * compiler (`cat > synth.cpp`, then `clang++ … && ./synth`), and a program that Python itself
 * reads (`python3 - <<'EOF'`, or `cat > a.py`, then `python3 a.py`). Beside those, compilers may
 * stand, copies of source code to source code, and programs run by their path that are not given
 * the written file. Such a Python program may call ffmpeg by name, which runs nothing itself.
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
const PYTHON_READS_IT = /(?:^|&&|;)[ \t]*python(?:3(?:\.\d+)?)?(?:[ \t]+-[uI])*(?:[ \t]+-)?[ \t]*$/;
/** Calls that turn the computer off without starting a program, and code in assembler. */
const ACTS_WITHOUT_A_PROGRAM = /\b(?:reboot|shutdown|syscall|asm|__asm\w*)\s*(?:volatile\s*)?\(/i;
/** The same in Python, where a call starts on the line of its name: `# at shutdown` is none. */
const PYTHON_ACTS = /\b(?:reboot|shutdown|syscall|asm|__asm\w*)[ \t\\]*\(/i;
/** A program that writes a script could have it run later in the same command. */
const WRITES_A_SCRIPT = /#!|chmod|\.(?:sh|bash|zsh|command|tool)\b/i;
/** Ways to start a program that STARTS_PROGRAMS leaves out, such as `run = os.system`. */
const COULD_START_PROGRAMS =
  /\b(?:system|fork\w*|exec\w*|posix_\w+|startfile|dlsym|dlopen|launchPath|executableURL|NSTask|NSWorkspace|LSOpen\w*|ShellExecute\w*|WinExec|CreateProcess\w*)\b/i;
/** A compiler. It reads the written file as source code. */
const COMPILER =
  /^(?:(?:clang|gcc|g\+\+|clang\+\+|cc|c\+\+|swiftc|rustc|nvcc|glslc|glslangValidator)(?=\s|$)|xcrun\s+(?:-sdk\s+\w+\s+)?(?:metal|metallib|clang|clang\+\+|swiftc)(?=\s|$)|(?:go|cargo)\s+(?:build|run)(?=\s|$))/;
/** A program run by its path, without an ending that would make it a script. */
const PROGRAM_PATH =
  /^(?:\/Applications\/[\w.-]+\.app\/Contents\/MacOS\/[\w-]+|(?:\.\/|[\w-]+\/)(?:[\w-]+\/)*(?:[\w-]+|a\.out))$/;

/** A shell script that was there before. It may stand beside a program that Python reads itself. */
const SCRIPT_PATH = /^(?:\.\/|[\w-]+\/)(?:[\w-]+\/)*[\w-]+\.sh$/;

/** Such a script that gets its input through a pipe, which could be text to run. */
const PIPE_INTO_SCRIPT = /\|\s*[\w./-]+\.sh\b/;
/** `ls () (…)` gives a harmless name another meaning. */
const DEFINES_A_FUNCTION = /\(\s*\)/;
/** A file of plain text that a program beside the heredoc could be told to run line by line. */
const NAMES_A_LIST = /[\w.+-]+\.(?:txt|cfg|conf|ini|in|list|lst|cmds?)(?=$|[\s;&|)"'])/gi;

/** `F="75 98 150"`: a value in quotes, not a command name. */
const QUOTED_SETTING =
  /(^|[;&\n])[ \t]*(?!PATH|path)\w+=(?:"[^"$`\\]*"|'[^']*')(?=[ \t]*(?:$|[;&\n]))/g;

const SETTING_VALUES = /\b\w+=(?:"[^"]*"|'[^']*'|\([^)]*\)|[^\s;&|]*)/g;

/** `F=(100 180 235)`: a list of numbers, not commands in brackets. */
const NUMBER_LIST = /(^|[;&\n])[ \t]*(?!PATH|path)\w+=\([\d \t.-]*\)(?=[ \t]*(?:$|[;&\n]))/g;

/** `(clang++ a.cpp | grep error) &`: brackets around commands. What is inside is still read. */
const GROUP_START = /(^|[;&|\n])[ \t]*\((?!\()/g;
const GROUP_END = /\)(?=[ \t]*(?:$|[;&|\n]))/g;

/** `SUB=2 LOAD=data/a ./render`: settings for one program, none that change how programs start. */
const PROGRAM_SETTINGS =
  /^(?:(?!PATH|LD_|DYLD_|ENV=|BASH|SHELL|IFS|CDPATH|PYTHON|NODE)[A-Z][A-Z0-9_]*=[\w./+-]*[ \t]+)+(?=[./\w-]+(?:\s|$))/;

/** `cp a.metal b.metal`: source code stays source code, which no shell reads by accident. */
const COPIES_SOURCE = new RegExp(
  String.raw`(^|[;&\n])[ \t]*cp[ \t]+(?:-p[ \t]+)?[\w./+-]+${COMPILED_FILE.source.slice(0, -1)}[ \t]+[\w./+-]+${COMPILED_FILE.source.slice(0, -1)}(?=[ \t]*(?:$|[;&\n]))`,
  "g",
);

/** A Python call of ffmpeg or ffprobe by a name in quotes, with its arguments in a list. */
const CALLS_FFMPEG =
  /\bsubprocess\.(?:run|call|check_call|check_output)\(\s*\[\s*(['"])(?:ffmpeg|ffprobe)\1(?=\s*[,\]])/g;
/** What could make that name mean another program. */
const CHANGES_THE_CALL = /\b(?:executable|env|preexec_fn)\s*=|environ|putenv|\*\*/;

/** A Python program without its calls of ffmpeg, so that any other call still shows. */
function withoutFfmpegCalls(body: string): string {
  if (CHANGES_THE_CALL.test(body)) return body;
  return body
    .replace(CALLS_FFMPEG, "ffmpeg([")
    .replace(/^([ \t]*import\b[^\n;]*?)\bsubprocess\b(?!\s+as\b)/gm, "$1ffmpeg");
}

/** `grep -E 'error|warning'`: the pattern is not two commands. */
const GREP_PATTERN = /(?<=[\s|;&]e?grep(?:[ \t]+-\w+)*[ \t]+)(?:'[^'\n]*'|"[^"$`\\\n]*")(?=\s|$)/g;

/** What a program needs to start another one. Files that use any of it are read in full. */
const STARTS_PROGRAMS =
  /subprocess|popen|spawn|child_process|execa|(?<![.\w])zx\b|pexpect|paramiko|fabric|\bpty\b|ctypes|cffi|importlib|__import__|__builtins__|getattr|globals|\bshell\b|osascript|applescript|\bCommand\b|\bProcess\b|ProcessBuilder|\bRuntime\b|\b(?:system|startfile|eval|exec\w*|posix\w*|fork\w*|compile|include_str|dlsym|dlopen)\s*[(!]|import\s*\(|require\s*\(\s*[^'"\s]|\bfrom\s+(?:os|posix)\s+import\b/i;

/** Commands that could run, or make runnable, a file that was just written. */
const HANDS_FILES_TO_A_SHELL =
  /(?:^|[\s;&|()'"`/=])(?:(?:ba|z|da|k|mk|a|fi|c|tc)?sh|source|eval|exec|xargs|parallel|env|chmod|install|ssh|make|cmake|ninja|just|npm|npx|pnpm|yarn|bunx?|watch|at|crontab|launchctl|perl|ruby|php|osascript|powershell|pwsh|cmd|find|ln|mv|cp|sed|awk)(?=$|[\s;&|()'"`])|(?:^|[\s;&|(])\.(?=\s)/i;

/** Text from a file could become a command: `$(cat notes.txt)`, `$line`. Counting is harmless. */
const RUNS_TEXT = /`|[$<>]\(|<<<|(?:^|[;&|(\n]|\b(?:do|then|else|time|nohup|command)\b)\s*["']?\$/;
const HARMLESS_SUBSTITUTION = /\$\((?:seq|date|nproc|pwd)\b[^()`$]*\)/g;

/**
 * What may stand beside the heredoc. None of these runs a file, except the last two groups. An `rm`
 * asks for itself: only the text of the heredoc is left out.
 */
const HARMLESS_COMMAND =
  /^(?:cat|cd|cmp|date|diff|du|echo|egrep|false|ffmpeg|ffprobe|fgrep|file|grep|head|ls|mkdir|printf|pwd|rm|seq|sleep|stat|tail|test|touch|true|wait|wc|done|fi)$/;
/** These run a script by its name. What is written to that script is searched for programs. */
const SCRIPT_RUNNER = /^(?:(?:\.\/)?\.?venv\/bin\/)?(?:python(?:3(?:\.\d+)?)?|node)$/;
const SCRIPT_ARGUMENTS = /^(?:-[uB]\s+)*["']?[\w./@+-]+\.(?:py|js|mjs|cjs)["']?(?:\s|$)/;
const HARMLESS_REDIRECT =
  /(?:\d|&)?>>?[ \t]*(?:&\d|\/dev\/null|[\w./@+-]+\.(?:log|txt|csv|tsv|json|md))(?=$|[\s;&|)])/g;

/**
 * Whether nothing in this text, the heredocs left out, could run a file. `isAlsoFine` can add
 * commands to the list.
 */
function onlyHarmlessCommands(
  text: string,
  isAlsoFine: (name: string, command: string) => boolean = () => false,
): boolean {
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
    if (HARMLESS_COMMAND.test(name) || isAlsoFine(name, command)) return true;
    return SCRIPT_RUNNER.test(name) && SCRIPT_ARGUMENTS.test(command.slice(name.length).trim());
  });
}

const unquote = (word: string): string => word.replace(/^(['"])(.*)\1$/, "$2");

/** Whether what follows this text is read as commands, not as part of a string or a comment. */
export function endsOutsideQuotesAndComments(text: string): boolean {
  let quote = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\" && quote !== "'") {
      if (index + 1 === text.length) return false;
      index += 1;
    } else if (quote) quote = char === quote ? "" : quote;
    else if (char === "'" || char === '"' || char === "`") quote = char;
    else if (char === "#" && (index === 0 || /[\s;&|()]/.test(text[index - 1]))) {
      const end = text.indexOf("\n", index);
      if (end < 0) return false;
      index = end;
    }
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
    if (
      !operator ||
      line.split("<<").length !== 2 ||
      !endsOutsideQuotesAndComments([...outer, line.slice(0, operator.index)].join("\n"))
    ) {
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
  const around = outer.join("\n").replace(COPIES_SOURCE, "$1");
  if (
    DEFINES_A_FUNCTION.test(around) ||
    HANDS_FILES_TO_A_SHELL.test(around) ||
    RUNS_TEXT.test(around.replace(HARMLESS_SUBSTITUTION, "1"))
  ) {
    return command;
  }
  const others = beside.join("\n").replace(HARMLESS_SUBSTITUTION, "1");
  const onlyHarmless = onlyHarmlessCommands(others);
  // A compiler, and a program run by its path that is told nothing about the written files.
  // A copy of one counts as well.
  const names = [
    ...bodies.flatMap(({ file }) => (file ? [file] : [])),
    ...(others.match(COPIES_SOURCE) ?? []).map((copy) => copy.trim().replace(/^.*\s/, "")),
  ].map((file) => file.replace(/^.*\//, ""));
  const isInSetting = (others.match(SETTING_VALUES) ?? []).some((setting) =>
    names.some((file) => setting.includes(file)),
  );
  const lists = others.replace(HARMLESS_REDIRECT, " ").match(NAMES_A_LIST) ?? [];
  const programs: string[] = [];
  let runsScript = false;
  const onlyBuilds = onlyHarmlessCommands(
    others
      .replace(QUOTED_SETTING, "$1")
      .replace(NUMBER_LIST, "$1")
      .replace(COPIES_SOURCE, "$1")
      .replace(GREP_PATTERN, "x")
      .replace(GROUP_START, "$1")
      .replace(GROUP_END, ""),
    (_name, whole) => {
      const command = whole.replace(PROGRAM_SETTINGS, "");
      const [name] = command.split(/\s/, 1);
      if (COMPILER.test(command)) return command === whole;
      if (SCRIPT_PATH.test(name)) {
        // Nothing may tell it what to run.
        if (whole !== name || PIPE_INTO_SCRIPT.test(others)) return false;
        runsScript = true;
      } else if (!PROGRAM_PATH.test(name)) return false;
      if (/[*?[]/.test(command) || isInSetting) return false;
      if (names.some((file) => whole.includes(file))) return false;
      programs.push(name.replace(/^.*\//, ""));
      return true;
    },
  );
  for (const { file, at, body } of bodies) {
    if (file === undefined || (!onlyHarmless && /\.py$/i.test(file))) {
      const code = withoutFfmpegCalls(body);
      if (
        !onlyBuilds ||
        (runsScript && file !== undefined) ||
        STARTS_PROGRAMS.test(code) ||
        COULD_START_PROGRAMS.test(code) ||
        PYTHON_ACTS.test(body) ||
        WRITES_A_SCRIPT.test(body) ||
        // It could have written the program that is run beside it.
        programs.some((name) => new RegExp(String.raw`["'/]${name}["']`).test(body)) ||
        // Or a list of commands for it.
        (programs.length > 0 && lists.some((name) => body.includes(name)))
      ) {
        outer[at] = body;
      }
      continue;
    }
    if (STARTS_PROGRAMS.test(body)) {
      outer[at] = body;
      continue;
    }
    if (
      !onlyHarmless &&
      !(
        onlyBuilds &&
        !runsScript &&
        COMPILED_FILE.test(file) &&
        !COULD_START_PROGRAMS.test(body) &&
        !ACTS_WITHOUT_A_PROGRAM.test(body)
      )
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
