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
    [
      "Python beside grouped builds, a list of numbers and settings",
      `python3 - <<'EOF'\nedit('vol/main.mm', '// fires after shutdown', 'float dd')\nEOF
(clang++ -O2 vol/main.mm -o vol/vol -framework Metal 2>&1 | grep error) &
(clang++ -O3 a.cpp -o audio/synth && ./audio/synth | tail -2) & wait
F=(100 180 1150)
SUB=2 ./vol/vol out/p2 960 $F 2>&1 | grep -v ^frame; python3 sheet.py out/p2; ls out/p2 | wc -l`,
    ],
    [
      "a Python file that is run beside a program",
      `cp vol/k.metal vol/k_v2.metal\n${write(
        "patch_k.py",
        "s=open('vol/k.metal').read()\ns=s.replace('dd*=1;','dd=mix(dd,1);')",
        "python3 patch_k.py && SUB=3 LOAD=data/snap ./vol/vol out/p6 2560 > log/p6.txt 2>&1; tail -n 5 log/p6.txt",
      )}`,
    ],
    [
      "Python beside a script that was there before",
      "python3 - <<'EOF'\nedit('a.cpp',[\n # at shutdown\n ('a','b')])\nEOF\ncc a.cpp -o sim/run && ./sim/run && ./rebuild.sh | head -1",
    ],
    [
      "Python that calls ffmpeg",
      `./vol/vol out/p7 > log/p7.txt 2>&1
python3 -I - <<'EOF'
import subprocess,numpy as np
r=subprocess.run(['ffmpeg','-i','out/p7.mp4','-'],capture_output=True).stdout
dd=np.abs(r)
EOF`,
    ],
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
    [
      "a written Python file that starts a program",
      write("a.py", 'import os\nos.system("sudo reboot")', "python3 a.py; ./x"),
    ],
    [
      "a written Python file that writes a program",
      write("a.py", 'open("run","w").write("sudo reboot")', "python3 a.py; X=1 ./run"),
    ],
    ["a written Python file given to a program", write("a.py", 'print("sudo reboot")', "./x a.py")],
    ...[
      'subprocess.run(["ffmpeg"])\nsubprocess.run(["sudo", "reboot"])',
      'subprocess.run(["ffmpeg", "sudo reboot"], executable="/bin/sh")',
      'subprocess.run(["ffmpeg", "sudo reboot"], shell=True)',
      'subprocess.run(["ffmpeg", "sudo reboot"], env={"PATH": "."})',
      'subprocess.run(["ffmpeg", "sudo reboot"], **more)',
      'os.environ["PATH"]="."\nsubprocess.run(["ffmpeg", "sudo reboot"])',
      'subprocess.run("ffmpeg; sudo reboot")',
      'run=subprocess.run\nrun(["sudo", "reboot"])',
      'import subprocess as s\ns.run(["sudo", "reboot"])',
    ].map((body) => [`Python: ${body.split("\n").at(-1)}`, `python3 - <<'EOF'\n${body}\nEOF`]),
    ["source beside any script", write("a.c", "sudo reboot", "cc x.c; ./build.sh")],
    ["a script beside a Python file", write("a.py", "'sudo reboot'", "python3 a.py; ./build.sh")],
    [
      "Python that writes a script",
      `python3 - <<'EOF'\nopen("b.sh","w").write("sudo reboot")\nEOF\n./b.sh`,
    ],
    ["Python that turns it off itself", `python3 - <<'EOF'\n# sudo\nlib.reboot (0)\nEOF`],
    ["a copy given to a program", write("a.c", "sudo reboot", "cp a.c b.c; ./x b.c")],
    ["source named in a setting", write("a.c", "sudo reboot", "F=a.c ./x")],
    ["source named in a value", write("a.c", "sudo reboot", 'F="a.c"; ./x $F')],
    ["a new meaning for a name", write("a.txt", "sudo reboot", "grep () (ksh93 a.txt)\ngrep")],
    ...["./b.sh run.txt", "F=run.txt ./b.sh", "cat run.txt | ./b.sh", "./x run.txt"].map((next) => [
      `Python that writes a list for: ${next}`,
      `python3 - <<'EOF'\nopen("run.txt","w").write("sudo reboot")\nEOF\n${next}`,
    ]),
    ["a command in brackets", write("a.c", "sudo reboot", "(cc x.c && ksh93 a.c) & wait")],
    ["a changed path for a program", write("a.c", "sudo reboot", "PATH=. ./x")],
    ["a library put into a program", write("a.c", "sudo reboot", "DYLD_X=a ./x")],
    ["settings for a shell", write("a.c", "sudo reboot", "X=1 ksh93 a.c")],
    ["a copy to a program", write("a.c", "sudo reboot", "cp a.c run; ./run")],
    ["a function in brackets", write("a.c", "sudo reboot", "ls() (ksh93 a.c)\nls")],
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
