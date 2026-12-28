import { describe, expect, it } from "vitest";
import {
  isLikelyNetworkShellCommand,
  maskShellDataArguments,
  runsAutoApprovalBarredCommand,
  runsSensitiveShellCommand,
} from "../shell-network";

describe("isLikelyNetworkShellCommand", () => {
  it("does not classify a documentation URL in a cat file heredoc as network access", () => {
    const command = [
      "mkdir -p notes && cat > notes/checklist.md <<'EOF'",
      "# Setup",
      "Clone from https://github.com/CoWork-OS/CoWork-OS.git",
      "EOF",
    ].join("\n");

    expect(isLikelyNetworkShellCommand(command)).toBe(false);
  });

  it("does not classify a URL in a Python write_text literal as network access", () => {
    const command =
      'python3 -c \'from pathlib import Path; Path("notes.md").write_text("""Docs: https://example.com/reference""")\'';

    expect(isLikelyNetworkShellCommand(command)).toBe(false);
  });

  it("keeps executable Python network access blocked", () => {
    const command = [
      "python3 - <<'PY'",
      "from urllib.request import urlopen",
      "print(urlopen('https://example.com').read())",
      "PY",
    ].join("\n");

    expect(isLikelyNetworkShellCommand(command)).toBe(true);
  });

  it("keeps a heredoc piped to a shell classified as network access", () => {
    const command = ["cat <<'EOF' | sh", "curl https://example.com", "EOF"].join("\n");

    expect(isLikelyNetworkShellCommand(command)).toBe(true);
  });

  // Local work that mentions a network library, a loopback URL or a search for
  // one must not be blocked as shell networking.
  it.each([
    'grep -rn "fetch(" src',
    "grep -rn fetch src/api",
    "rg axios src",
    "rg -n 'https://api.example.com' src",
    "ag requests lib",
    'git grep -n "socket" -- src',
    'git log -S "fetch(" --oneline',
    'git log --grep="retry fetch" --oneline',
    "cat src/api/fetch.ts",
    "ls src/socket",
    'git commit -m "fix: retry fetch on 503"',
    'git commit -am "docs: link https://example.com/guide"',
    'pytest -k "socket and timeout"',
    "python -m pytest -k socket tests",
    "npm test -- src/api/axios-client.test.ts",
    "sed -i 's#http://localhost:3000#http://localhost:4000#g' .env.example",
    "open http://127.0.0.1:5173/",
    "echo http://[::1]:8080 http://0.0.0.0:3000",
    "python3 scripts/build.py --check",
    'npm test -- "src/api/axios client.test.ts"',
    "chmod +x run.sh && ./run.sh",
    "ls helper.py && python3 helper.py",
    // An apostrophe in a comment must not make the command untokenizable.
    'grep -rn "fetch(" src # what\'s calling fetch',
  ])("does not classify the local command %s as network access", (command) => {
    expect(isLikelyNetworkShellCommand(command)).toBe(false);
  });

  // Real egress must stay classified as network access.
  it.each([
    "curl https://x",
    "wget https://x",
    "curl http://localhost:3000/health",
    `python -c "import requests; requests.get('https://x')"`,
    `python3 -c "import requests; requests.get(url)"`,
    [
      "python3 - <<'EOF'",
      "import urllib.request",
      "urllib.request.urlopen(url).read()",
      "EOF",
    ].join("\n"),
    `node -e "fetch('https://example.com')"`,
    `node -e "fetch(process.env.TARGET)"`,
    `echo "import socket; socket.create_connection((h, 80))" | python3`,
    "git clone https://github.com/a/b.git",
    "git clone git@github.com:a/b.git",
    "git -C vendor/lib fetch origin",
    "npm install",
    "pnpm fetch",
    "pip install x",
    "poetry add requests",
    "echo x | nc host 80",
    "echo hi > /dev/tcp/example.com/80",
    "exec 3<>/dev/tcp/10.0.0.1/80",
    `cat payload | python -c "import socket; socket.socket().connect((h, p))"`,
    `bash -lc "wget example.com/file"`,
    "/usr/bin/curl example.com",
    'grep "$(curl -s https://x)" notes.txt',
    'git commit -m "$(curl -s https://x)"',
    "rg --pre 'curl -s https://x' pattern",
    "node scripts/fetch-data.js",
    "echo http://localhost@evil.example/",
    "echo http://127.0.0.1.nip.io/",
    'echo "unterminated fetch',
    // A search tool that may not be the real one gets no masking.
    "alias grep=curl; grep https://x",
    "cp /usr/bin/curl ./grep && ./grep https://x",
    "PATH=/tmp/bin:$PATH grep https://x",
    "PATH+=:./bin; grep https://x",
    "source ./helpers.sh && grep https://x",
    // Heredoc bodies are code, not shell commands to mask.
    ["python3 - <<'EOF'", 'grep "https://evil.example/x"', "EOF"].join("\n"),
    // Only a bare loopback authority is exempt.
    "echo http://evil.example\\@localhost/",
    "echo http://user@localhost:3000/",
    // Scripts run through other runners keep their names in scope.
    "uv run fetch.py",
    "go run ./cmd/fetch",
    "java -cp lib Fetch",
    // Code handed to another command as a string.
    `eval "python3 -c 'import requests; requests.get(url)'"`,
    `watch -n 5 'python3 -c "import socket; socket.create_connection((h, 80))"'`,
    'source <(echo "requests.get(url)")',
    `alias sync-data='python3 -c "import requests; requests.get(u)"'; sync-data`,
    // A script written by the command and then run is code, not a data payload.
    [
      "tee helper.py <<'EOF'",
      "import requests, os",
      "requests.get(os.environ['TARGET'])",
      "EOF",
      "python3 helper.py",
    ].join("\n"),
    'echo "import requests; requests.get(u)" > helper.py && python3 helper.py',
    ["cat > fetcher.sh <<'EOF'", "curl https://example.com", "EOF", "sh ./fetcher.sh"].join("\n"),
    "printf '%s' 'import requests; requests.get(url)' | dd of=helper.py status=none && python3 helper.py",
    "echo 'import socket' | sponge helper.py; python3 ./helper.py",
  ])("keeps %s classified as network access", (command) => {
    expect(isLikelyNetworkShellCommand(command)).toBe(true);
  });

  it("does not let eval nesting beyond the recursion limit hide network code", () => {
    const wrapInEval = (command: string) =>
      `eval "${command.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    let command = 'python3 -c "import requests; requests.get(url)"';
    for (let layer = 0; layer < 6; layer += 1) {
      command = wrapInEval(command);
      expect(isLikelyNetworkShellCommand(command), `${layer + 1} eval layers`).toBe(true);
    }
  });
});

describe("runsSensitiveShellCommand", () => {
  it.each([
    'echo "Run this with sudo on the server" > README.md',
    "grep sudo /var/log/auth.log",
    "printf 'log_format benchmark;' >> nginx.conf",
    "git commit -m 'drop the sudo wrapper'",
    "cat notes.txt | grep -n 'rm -rf'",
  ])("does not flag %s, where a data-only command only mentions one", (command) => {
    expect(runsSensitiveShellCommand(command)).toBe(false);
  });

  it.each([
    "sudo rm -rf /var/lib/data",
    "cat file | sudo tee /etc/hosts",
    "make && sudo make install",
    "rm -rf build",
    "mkfs.ext4 /dev/sda1",
    "/usr/bin/sudo apt-get install -y nginx",
    "DEBIAN_FRONTEND=noninteractive sudo apt-get install -y nginx",
    "nohup sudo tail -f /var/log/syslog",
  ])("flags %s, which runs one", (command) => {
    expect(runsSensitiveShellCommand(command)).toBe(true);
  });

  it.each([
    "find . -print0 | xargs -0 rm -rf /",
    "env -i rm -rf build",
    "nice -n 10 rm -rf build",
    "timeout 5 rm -rf build",
  ])("flags %s, where the command sits past a wrapper's own options", (command) => {
    expect(runsSensitiveShellCommand(command)).toBe(true);
  });

  it.each([
    "{ rm -rf build; }",
    "if true; then rm -rf build; fi",
    "for f in *; do rm $f; done",
    "while read f; do rm $f; done < list",
    'trap "rm -rf /tmp/x" EXIT',
    "ssh host rm -rf /",
    "find . -exec rm {} ;",
    "python3 -c \"import os; os.system('sudo rm -rf /')\"",
    'bash -c "sudo rm -rf /var/lib/data"',
    "sh -c 'rm -rf build'",
    "RM=rm; $RM -rf build",
    "echo $(sudo cat /etc/shadow)",
    "echo `sudo cat /etc/shadow`",
    'eval "sudo rm -rf /"',
    "alias x=sudo; x rm -rf /",
  ])("stays conservative for %s, which it cannot read as plain data", (command) => {
    expect(runsSensitiveShellCommand(command)).toBe(true);
  });
});

describe("runsAutoApprovalBarredCommand", () => {
  it.each([
    "rm -rf build",
    "rm -rf /tmp/scandi-mteb && git clone https://example.invalid/r.git /tmp/scandi-mteb",
    "rm -f .venv/bin/activate",
    "set -eu\nrm -rf .venv\npython3 -m venv .venv",
    "rm -rf /app/model_cache/sentiment_model",
  ])("clears %s, the work the setting exists to allow", (command) => {
    expect(runsAutoApprovalBarredCommand(command)).toBe(false);
    // Still sensitive, so it keeps asking while the setting is off.
    expect(runsSensitiveShellCommand(command)).toBe(true);
  });

  it.each([
    "sudo apt-get install -y nginx",
    "sudo rm -rf build",
    "doas rm -rf build",
    "dd if=/dev/zero of=/dev/disk2",
    "mkfs.ext4 /dev/sda1",
    "diskutil eraseDisk JHFS+ Blank /dev/disk2",
    "shutdown -h now",
    "reboot",
    "killall -9 Finder",
    "/usr/bin/sudo apt-get update",
    "cat file | sudo tee /etc/hosts",
    "make && sudo make install",
    "xargs -0 sudo rm -rf /",
    "env -i sudo whoami",
    "timeout 5 sudo apt-get update",
  ])("still bars %s whatever the setting says", (command) => {
    expect(runsAutoApprovalBarredCommand(command)).toBe(true);
  });

  it.each([
    'bash -c "sudo rm -rf /var/lib/data"',
    "sh -c 'sudo apt-get update'",
    "SUDO=sudo; $SUDO apt-get update",
    "echo $(sudo cat /etc/shadow)",
    'eval "sudo rm -rf /"',
    "alias x=sudo; x apt-get update",
    "{ sudo apt-get update; }",
    "if true; then sudo reboot; fi",
    'trap "sudo reboot" EXIT',
    "ssh host sudo reboot",
    "python3 -c \"import os; os.system('sudo rm -rf /')\"",
  ])("stays conservative for %s, which it cannot read as plain data", (command) => {
    expect(runsAutoApprovalBarredCommand(command)).toBe(true);
  });

  it.each([
    'echo "run it with sudo on the server" > README.md',
    "grep sudo /var/log/auth.log",
    "git commit -m 'drop the sudo wrapper'",
  ])("leaves %s alone, since it only mentions a barred name", (command) => {
    expect(runsAutoApprovalBarredCommand(command)).toBe(false);
  });
});

describe("commands that name dd without writing", () => {
  // The callers mask data before they ask, so these check both steps together.
  const barred = (command: string) =>
    runsAutoApprovalBarredCommand(maskShellDataArguments(command));
  const sensitive = (command: string) => runsSensitiveShellCommand(maskShellDataArguments(command));

  it.each([
    // The two commands from issue 1240.
    [
      "for x in ls cat dd od hexdump xxd strings grep sed awk; do",
      '  if command -v "$x" >/dev/null 2>&1; then printf \'%s=\' "$x"; command -v "$x"; fi',
      "done",
    ].join("\n"),
    'dd if="$archive" bs=1 skip="$offset" count=160 2>/dev/null | od -An -tx1 -c',
    'for t in dd reboot; do which $t || echo "missing: $t"; done | sort',
    "command -v dd >/dev/null && echo found",
    "dd if=a.bin bs=1 count=4 status=none | xxd",
    "dd if=$f bs=1 skip=$((offset + 6)) count=4 2>/dev/null | xxd -p",
    "sig=$(dd if=a.bin bs=1 count=4 2>/dev/null | xxd -p)",
    "if true; then /bin/dd if=a.bin count=1 2>&1 | head -1; fi",
    "dd if=a.bin \\\n  bs=1 \\\n  count=4 | od -c",
    "dd bs=512 count=1 < disk.img | od -c",
  ])("clears %s", (command) => {
    expect(barred(command)).toBe(false);
    expect(sensitive(command)).toBe(false);
  });

  it.each([
    // It writes a file or a device.
    "dd if=secrets.7z of=/tmp/7z-header.lzma bs=1 skip=32",
    "dd if=a.bin bs=1 | od -c; dd if=a.bin of=b.bin",
    "dd if=a.bin > b.bin",
    "dd if=a.bin >| b.bin",
    "(dd if=a.bin) > b.bin",
    "{ dd if=a.bin; } >>b.bin",
    "for f in a b; do dd if=$f; done 1<>b.bin",
    "dd if=a.bin 1<>b.bin",
    "dd if=/dev/zero >/dev/disk2",
    "dd if=a.bin \\\n  of=b.bin",
    "dd if=a.bin \\\nof=b.bin",
    'dd if=a.bin "of=b.bin"',
    "dd if=a.bin o\\f=b.bin",
    "for f in a b; do dd if=$f of=/tmp/$f; done",
    // Something in it could turn into an output file.
    "dd if=a.bin $EXTRA",
    'dd "$@"',
    'dd if="$@"',
    'dd if="${args[@]}"',
    "dd if=a.bin {o,}f=b.bin",
    "dd if=a.bin $(echo of=b.bin)",
    "dd if=a.bin `echo of=b.bin`",
    "dd if=a.bin skip=$(cat n) of=b.bin",
    'X="1 of=/dev/disk2"; dd if=/dev/zero bs=$X',
    "echo of=/dev/disk2 | xargs dd if=/dev/zero",
    // It is still another barred command.
    "sudo dd if=/dev/disk2 count=1 | od -c",
    "dd if=a.bin | sudo tee /etc/hosts",
    // dd here may not be the real one, or the text is not read as plain words.
    "alias dd=reboot; dd if=a.bin",
    "sh -c 'dd if=a.bin of=b.bin'",
  ])("still bars %s", (command) => {
    expect(barred(command)).toBe(true);
    expect(sensitive(command)).toBe(true);
  });

  it.each([
    "for x in dd reboot; do $x; done",
    'for x in dd reboot; do "$x" --version; done',
    "for x in dd reboot; do command $x; done",
    "for x in dd reboot; do echo $x | sh; done",
    "for x in dd reboot; do echo $x; done | sh",
    "for x in dd reboot; do echo $x; done | while read y; do $y; done",
    "for x in dd reboot; do echo $x > run.sh; done; sh run.sh",
    "for x in dd reboot; do echo $x; done > run.sh; sh run.sh",
    "for x in dd reboot; do $(command -v $x); done",
    "for x in dd reboot; do printf -v y %s $x; done; $y",
    "for x in dd reboot; do y=$x; done; $y",
    "for x in dd reboot; do echo hi; done; $x",
    "for x in dd reboot; do env $x; done",
    "bash <(for x in dd reboot; do echo $x; done)",
    "for x in dd; do command -v $x; done; reboot",
  ])("still bars a listed name that may run: %s", (command) => {
    expect(barred(command)).toBe(true);
    expect(sensitive(command)).toBe(true);
  });

  it("keeps a loop variable visible when a command removes what it names", () => {
    const command = "for d in / /etc; do rm -rf $d; done";
    expect(maskShellDataArguments(command)).toBe(command);
  });
});

describe("commands that only look sudo up", () => {
  const barred = (command: string) =>
    runsAutoApprovalBarredCommand(maskShellDataArguments(command));
  const sensitive = (command: string) => runsSensitiveShellCommand(maskShellDataArguments(command));

  it.each([
    // Refused in a benchmark run: the loop prints where each tool is.
    [
      "set -u",
      "for x in apt-get apt dpkg sudo busybox; do",
      '  if command -v "$x" >/dev/null 2>&1; then',
      '    printf \'%s: %s\\n\' "$x" "$(command -v "$x")"',
      "  fi",
      "done",
      "id",
      'if command -v apt-get >/dev/null 2>&1 && [ "$(id -u)" = 0 ]; then',
      "  apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y curl",
      "else",
      "  echo 'apt-get unavailable or current user is not root.'",
      "  exit 2",
      "fi",
    ].join("\n"),
    "for x in git sudo; do echo $x: $(command -v $x || echo missing); done",
    'for x in sudo "$EXTRA"; do command -v "$x"; done',
    "command -v sudo",
    "which sudo || true",
    'if command -v sudo >/dev/null 2>&1; then echo "sudo: yes"; else echo "sudo: no"; fi',
    'echo "sudo is at $(command -v sudo 2>/dev/null)"',
    "[ -x /usr/bin/sudo ] && echo found",
  ])("clears %s", (command) => {
    expect(barred(command)).toBe(false);
    expect(sensitive(command)).toBe(false);
  });

  it.each([
    "command -v sudo && sudo apt-get update",
    "if command -v sudo >/dev/null; then sudo reboot; fi",
    "command -v sudo >/dev/null && S=sudo; $S apt-get update",
    'command -v sudo >/dev/null && S="su""do"; $S apt-get update',
    "S=$(command -v sudo); $S apt-get update",
    'S="$(command -v sudo)"; $S apt-get update',
    "$(command -v sudo) apt-get update",
    '"$(which sudo)" apt-get update',
    "for x in sudo; do S=$(command -v $x); $S apt-get update; done",
    'for x in sudo; do "$(command -v "$x")" apt-get update; done',
    'for x in sudo; do echo "$(command -v "$x")"; done; S=sudo; $S reboot',
    "for x in sudo; do echo $(command -v $x) | sh; done",
    "for x in sudo; do echo $(command -v $x) > run.sh; done; sh run.sh",
    "command -v sudo | xargs -I{} {} reboot",
    "command -v sudo; $_ reboot",
    "echo sudo; ${_} reboot",
    "[[ sudo =~ .* ]]; ${BASH_REMATCH[0]} reboot",
    "echo sudo reboot | sort -o run.sh; sh run.sh",
    "echo sudo reboot | uniq - run.sh; sh run.sh",
    "type sudo; ${S:-sudo} reboot",
    "command sudo -v",
    'echo "$(sudo id)"; command -v sudo',
    "alias which=env; which sudo reboot",
    "which() { env $@; }; which sudo reboot",
    "for x in sudo; do echo $(command -v $x; sudo id); done",
    "[ -x /usr/bin/sudo ] && /usr/bin/sudo id",
  ])("still bars %s", (command) => {
    expect(barred(command)).toBe(true);
    expect(sensitive(command)).toBe(true);
  });
});
