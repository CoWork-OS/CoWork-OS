import { describe, expect, it } from "vitest";

import {
  failedToolLabel,
  friendlyToolCallTitle,
  friendlyToolLaneCompletedLabel,
  friendlyToolResultTitle,
  friendlyToolRunningLabel,
} from "../timeline-tool-labels";

describe("timeline-tool-labels", () => {
  it("uses plain-language running labels", () => {
    expect(friendlyToolRunningLabel("web_fetch")).toBe("Fetching a web page");
    expect(friendlyToolRunningLabel("http_request")).toBe("Fetching a web page");
    expect(friendlyToolRunningLabel("grep")).toBe("Searching in files");
    expect(friendlyToolRunningLabel("browser_screenshot")).toBe("Browser take screenshot");
    expect(friendlyToolRunningLabel("browser_snapshot")).toBe("Browser snapshot");
    expect(friendlyToolRunningLabel("skill")).toBe("Reading a skill");
    expect(friendlyToolRunningLabel("gmail_send_email")).toBe("Sending an email");
    expect(friendlyToolRunningLabel("google_calendar_create_event")).toBe(
      "Creating a calendar event",
    );
  });

  it("names the file a step works on, and only its name", () => {
    expect(friendlyToolRunningLabel("read_file", { path: "/w/src/total.js" })).toBe(
      "Reading total.js",
    );
    expect(friendlyToolRunningLabel("edit_file", { file_path: "C:\\w\\a.ts" })).toBe(
      "Editing a.ts",
    );
    expect(friendlyToolRunningLabel("write_file", {})).toBe("Writing a file");
    expect(friendlyToolRunningLabel("run_command", { path: "/w/a.ts" })).toBe("Running a command");
  });

  it("says what a failed step was for", () => {
    expect(failedToolLabel("read_file", { path: "/w/src/total.js" })).toBe(
      "Couldn't read total.js",
    );
    expect(failedToolLabel("edit_file")).toBe("Couldn't change a file");
    expect(failedToolLabel("web_fetch", { url: "https://example.org" })).toBe(
      "Couldn't open a web page",
    );
    expect(failedToolLabel("gmail_send_email")).toBe("Sending an email failed");
  });

  it("formats common connector outcomes without exposing arguments", () => {
    expect(friendlyToolLaneCompletedLabel("gmail_send_email", false)).toBe("Sent email");
    expect(friendlyToolLaneCompletedLabel("slack_send_message", false)).toBe("Sent message");
    expect(friendlyToolLaneCompletedLabel("hubspot_update_record", false)).toBe("Updated record");
  });

  it("formats tool_call titles with context", () => {
    expect(
      friendlyToolCallTitle("web_search", {
        query: "premium athletic apparel trends",
      }),
    ).toContain("Web search:");
    expect(
      friendlyToolCallTitle("web_search", {
        query: "latest news",
        provider: "brave",
      }),
    ).toContain("via Brave");
    expect(friendlyToolCallTitle("read_file", { path: "src/a.md" })).toBe("Read a.md");
    expect(
      friendlyToolCallTitle("http_request", {
        url: "https://api.github.com/repos/foo/bar/releases",
      }),
    ).toContain("api.github.com/repos/foo/bar/releases");
    expect(
      friendlyToolCallTitle("web_fetch", {
        url: "https://github.com/openclaw/openclaw/releases",
      }),
    ).toBe("Fetching github.com/openclaw/openclaw/releases");
    expect(
      friendlyToolCallTitle("search_files", {
        query: "SessionRuntime",
      }),
    ).toBe("Search files: SessionRuntime");
    expect(
      friendlyToolCallTitle("read_files", {
        patterns: ["src/renderer/**/*.tsx", "!src/**/*.test.ts"],
      }),
    ).toBe("Read files: src/renderer/**/*.tsx, !src/**/*.test.ts");
    expect(
      friendlyToolCallTitle("browser_navigate", {
        url: "http://localhost:5173/dashboard",
      }),
    ).toBe("Browser navigate: localhost/dashboard");
    expect(friendlyToolCallTitle("browser_screenshot", { full_page: true })).toBe(
      "Browser take screenshot",
    );
    expect(
      friendlyToolCallTitle("read_file", {
        path: "/Users/test/.codex/skills/test/SKILL.md",
      }),
    ).toBe("Reading Test skill");
    expect(
      friendlyToolCallTitle("skill", {
        skillName: "Test",
      }),
    ).toBe("Reading Test skill");
  });

  it("formats tool_result titles with detail", () => {
    expect(
      friendlyToolResultTitle(
        "http_request",
        { success: true, url: "https://example.com", title: "Example" },
        true,
      ),
    ).toBe("Fetched Example");
    expect(
      friendlyToolResultTitle(
        "web_fetch",
        { url: "https://github.com/foo/bar", title: "Releases · foo/bar · GitHub" },
        true,
      ),
    ).toBe("Fetched Releases · foo/bar · GitHub");
    expect(
      friendlyToolResultTitle("web_search", { query: "trending news", provider: "brave" }, true),
    ).toBe("Searched via Brave: trending news");
    expect(
      friendlyToolResultTitle(
        "read_files",
        {
          files: [{ path: "src/a.ts" }, { path: "src/b.ts" }],
        },
        true,
      ),
    ).toBe("Read files: a.ts, b.ts");
    expect(
      friendlyToolResultTitle("grep", { pattern: "SessionRuntime", totalMatches: 2 }, true),
    ).toBe("Searched in files: SessionRuntime");
    expect(friendlyToolResultTitle("grep", { success: true, matches: [{}, {}] }, true)).toContain(
      "match",
    );
    expect(
      friendlyToolResultTitle(
        "browser_navigate",
        { url: "http://localhost:5173/dashboard", title: "Dashboard" },
        true,
      ),
    ).toBe("Browser navigate: Dashboard");
    expect(
      friendlyToolResultTitle(
        "browser_snapshot",
        { url: "http://localhost:5173/dashboard", title: "Dashboard" },
        true,
      ),
    ).toBe("Browser snapshot — Dashboard");
    expect(
      friendlyToolResultTitle(
        "read_file",
        { path: "/Users/test/.codex/skills/test/SKILL.md", content: "# Test" },
        true,
      ),
    ).toBe("Read Test skill");
    expect(
      friendlyToolResultTitle(
        "read_files",
        { files: [{ path: "/Users/test/.codex/skills/test/SKILL.md", content: "# Test" }] },
        true,
      ),
    ).toBe("Read Test skill");
    expect(friendlyToolResultTitle("skill", { skill_name: "Test" }, true)).toBe("Read Test skill");
  });

  it("puts tools with internal names in plain words", () => {
    expect(friendlyToolRunningLabel("context_recall")).toBe("Searching memory");
    expect(friendlyToolLaneCompletedLabel("context_recall", false)).toBe("Searched memory");
    expect(friendlyToolLaneCompletedLabel("list_directory", false)).toBe("Listed a folder");
    expect(friendlyToolLaneCompletedLabel("task_list_update", false)).toBe("Updated the checklist");
    expect(friendlyToolLaneCompletedLabel("acme-lookup_item", false)).toBe("Used acme lookup item");
    expect(friendlyToolLaneCompletedLabel("acme-lookup_item", true)).toBe(
      "Acme lookup item failed",
    );
    expect(friendlyToolRunningLabel("constructor")).toBe("Using constructor");
  });

  it("uses short lane completion labels", () => {
    expect(friendlyToolLaneCompletedLabel("web_fetch", false)).toBe("Fetched page");
    expect(friendlyToolLaneCompletedLabel("web_search", true)).toBe("Search failed");
    expect(friendlyToolLaneCompletedLabel("browser_snapshot", false)).toBe("Browser snapshot");
    expect(friendlyToolLaneCompletedLabel("browser_click", true)).toBe("Browser action failed");
    expect(friendlyToolLaneCompletedLabel("browser_network", false)).toBe("Browser network");
    expect(friendlyToolLaneCompletedLabel("skill", false)).toBe("Read skill");
  });

  it("does not call a wait for a running sub-agent done or failed", () => {
    const running = { success: false, status: "running", pending: true, task_id: "child-1" };
    expect(friendlyToolResultTitle("wait_for_agent", running, false)).toBe(
      "Sub-agent still running",
    );
    expect(friendlyToolResultTitle("mcp_crew_wait_for_agent", running, false)).not.toBe(
      "Sub-agent still running",
    );
    expect(
      friendlyToolResultTitle("wait_for_agent", { ...running, error: "It crashed" }, false),
    ).toContain("It crashed");
  });

  it("says what happens on a GPU machine in plain words", () => {
    expect(friendlyToolLaneCompletedLabel("gpu_job_start", false)).toBe("Started a GPU job");
    expect(friendlyToolLaneCompletedLabel("gpu_download", false)).toBe(
      "Copied files from a GPU machine",
    );
  });
});
