import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { describeCommandRisks } from "../command-risks";
import { withoutOrdinaryDeletes } from "../ordinary-deletes";
import { PermissionEngine } from "../PermissionEngine";

const home = os.homedir();
const workspace = path.join(home, "Downloads/app/project");

describe.skipIf(process.platform === "win32")("deletes in Full access", () => {
  let temp: string;
  const fill = (command: string) =>
    command.replaceAll("TEMP", temp).replaceAll("WORK", workspace).replaceAll("HOME_DIR", home);
  const asks = (command: string) => {
    const engine = PermissionEngine.explicitConsentKinds({
      workspace: { path: workspace, permissions: {} } as never,
      toolName: "run_command",
      approvalType: "run_command",
      command: fill(command),
      mode: "default",
      rules: [],
      allowOrdinaryDeletes: true,
    }).includes("dangerous_shell");
    // The card must never name a reason the check did not have.
    const card = describeCommandRisks(
      fill(command),
      (text) => withoutOrdinaryDeletes(text, workspace),
      { allowNamedFiles: true },
    );
    expect(card.asks).toBe(engine);
    return engine;
  };

  beforeEach(() => {
    temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ordinary-")));
    fs.mkdirSync(path.join(temp, "repo/.git"), { recursive: true });
    fs.mkdirSync(path.join(temp, "many/repo/.git"), { recursive: true });
    fs.mkdirSync(path.join(temp, "old"));
    fs.utimesSync(path.join(temp, "old"), 1, 1);
    fs.symlinkSync(home, path.join(temp, "home"));
  });
  afterEach(() => fs.rmSync(temp, { recursive: true, force: true }));

  it.each([
    "rm src/a/__tests__/live.tmp.test.ts",
    "rm -rf render/prev out/v2 && make",
    "rm -rf dist node_modules",
    "rm -f diffs/*.diff frames/*partial*",
    "rm -rf render/*",
    "rm -f ../other/scripts/_tmp-drive.mjs",
    "rm -rf WORK/dist",
    "cd WORK && rm -rf dist",
    "cd WORK/build && rm -rf *",
    "rm -rf TEMP/old TEMP/not-there",
    "rm -f /tmp/data/rr-*.json 2>/dev/null",
    "L=/tmp/probe; rm -rf $L; mkdir -p $L",
    'L="/tmp/probe/v"; rm -rf "${L}/x" "$L"',
    "P=WORK; F=$P/frames; rm -f $F/PAUSE",
    "for f in a b; do rm -f work/$f.jpg; done",
    'for f in "$@"; do rm -f work/$f.jpg; done',
    "B=/tmp/bench; for x in pre runs; do rm -rf $B/$x; done",
    "rm /tmp/bench/$1/node_modules",
    "rm -rf {dist,build}/cache",
    "rm -rf $ANY/scripts/__pycache__",
    "rm -f .git/index.lock",
    "rm -rf ~/.cache/tool ~/Library/Caches/tool",
    "rm -rf TEMP/home",
    "ssh host 'cd ~/job && rm -rf ~/job/mini'",
    "cat > run.sh <<'E'\nrm -rf mini\nE",
    "/bin/rm -rf dist; \\rm -f a.txt",
    // Text that no shell reads.
    "python3 - <<'E'\ncommand = 'sudo rm -rf \"my files\"'\nopen('a.ts','w').write(command)\nE",
    "cat > $T/runner.test.ts <<'E'\npermission({ command: \"sudo rm -rf /\" })\nE\nnpx vitest run",
    "cat > a.mjs <<'E'\ntype('sudo rm -rf ~')\nE\nnpx oxfmt a.mjs",
    "python3 - <<'E' 2>&1 | tail -3\nprint('sudo rm -rf ~')\nE",
    "cd WORK; rm -rf dist",
    "cd /tmp/a &&\n  ls && rm -rf *",
    "cd /tmp/a || exit 1\nls; rm -rf *",
    "git checkout origin/main -- src/a.ts src/b.ts",
    "git restore src/a.ts",
  ])("does not ask: %s", (command) => expect(asks(command)).toBe(false));

  it.each([
    "rm -rf /",
    "rm -rf /*",
    "rm -rf ~",
    "rm -rf ~/",
    "rm -rf ~/*",
    "rm -rf $HOME",
    "rm -rf HOME_DIR/Documents",
    "rm -rf ~/Documents/thesis",
    "rm -f ~/Documents/*",
    "rm -rf ~/project",
    "rm -rf Documents",
    "rm -rf *",
    "rm -rf .",
    "rm -rf ./*",
    "rm -rf ..",
    "rm -rf ../project",
    "rm -rf ../*",
    "rm -rf WORK",
    "rm -rf WORK/",
    "rm -rf WORK/*",
    "rm -rf WORK/../project",
    "rm -rf HOME_DIR/Downloads/app",
    "cd WORK && rm -rf *",
    "cd WORK/build; rm -rf *",
    "(cd WORK/build && ls); rm -rf *",
    "cd ~ && rm -rf Projects",
    "rm -rf .git",
    "rm -rf WORK/.git/refs",
    "rm -rf .cowork/uploads",
    "rm ~/.zshrc",
    "rm -rf ~/.ssh",
    "rm ~/.ssh/id_ed25519",
    "rm -rf ~/Library/Mail/V10",
    "rm /etc/hosts",
    "rm -rf /usr/local/bin/tool",
    "rm -rf /Volumes/Disk",
    "rm -rf /tmp",
    "rm -rf /tmp/*",
    "rm -rf /tmp/cowork-os-temp/ui-session-a",
    "rm -rf TEMP/repo",
    "rm -rf TEMP/many",
    "rm -rf TEMP/home/Documents",
    // An empty variable must not turn into the disk or the home folder.
    "rm -rf $DIR",
    "rm -rf $DIR/*",
    "rm -rf $DIR/build",
    "rm -rf ~/$DIR",
    "DIR=$(pick); rm -rf $DIR/*",
    "read DIR; rm -rf $DIR/x",
    "rm -rf $DIR/*; DIR=/tmp/x",
    'D="/tmp/x /etc"; rm -rf $D',
    'rm -rf dist "/etc/a;b"',
    "rm -rf $(pick)",
    "rm -rf `pick`",
    "find . -type d | xargs rm -rf",
    "rm -rf dist /etc",
    "rm -rf dist; rm -rf ~",
    "sudo rm -rf dist",
    "rm -rf --no-preserve-root dist",
    "ssh host 'rm -rf ~'",
    "bash -c 'rm -rf ~/*'",
    "cat > run.sh <<'E'\nrm -rf ~\nE",
    "python3 - <<'E'\nimport subprocess\nsubprocess.run('rm -rf ~', shell=True)\nE",
    "python3 - <<E\n$(rm -rf ~)\nE",
    "cat <<'E' | bash\nrm -rf ~\nE",
    // Text that the same command runs.
    "cat > a.py <<'E'\nimport os\nos.system('rm -rf ~')\nE\npython3 a.py",
    "cat > x.md <<'E'\nsudo rm -rf ~\nE\nbash x.md",
    "cat > x.md <<'E' && bash x.md\nrm -rf ~\nE",
    "cat > x.md <<'E'\nrm -rf ~\nE\nsh < x.md",
    "cat > x.md <<'E'\nrm -rf ~\nE\ncat x.md | sh",
    "cat > x.md <<'E'\nrm -rf ~\nE\nchmod +x x.md; ./x.md",
    "python3 - <<'E' | sh\nprint('rm -rf ~')\nE",
    "python3 - <<'E' > x.sh\nprint('rm -rf ~')\nE\nsh x.sh",
    "python3 - <<'E'\nopen('x.sh', 'w').write('rm -rf ~')\nE\nbash x.sh",
    // Where the shell may be.
    "cd ..; rm -rf project",
    "cd ../..; rm -rf app",
    "cd .. && rm -rf other",
    "pushd ~; rm -rf work",
    "rm -rf .ssh",
    "rm -rf .config",
    "cd /tmp/a && ls; rm -rf *",
    "cd /tmp/a && ls\nrm -rf *",
    "rm -rf [a-z]*",
    "rm -rf [!.]*",
    "git reset --hard",
    "git clean -fd",
    "git checkout -- .",
    "git checkout .",
    "git checkout -f main -- a.ts",
    "git restore .",
    "git restore src/",
    "git restore '*.ts'",
    "git push --force",
    "gh pr merge 1",
    "npm publish",
  ])("still asks: %s", (command) => expect(asks(command)).toBe(true));

  it("asks about a command that is too long to judge, without holding up the app", () => {
    const started = Date.now();
    expect(asks(`${"cd a; ".repeat(3_000)}${"rm -rf b/c; ".repeat(500)}`)).toBe(true);
    expect(asks("rm 'a ".repeat(5_000))).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("asks about every delete elsewhere than in Full access", () => {
    const kinds = PermissionEngine.explicitConsentKinds({
      workspace: { path: workspace, permissions: {} } as never,
      toolName: "run_command",
      approvalType: "run_command",
      command: "rm -rf dist",
      mode: "default",
      rules: [],
    });
    expect(kinds).toContain("dangerous_shell");
  });
});
