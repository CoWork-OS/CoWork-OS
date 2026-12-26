import { describe, expect, it } from "vitest";
import {
  maskShellDataArguments,
  runsAutoApprovalBarredCommand,
  runsSensitiveShellCommand,
} from "../shell-network";
import { maskWrittenFileContents } from "../written-file-heredocs";

const write = (file: string, body: string, rest = "", delimiter = "'EOF'") =>
  `cat > ${file} <<${delimiter}\n${body}\nEOF${rest ? `\n${rest}` : ""}`;
const SHADER = "float dd = dot(ro, rd.zxy);\nreturn dd * dd;";

describe("text a command only writes to a file", () => {
  it.each([
    ["a shader", write("src/ball.glsl", SHADER, "wc -l src/ball.glsl")],
    ["after a folder is made", `mkdir -p src && ${write("src/ball.glsl", SHADER)}`],
    ["the target after the operator", `cat <<'EOF' > src/ball.glsl\n${SHADER}\nEOF`],
    ["tee", `tee src/ball.glsl <<'EOF' && ls\n${SHADER}\nEOF`],
    ["a tab-indented end", `cat > ball.glsl <<-'EOF'\n${SHADER}\n\tEOF`],
    [
      "a script that is run and starts nothing",
      write("a.py", "dd = 1\nprint(dd)", "python3 a.py & python3 a.py\nwait"),
    ],
    [
      "two files and a counted loop",
      `${write("a.py", "print(1)")}\n${write("b.glsl", SHADER, "for i in $(seq 1 3); do echo $i; done")}`,
    ],
    [
      "scripts with their output in a log",
      write(
        "a.py",
        "dd = 1",
        "# draw it\npython3 -u a.py --w 640 > out.log 2>&1 &\nwait; tail -3 out.log",
      ),
    ],
    [
      "a program that is compiled and run",
      write(
        "audio/synth.cpp",
        "// hiss after shutdown\nfloat dd = 1;",
        "clang++ -O3 audio/synth.cpp -o audio/synth 2>&1 | grep error; time ./audio/synth && ffmpeg -i a.wav -af ebur128=peak=true out.png",
      ),
    ],
    [
      "a shader that is compiled",
      write(
        "vol/k.metal",
        SHADER,
        'F="75 98 150"\nxcrun metal -c vol/k.metal -o k.air 2>&1 | grep -E "error|warning: x"\n/Applications/Blender.app/Contents/MacOS/Blender -b a.blend && ./vol/vol out $F',
      ),
    ],
    [
      "a program that Python reads itself",
      "python3 - <<'EOF'\nedit('a.cpp', 'after shutdown', 'float dd')\nEOF\nclang++ a.cpp -o a && ./a",
    ],
    ["prose", write("notes.md", "Ask your admin before you use sudo rm here.")],
  ])("does not read %s as commands", (_name, command) => {
    expect(runsSensitiveShellCommand(command)).toBe(false);
    expect(runsAutoApprovalBarredCommand(command)).toBe(false);
    expect(maskShellDataArguments(command)).not.toMatch(/\bdd\b|sudo/);
  });

  it.each([
    ["the command itself", write("a.glsl", "x", "sudo dd if=a of=/dev/disk2")],
    ["the line of the heredoc", `cat > a.md <<'EOF' && sudo reboot\nx\nEOF`],
    ["a shell that reads the text", "bash <<'EOF'\nsudo reboot\nEOF"],
    ["a pipe into a shell", "cat <<'EOF' | sh\nsudo reboot\nEOF"],
    ["a file handed to a shell", write("a.txt", "sudo reboot", "bash a.txt")],
    ["a sourced file", write("a.txt", "sudo reboot", ". a.txt")],
    ["a file run by its path", write("a.txt", "sudo reboot", "./a.txt")],
    ["a file made runnable", write("a.txt", "sudo reboot", "chmod +x *")],
    ["a file run as text", write("a.txt", "sudo reboot", "$(cat a.txt)")],
    ["lines run one by one", write("a.txt", "sudo reboot", "while read l; do $l; done < a.txt")],
    ["a shell that reads it as input", write("a.txt", "sudo reboot", "sh<a.txt")],
    ["a shell name with an escape", write("a.txt", "sudo reboot", "b\\ash a.txt")],
    ["a shell name with a pattern", write("a.txt", "sudo reboot", "/bin/ba?h a.txt")],
    ["a shell name with braces", write("a.txt", "sudo reboot", "{ba,}sh a.txt")],
    ["another shell", write("a.txt", "sudo reboot", "ksh93 a.txt")],
    ["a program that is not known", write("a.txt", "sudo reboot", "expect a.txt")],
    ["a changed search path", write("a.txt", "sudo reboot", "PATH=. python3 a.py")],
    ["a copy to a script", write("a.txt", "sudo reboot", "cat a.txt > a.sh")],
    ["code in an argument", write("a.txt", "sudo reboot", "python3 -c \"run('a.txt')\"")],
    ["a shell after the heredoc", "cat > a.txt <<'EOF' ; ksh93 a.txt\nsudo reboot\nEOF"],
    ["a shell script", write("a.sh", "sudo reboot")],
    ["a build file", write("Makefile", "all:\n\tsudo reboot")],
    ["a package file", write("package.json", '{"scripts":{"x":"sudo reboot"}}')],
    ["a script with its own interpreter", write("a.py", "#!/bin/bash\nsudo reboot")],
    ["an unquoted delimiter", write("a.md", "$(sudo reboot)", "", "EOF")],
    ["a heredoc without its end", "cat > a.md <<'EOF'\nsudo reboot"],
    ["text inside another string", `python3 -c "\n${write("a.md", "sudo reboot")}\n"`],
    ["a process substitution", `cat > >(sh) <<'EOF'\nsudo reboot\nEOF`],
    [
      "a python script that runs it",
      write("a.py", 'import subprocess\nsubprocess.run(["sudo", "reboot"])', "python3 a.py"),
    ],
    ["source that starts a program", write("a.cpp", 'system("sudo reboot");', "cc a.cpp && ./a")],
    ["source that turns it off itself", write("a.c", "// sudo\nreboot(0);", "cc a.c && ./a.out")],
    ["source handed to a shell", write("a.c", "sudo reboot", "bash a.c")],
    ["source handed to a quoted shell", write("a.c", "sudo reboot", "cc x.c; b''ash a.c")],
    ["source beside a script", write("a.c", "sudo reboot", "cc x.c; ./build.sh a.c")],
    ["prose beside a compiler", write("a.txt", "sudo reboot", "cc x.c; ./x a.txt")],
    ["Python that starts a program", `python3 - <<'EOF'\nos.system("sudo reboot")\nEOF`],
    [
      "Python that writes a script",
      `python3 - <<'EOF'\nopen("a.sh","w").write("sudo reboot")\nEOF\n./a`,
    ],
    ["source read by an unlisted shell", write("a.c", "sudo reboot", "cc x.c; ksh93 a.c")],
    ["source given to a program", write("a.c", "sudo reboot", "cc x.c -o x && ./x a.c")],
    ["source matched by a pattern", write("a.c", "sudo reboot", "cc x.c -o x && ./x *.c")],
    ["source copied to a program", write("a.c", "sudo reboot", "cat a.c > run; ./run")],
    ["source that hides `system`", write("a.cpp", 'auto f=system; f("sudo x");', "c++ a.cpp")],
    ["source that uses NSTask", write("a.mm", 'NSTask *t; t.path = @"sudo";', "clang a.mm")],
    ["Python that hides `system`", `python3 - <<'EOF'\ng=os.system\ng("sudo reboot")\nEOF`],
    [
      "Python that writes a program",
      `python3 - <<'EOF'\nopen("run","w").write("sudo reboot")\nEOF\n./run`,
    ],
    ["a heredoc in a comment", "# ; python3 - <<'EOF'\nsudo reboot\nEOF"],
    ["a written file in a comment", "# ; cat > a.c <<'EOF'\nsudo reboot\nEOF"],
    ["Python piped into a shell", `python3 - <<'EOF' | sh\nprint("sudo reboot")\nEOF`],
    ["a zx script", write("a.mjs", 'import "zx/globals";\nawait $`sudo reboot`', "node a.mjs")],
    ["os.system", write("a.py", 'import os\nos.system("sudo reboot")', "python3 a.py")],
    [
      "a node script that runs it",
      write("a.js", 'require("child_process").execSync("sudo reboot")', "node a.js"),
    ],
  ])("still reads %s", (_name, command) => {
    expect(runsSensitiveShellCommand(command)).toBe(true);
    expect(maskWrittenFileContents(command)).toMatch(/sudo/);
  });
});
