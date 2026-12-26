import { describe, expect, it } from "vitest";
import {
  maskShellDataArguments,
  runsAutoApprovalBarredCommand,
  runsSensitiveShellCommand,
} from "../shell-network";
import { maskWrittenFileContents } from "../written-file-heredocs";

const write = (file: string, body: string, rest = "", delimiter = "'EOF'") =>
  `cat > ${file} <<${delimiter}\n${body}\nEOF${rest ? `\n${rest}` : ""}`;
const SHADER = "float dd = dot(ro, rd);\nreturn dd * dd;";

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
