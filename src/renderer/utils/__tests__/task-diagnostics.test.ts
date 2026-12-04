import { describe, expect, it } from "vitest";
import type { Task, TaskEvent } from "../../../shared/types";
import {
  ISSUE_TRACKER_NEW_ISSUE_URL,
  buildIssueReportUrl,
  buildTaskDiagnostics,
  hasTaskDiagnostics,
  redactDiagnosticsText,
} from "../task-diagnostics";

const task = (overrides: Partial<Task> = {}): Task =>
  ({
    id: "task-1",
    title: "Secret project title",
    prompt: "Summarize my private notes",
    status: "failed",
    workspaceId: "ws",
    createdAt: Date.UTC(2026, 10, 28, 9, 0),
    updatedAt: Date.UTC(2026, 10, 28, 9, 5),
    ...overrides,
  }) as Task;

const event = (type: string, payload: Record<string, unknown>, timestamp = 1): TaskEvent =>
  ({
    id: `${type}-${timestamp}`,
    taskId: "task-1",
    type,
    timestamp,
    payload,
  }) as unknown as TaskEvent;

describe("session diagnostics", () => {
  it("masks user folders and anything shaped like a key", () => {
    const text = redactDiagnosticsText(
      "ENOENT /Users/jane/Projects/a.txt and /home/bob/x and C:\\Users\\Ann\\y " +
        "key sk-ant-REDACTED-abc and ghp_abcdefghijklmnopqrstuvwxyz0123 " +
        "Authorization: Bearer abcdefgh12345678 api_key=supersecretvalue",
    );
    expect(text).toContain("/Users/…/Projects/a.txt");
    expect(text).toContain("/home/…/x");
    expect(text).toContain("C:\\Users\\…\\y");
    expect(text).not.toMatch(/jane|bob|Ann|sk-ant|ghp_|abcdefgh12345678|supersecretvalue/);
  });

  it("masks sign-ins in links, emails, more folders, JWTs, query secrets and short keyword values", () => {
    const text = redactDiagnosticsText(
      "postgres://admin:hunter2@db.local/x https://user@host.example/a " +
        "mail jane.doe@example.com /Volumes/ClientDrive/file /private/var/folders/ab/cd/T/x " +
        "C:/Users/Ann/y eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefg " +
        "https://h.example/cb?code=abc123&state=ok&access_token=zz9 token=abc12 password: pw1",
    );
    expect(text).not.toMatch(
      /admin|hunter2|jane|ClientDrive|cd\/T|Ann|eyJhbG|abc123|zz9|abc12|pw1/,
    );
    expect(text).toContain("postgres://[redacted]@db.local/x");
    expect(text).toContain("https://[redacted]@host.example/a");
    expect(text).toContain("[email]");
    expect(text).toContain("state=ok");
  });

  it("redacts the start of a huge error and ignores everything beyond the input limit", () => {
    const noise = "a-".repeat(2_000_000);
    const text = redactDiagnosticsText(`password: pw1 ${noise} too far to include`);
    expect(text).toBe(`password: [redacted] ${noise.slice(0, 10_000 - "password: pw1 ".length)}`);
  });

  it("redacts emails, URL sign-ins and mixed long tokens beside punctuation", () => {
    const token = "a-".repeat(24) + "99";
    expect(
      redactDiagnosticsText(`+person@example.com _prefix-https://name:pw@host --${token}--`),
    ).toBe("+[email] _prefix-https://[redacted]@host --[redacted]--");
    expect(redactDiagnosticsText("one@example.com-two@example.com")).toBe("[email][email]");
  });

  it("names the app, model and failure, never the messages", () => {
    const report = buildTaskDiagnostics(
      task({
        failureClass: "provider_quota" as Task["failureClass"],
        currentAttempt: 2,
        maxAttempts: 3,
        error: "429 rate limited for /Users/jane/app",
        agentConfig: { accessProfileId: "workspace_write" } as Task["agentConfig"],
      }),
      [
        event("user_message", { message: "my private follow-up" }, 1),
        event("llm_usage", { providerType: "anthropic", modelId: "claude-x" }, 2),
        event("error", { error: "Provider returned 429" }, 3),
        event("error", { error: "Provider returned 429" }, 4),
        event("timeline_error", { message: "Step failed: tool timed out" }, 5),
      ],
      { version: "0.5.64", isDev: true, gitCommit: "1234567890abcdef" },
      Date.UTC(2026, 10, 28, 9, 15),
    );
    expect(report).toContain("Version: 0.5.64 (development build) @ 123456789");
    expect(report).toContain("Status: failed");
    expect(report).toContain("Failure class: provider_quota");
    expect(report).toContain("Attempt: 2 of 3");
    expect(report).toContain("Model: anthropic / claude-x");
    expect(report).toContain("Access: workspace_write");
    expect(report).toContain("(10 min ago)");
    expect(report).toContain("429 rate limited for /Users/…/app");
    expect(report).toContain("Step failed: tool timed out");
    // The repeated error is listed once.
    expect(report.match(/Provider returned 429/g)).toHaveLength(1);
    expect(report).not.toMatch(/private|Secret project|Summarize my/);
  });

  it("says when no error was recorded and falls back to the pinned model", () => {
    const report = buildTaskDiagnostics(
      task({
        status: "cancelled",
        agentConfig: { providerType: "openai", modelKey: "gpt-x" } as Task["agentConfig"],
      }),
      [],
      {},
    );
    expect(report).toContain("Version: unknown");
    expect(report).toContain("Model: openai / gpt-x");
    expect(report).toContain("None recorded");
  });

  it("is offered for failed sessions and ones that recorded an error", () => {
    expect(hasTaskDiagnostics(task())).toBe(true);
    expect(hasTaskDiagnostics(task({ status: "completed" }))).toBe(false);
    expect(hasTaskDiagnostics(task({ status: "completed", error: "boom" }))).toBe(true);
    expect(hasTaskDiagnostics(null)).toBe(false);
  });

  it("opens a new issue with an outline, keeping the diagnostics out of the link", () => {
    const url = new URL(buildIssueReportUrl(task({ error: "secret error text" })));
    expect(`${url.origin}${url.pathname}`).toBe(ISSUE_TRACKER_NEW_ISSUE_URL);
    expect(url.searchParams.get("title")).toBe("Session failed: failed");
    expect(url.searchParams.get("body")).toContain("Paste the diagnostics");
    expect(url.toString()).not.toContain("secret");
  });
});
