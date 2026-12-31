import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openClaudeChats } from "../open-claude-chats";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "open-chats-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it("finds the chats of the programs that still run", async () => {
  await expect(openClaudeChats(dir)).resolves.toEqual(new Set());
  const note = (name: string, content: string) =>
    fs.writeFileSync(path.join(dir, "sessions", name), content);
  fs.mkdirSync(path.join(dir, "sessions"));
  note(`${process.pid}.json`, JSON.stringify({ sessionId: "open" }));
  note("2147483646.json", JSON.stringify({ sessionId: "ended" }));
  note("1.json", "half of a no");
  note("notes.json", JSON.stringify({ sessionId: "other" }));
  await expect(openClaudeChats(dir)).resolves.toEqual(new Set(["open"]));
});
