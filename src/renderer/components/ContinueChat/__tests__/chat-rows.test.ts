import { describe, expect, it } from "vitest";
import type { OutsideChat } from "../../../../shared/outside-chats";
import { chatAge, filterChats, shortFolder } from "../chat-rows";

const chat = (id: string, title: string, folder: string): OutsideChat => ({
  source: "claude",
  id,
  title,
  folder,
  projectId: folder.endsWith("blog") ? "w-blog" : "w-shop",
  updatedAt: 1,
});
const chats = [
  chat("1", "Fix the login page", "/Users/sam/work/shop"),
  chat("2", "Write release notes", "/Users/sam/work/shop"),
  chat("3", "Fix the build", "/Users/sam/work/blog"),
];
const ids = (query: string, project?: string) =>
  filterChats(chats, query, project).map((c) => c.id);

describe("the rows of Continue a chat", () => {
  it("finds words of the title and the folder in any order, in one project or in all", () => {
    expect(ids("")).toEqual(["1", "2", "3"]);
    expect(ids("  shop FIX ")).toEqual(["1"]);
    expect(ids("fix")).toEqual(["1", "3"]);
    expect(ids("fix", "w-blog")).toEqual(["3"]);
    expect(ids("nothing")).toEqual([]);
  });

  it("shows the end of a folder on every system", () => {
    expect(shortFolder("/Users/sam/work/shop")).toBe("work/shop");
    expect(shortFolder("C:\\work\\shop")).toBe("work/shop");
    expect(shortFolder("/")).toBe("/");
  });

  it("says how long ago a chat went on", () => {
    const now = new Date(2026, 5, 15, 12).getTime();
    const ago = (minutes: number) => chatAge(now - minutes * 60_000, now);
    expect([ago(-5), ago(5), ago(125)]).toEqual(["now", "5 min", "2 h"]);
    expect(ago(3 * 24 * 60)).toContain("12");
    expect(ago(3 * 24 * 60)).not.toContain("2026");
    expect(chatAge(new Date(2025, 0, 2).getTime(), now)).toContain("2025");
    expect(chatAge(0, now)).toBe("");
  });
});
