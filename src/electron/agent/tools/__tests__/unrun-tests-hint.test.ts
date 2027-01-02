import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { definesTestsButRunsNone, unrunTestsHint } from "../unrun-tests-hint";

const TESTS = "import app\n\ndef test_app():\n    assert app.run() == 1\n";

describe("definesTestsButRunsNone", () => {
  it.each([
    ["plain test functions", TESTS, true],
    ["methods in a test class", "class TestApp:\n    def test_app(self):\n        pass\n", true],
    ["a main block", `${TESTS}\nif __name__ == "__main__":\n    test_app()\n`, false],
    ["a direct call", `${TESTS}\ntest_app()\n`, false],
    ["pytest.main", `${TESTS}\npytest.main([__file__])\n`, false],
    ["no tests", "print('hello')\n", false],
  ])("%s", (_name, source, expected) => {
    expect(definesTestsButRunsNone(source)).toBe(expected);
  });
});

describe("unrunTestsHint", () => {
  let root: string;
  let workspace: Workspace;
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-unrun-")));
    fs.mkdirSync(path.join(root, "tests"));
    fs.writeFileSync(path.join(root, "tests", "test_app.py"), TESTS);
    workspace = {
      id: "w",
      name: "w",
      path: root,
      createdAt: 0,
      permissions: { read: true, write: true, delete: true, network: true, shell: true },
    } as Workspace;
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it.each([
    "python3 tests/test_app.py",
    "py tests/test_app.py",
    "py -3 tests/test_app.py",
    "test -f app.py; python3 -u tests/test_app.py && echo OK",
    "cd tests && python3 test_app.py",
  ])("speaks up for: %s", async (command) => {
    expect(await unrunTestsHint(command, root, workspace)).toContain("No test ran");
  });

  it.each([
    "python3 -m pytest tests/test_app.py",
    "pytest tests/test_app.py",
    "python3 missing.py",
    "python3 $FILE.py",
    "cd a && cd b && python3 test_app.py",
    "cat tests/test_app.py",
  ])("stays quiet for: %s", async (command) => {
    expect(await unrunTestsHint(command, root, workspace)).toBeUndefined();
  });

  it("suggests the Python command that was used", async () => {
    expect(await unrunTestsHint("py -3 tests/test_app.py", root, workspace)).toContain(
      '"py -3 -m pytest tests/test_app.py"',
    );
    expect(await unrunTestsHint("python tests/test_app.py", root, workspace)).toContain(
      '"python3 -m pytest tests/test_app.py"',
    );
  });

  it("does not read a file the profile keeps from the agent", async () => {
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-unrun-out-")));
    try {
      const file = path.join(outside, "test_app.py");
      fs.writeFileSync(file, TESTS);
      expect(await unrunTestsHint(`python3 ${file}`, root, workspace)).toBeUndefined();
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
