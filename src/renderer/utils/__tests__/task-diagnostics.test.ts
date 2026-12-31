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

  it("opens a new issue with the version, system and status codes filled in", () => {
    const url = new URL(
      buildIssueReportUrl(
        task({
          terminalStatus: "failed",
          failureClass: "provider_quota",
          recoveryClass: "provider_quota",
          failureDomains: ["provider_quota", "dependency_unavailable"],
          stopReasons: ["max_turns", "tool_error"],
        }),
        { version: "0.5.64", isDev: true, gitCommit: "1234567890abcdef" },
      ),
    );
    expect(`${url.origin}${url.pathname}`).toBe(ISSUE_TRACKER_NEW_ISSUE_URL);
    expect(url.searchParams.get("title")).toBe("Session failed: provider_quota");
    const body = url.searchParams.get("body") ?? "";
    expect(body).toContain("- Version: 0.5.64 (development build)\n");
    expect(body).toMatch(/^- System: \S+/m);
    expect(body).toContain("- Status: failed\n");
    expect(body).toContain("- Failure class: provider_quota\n");
    expect(body).toContain("- Recovery class: provider_quota\n");
    expect(body).toContain("- Failure areas: provider_quota, dependency_unavailable\n");
    expect(body).toContain("- Stop reasons: max_turns, tool_error\n");
  });

  it("asks for the paste in visible text, not a hidden comment", () => {
    const body = new URL(buildIssueReportUrl(task())).searchParams.get("body") ?? "";
    expect(body).toContain("what did you ask for, and what went wrong?");
    expect(body).toContain("Paste them here");
    expect(body).toContain("- Version: unknown\n");
    expect(body).not.toContain("<!--");
  });

  it("never titles an issue with a bare status", () => {
    const title = (overrides: Partial<Task>, version?: string) =>
      new URL(buildIssueReportUrl(task(overrides), { version })).searchParams.get("title");
    expect(title({}, "0.5.64")).toBe("Session failed (CoWork OS 0.5.64)");
    expect(title({ terminalStatus: "failed" }, "0.5.64")).toBe("Session failed (CoWork OS 0.5.64)");
    expect(title({ failureClass: "unknown" }, "0.5.64")).toBe("Session failed (CoWork OS 0.5.64)");
    expect(title({ terminalStatus: "failed" })).toBe("Session failed");
  });

  it("keeps error text, the session, the model and free text out of the link", () => {
    const link = decodeURIComponent(
      buildIssueReportUrl(
        task({
          id: "session-4711",
          error: "secret error text",
          failureClass: "Could not open /Users/jane/plan.txt" as Task["failureClass"],
          recoveryClass: "ask jane" as Task["recoveryClass"],
          failureDomains: ["required_contract", "Acme merger notes", "jane@example.com"],
          stopReasons: ["tool_error", "x".repeat(41)] as Task["stopReasons"],
          agentConfig: { providerType: "openai", modelKey: "gpt-x" } as Task["agentConfig"],
        }),
        { version: "0.5.64", gitCommit: "1234567890abcdef" },
      ).replace(/\+/g, " "),
    );
    expect(link).toContain("- Failure areas: required_contract\n");
    expect(link).toContain("- Stop reasons: tool_error\n");
    expect(link).not.toMatch(
      /secret|session-4711|jane|Acme|gpt-x|openai|123456789|xxx|Secret project|Summarize my/,
    );
    expect(link).not.toContain("Failure class:");
    expect(link).not.toContain("Recovery class:");
  });

  describe("what an issue says by itself", () => {
    const body = (...args: Parameters<typeof buildIssueReportUrl>) =>
      new URL(buildIssueReportUrl(...args)).searchParams.get("body") ?? "";
    const events = [
      event("user_message", { message: "my private request" }, 1),
      event("tool_call", { tool: "run_command", input: { command: "private command" } }, 2),
      event("error", { error: "connect ECONNREFUSED for /Users/jane/plan, status 502" }, 3),
    ];

    it("names the agent, how far it came and the error's codes, but not its words", () => {
      const text = body(task({ failureClass: "unknown" }), { version: "0.5.70" }, { events });
      expect(text).toContain("- Agent: CoWork OS\n");
      expect(text).toContain("- Stopped: while a tool ran\n");
      expect(text).toContain("- Error codes: ECONNREFUSED, 502\n");
      expect(text).not.toMatch(/private|jane|connect |run_command/);
    });

    it("never takes a code from someone's own words", () => {
      const own = [event("error", { error: "ERR_ACME_MERGER in EPSILON, 404 pages, EACME" })];
      expect(body(task(), {}, { events: own })).not.toContain("Error codes");
    });

    it("keeps the name of an added agent out", () => {
      const agentConfig = {
        externalRuntime: { kind: "agent", agentId: "a1", name: "Acme bot" },
      } as Task["agentConfig"];
      const text = body(task({ agentConfig }), {}, { events });
      expect(text).toContain("- Agent: added agent\n");
      expect(text).not.toContain("Acme");
    });

    it("carries the person's words, and the masked error only when they chose that", () => {
      const note = "  I asked it to rename files.  ";
      const without = body(task(), {}, { events, note });
      expect(without).toContain("## What happened\n\nI asked it to rename files.\n");
      expect(without).toContain("Paste them here");
      const included = body(task(), {}, { events, note, includeErrors: true });
      expect(included).toContain("connect ECONNREFUSED for /Users/…/plan, status 502");
      expect(included).not.toContain("jane");
      expect(included).not.toContain("Paste them here");
    });

    it("stays short enough to open, and keeps the latest error longest", () => {
      const long = (name: string, at: number) =>
        event("error", { error: `${name} ${"字 ".repeat(400)}` }, at);
      const url = buildIssueReportUrl(
        task(),
        {},
        { events: [long("first", 1), long("next", 2), long("last", 3)], includeErrors: true },
      );
      expect(url.length).toBeLessThanOrEqual(7_000);
      const text = new URL(url).searchParams.get("body") ?? "";
      expect(text).toContain("last 字");
      expect(text).not.toContain("first 字");

      const wordy = buildIssueReportUrl(task(), {}, { note: "字".repeat(1_000) });
      expect(wordy.length).toBeLessThanOrEqual(7_000);
      expect(new URL(wordy).searchParams.get("body")).toMatch(/字{300,}…/);

      const both = buildIssueReportUrl(
        task(),
        {},
        {
          events: [event("error", { error: "错".repeat(600) })],
          note: "字".repeat(1_000),
          includeErrors: true,
        },
      );
      expect(both.length).toBeLessThanOrEqual(7_000);
      const bothText = new URL(both).searchParams.get("body") ?? "";
      expect(bothText).toMatch(/字{50,}…/);
      expect(bothText).toMatch(/错{300,}/);
    });
  });
});
