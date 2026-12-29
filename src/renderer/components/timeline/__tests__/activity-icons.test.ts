import { describe, expect, it } from "vitest";
import { activityIconKindForLabel, activityIconKindForTool } from "../activity-icons";

describe("activity icons", () => {
  it.each([
    ["read_file", "read"],
    ["run_command", "command"],
    ["browser_click", "web"],
    ["use_skill", "read"],
    ["gmail_send_message", "message"],
    ["crm_lookup", "tool"],
    ["constructor", "tool"],
  ])("gives the %s tool the %s icon", (tool, kind) => {
    expect(activityIconKindForTool(tool)).toBe(kind);
  });

  it.each([
    ["Looked at the venue notes", "view"],
    ["Waiting for approval", "wait"],
    ["Ran the tests", "command"],
    ["Stopped npm test", "command"],
    ["Running the tests", "command"],
    ["Ranked the venues", "work"],
    ["Writing the report", "write"],
    ["Address the comments", "work"],
    ["Ready to go", "work"],
    ["Thinking", "work"],
    ["Searching memory", "search"],
    ["Listed a folder", "read"],
    ["Listening to the recording", "work"],
    ["Starting a subagent", "agent"],
  ])("gives a row that says %j the %s icon", (label, kind) => {
    expect(activityIconKindForLabel(label)).toBe(kind);
  });
});
