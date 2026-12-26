import { describe, expect, it } from "vitest";
import { describeCommandRisks, isDiskFormatCommand } from "../command-risks";

const texts = (command: string) => describeCommandRisks(command).risks.map(({ text }) => text);

describe("isDiskFormatCommand", () => {
  it.each([
    "tool -p /usage --output-format json",
    "npx prettier --format compact src",
    "docker ps --format json",
    "npm run format",
    "pnpm format && pnpm test",
  ])("does not take the word for the disk program: %s", (command) => {
    expect(isDiskFormatCommand(command)).toBe(false);
    expect(describeCommandRisks(command).risks).toEqual([]);
  });

  it.each([
    "format E:",
    "format.com E:",
    "FORMAT.EXE E: /Q",
    'cmd /c "format E: /Q"',
    "echo $(format E:)",
    "npm run build && format E:",
    "tool --format json; format E:",
    "/c/Windows/System32/format E:",
    "yarn\nformat E:",
    "npm run\nformat E:",
  ])("still finds the disk program: %s", (command) => {
    expect(isDiskFormatCommand(command)).toBe(true);
  });
});

describe("describeCommandRisks", () => {
  it("quotes the risky part of a long command, wherever it is", () => {
    const command = [
      "cd /tmp/work && mkdir -p pre",
      ...Array.from({ length: 30 }, (_, index) => `echo step ${index}`),
      "ls pre; time cp -Rc pre/1234 pre/_t && ls -l pre/_t && rm -r pre/_t; cat out.txt 2>/dev/null",
    ].join("\n");
    expect(describeCommandRisks(command)).toEqual({
      asks: true,
      risks: [{ reason: "Deletes files for good", text: "rm -r pre/_t" }],
      more: 0,
    });
  });

  it.each([
    ["sudo grep x /etc/hosts", "sudo grep x /etc/hosts"],
    ['git commit -m "a long message" && sudo git commit -m y', "sudo git commit -m y"],
    ["\\rm -r old", "\\rm -r old"],
    ["ls; /opt/homebrew/bin/rm x", "/opt/homebrew/bin/rm x"],
  ])("quotes the command as it is written: %s", (command, text) => {
    expect(texts(command)).toEqual([text]);
  });

  it("says that a rule applies when it can't point at the part", () => {
    expect(describeCommandRisks(`r"m" -r old`)).toEqual({ asks: true, risks: [], more: 0 });
    expect(describeCommandRisks("ls").asks).toBe(false);
  });

  it("gives each risk its own reason", () => {
    expect(describeCommandRisks("git reset --hard && sudo ls /root 2>&1 | head").risks).toEqual([
      { reason: "Can't be undone", text: "git reset --hard" },
      { reason: "Runs with administrator rights", text: "sudo ls /root 2>&1" },
    ]);
  });

  it("names the ones it does not list", () => {
    const command = Array.from({ length: 6 }, (_, index) => `rm file-${index}`).join("\n");
    const { risks, more } = describeCommandRisks(command);
    expect(risks).toHaveLength(4);
    expect(more).toBe(2);
  });

  it("lists every reason before a second place of the same one", () => {
    const disks = Array.from({ length: 5 }, (_, index) => `dd if=a of=/dev/disk${index}`);
    const { risks, more } = describeCommandRisks([...disks, "sudo ls", "rm -r old"].join("\n"));
    expect(risks.map(({ text }) => text)).toEqual([
      "dd if=a of=/dev/disk0",
      "dd if=a of=/dev/disk1",
      "sudo ls",
      "rm -r old",
    ]);
    expect(more).toBe(3);
  });

  it("keeps the risky word when it has to cut a long line", () => {
    const [text] = texts(`echo ${"a".repeat(400)} | xargs ${"-x ".repeat(80)} rm -rf /data`);
    expect(text).toContain("rm -rf /data");
    expect(text.startsWith("…")).toBe(true);
  });

  it("finds nothing in a plain command, or in words that are only data", () => {
    expect(texts("git status && npm test")).toEqual([]);
    expect(texts("command -v sudo")).toEqual([]);
  });
});
