import { describe, expect, it } from "vitest";
import { commandChangesFilesDirectly, restOfScriptRunStep } from "../script-run-step";

describe("restOfScriptRunStep", () => {
  it.each([
    "Run check_totals.py on the spreadsheet",
    "Run the check script on vendor-totals.xlsx",
    "Run the check script check_totals.py against `vendor-totals.xlsx`",
    "Run the cleanup script in scripts/cleanup.sh",
    "Run the fix script on data.csv",
    "Run python3 check_totals.py on vendor-totals.xlsx",
    "Run `python3 check_totals.py vendor-totals.xlsx` and report the output",
    "Run `./scripts/build.sh`",
    "Run `npm run build`",
    "Execute scripts/build.sh",
    "Re-run tests/test_totals.py to confirm the fix",
    "Run the tests in tests/test_totals.py. Do not edit any files.",
    "Run check_totals.py on the file created in step 2 and make sure the totals match",
    "Verify the totals with the check script",
    "Validate the workbook using check_totals.py",
    "Use check_totals.py to verify the totals",
  ])("reads a step that only runs a script: %s", (description) => {
    const rest = restOfScriptRunStep(description);
    expect(rest).not.toBeNull();
    expect(rest).not.toMatch(/\.(?:py|sh|xlsx|csv)\b/);
  });

  it.each([
    "Run export.py to create totals.csv",
    "Run export.py and save the output to totals.csv",
    "Run `python3 export.py > totals.csv`",
    "Run `python3 export.py --output totals.csv`",
    "Run check_totals.py and fix any wrong totals",
    "Clean up notes.txt and run check_totals.py",
    "Write check_totals.py and run it",
    "Check the data and create charts using plot.py",
    "Execute implementation of tests in tests/totals.test.ts and update totals.ts",
  ])("leaves a step that also asks for a file alone: %s", (description) => {
    expect(restOfScriptRunStep(description)).toBeNull();
  });

  it.each([
    "Create vendor-totals.xlsx with a total per vendor",
    "Polish the run script run.sh",
    "Run the numbers in data.csv",
    "Explain what check_totals.py covers",
    "",
  ])("ignores a step that runs no script: %s", (description) => {
    expect(restOfScriptRunStep(description)).toBeNull();
  });

  it("keeps a file that may be an output for the caller to check", () => {
    expect(restOfScriptRunStep("Run export.py, with the result in totals.csv")).toContain(
      "totals.csv",
    );
  });

  it("does not take a discarded or numbered stream for an output file", () => {
    expect(restOfScriptRunStep("Run `python3 check.py 2>/dev/null`")).not.toBeNull();
    expect(restOfScriptRunStep("Run `python3 check.py 2>&1`")).not.toBeNull();
  });
});

describe("commandChangesFilesDirectly", () => {
  it.each([
    "sed -i '' 's/a/b/' check.py && python3 check.py",
    "echo ok > check.py",
    'python3 -c \'open("a", "w")\'',
    "python3 - <<EOF",
    "cp a.py check.py",
  ])("is true for %s", (command) => expect(commandChangesFilesDirectly(command)).toBe(true));

  it.each([
    "python3 check.py totals.xlsx",
    "cd scripts && ./build.sh 2>&1",
    "python3 check.py > /dev/null",
    "npm run build",
    "bash scripts/build.sh -v",
  ])("is false for %s", (command) => expect(commandChangesFilesDirectly(command)).toBe(false));
});
