import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaudeCodeProgress } from "../progress";

describe("Claude Code's live progress", () => {
  const emit = vi.fn();
  let progress: ClaudeCodeProgress;
  const start = (block: object) =>
    progress.observe({ type: "content_block_start", content_block: block });
  const delta = (piece: object) => progress.observe({ type: "content_block_delta", delta: piece });
  const last = () => emit.mock.lastCall?.[0];

  beforeEach(() => {
    vi.useFakeTimers();
    emit.mockClear();
    progress = new ClaudeCodeProgress(emit);
  });
  afterEach(() => vi.useRealTimers());

  it("names the file being written and counts its lines, without its content", () => {
    start({ type: "tool_use", name: "Write" });
    delta({ partial_json: '{"file_path":"/tmp/work/film.me' });
    vi.advanceTimersByTime(500);
    expect(last().text).toMatch(/^Writing a file/);
    delta({ partial_json: 'tal","content":"secret one\\nsecret two\\n' });
    vi.advanceTimersByTime(65_200);
    expect(last().text).toBe("Writing film.metal, 2 lines so far (1 min 5 s)");
    expect(JSON.stringify(emit.mock.calls)).not.toContain("secret");
  });

  it("shows hidden reasoning as time passing", () => {
    start({ type: "thinking", thinking: "" });
    delta({ type: "signature_delta", signature: "abc" });
    vi.advanceTimersByTime(22_100);
    expect(last()).toEqual({
      text: "Thinking for 22 s",
      streaming: true,
      reasoning: true,
      activity: true,
    });
  });

  it("shows the wait itself, also when nothing arrives and once a block has ended", () => {
    progress.waiting();
    vi.advanceTimersByTime(1_900);
    expect(emit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_200);
    expect(last().text).toBe("Thinking for 12 s");
    start({ type: "thinking", thinking: "" });
    vi.advanceTimersByTime(600);
    expect(last().text).toBe("Thinking for 12 s");
    progress.observe({ type: "content_block_stop" });
    emit.mockClear();
    vi.advanceTimersByTime(7_100);
    expect(last().text).toBe("Thinking for 7 s");
  });

  it("shows the answer as it grows, at most twice a second, and hides keys", () => {
    start({ type: "text", text: "" });
    for (let i = 0; i < 100; i += 1) {
      delta({ type: "text_delta", text: "word " });
      vi.advanceTimersByTime(10);
    }
    expect(emit.mock.calls.length).toBeLessThanOrEqual(3);
    delta({ type: "text_delta", text: `sk-ant-api03-${"a1B2".repeat(20)}` });
    vi.advanceTimersByTime(600);
    expect(last().text).toMatch(/^word word/);
    expect(last().text).not.toContain("a1B2a1B2");
  });

  it("names the command it waits for and says when that last wrote something", () => {
    let written: number | undefined;
    const tests = { name: "Run the wider\n tests", lastOutputAt: () => written };
    progress.waitingForCommands([tests]);
    vi.advanceTimersByTime(2_100);
    expect(last().text).toBe("Waiting for a command to finish: Run the wider tests (2 s)");
    written = Date.now();
    vi.advanceTimersByTime(65_000);
    expect(last().text).toMatch(
      /^Waiting for a command to finish: Run the wider tests \(1 min 7 s, last output 1 min \d s ago\)$/,
    );
    const key = `sk-ant-api03-${"a1B2".repeat(20)}`;
    const long = { name: `render ${key} ${"frame ".repeat(30)}`, lastOutputAt: () => undefined };
    progress.waitingForCommands([long, tests]);
    vi.advanceTimersByTime(2_100);
    expect(last().text).toMatch(/^Waiting for 2 commands to finish: render .*… and 1 more \(/);
    expect(last().text).not.toContain("a1B2a1B2");
  });

  it("goes quiet when the finished message arrives", () => {
    start({ type: "text", text: "" });
    delta({ type: "text_delta", text: "Hello" });
    progress.clear();
    vi.advanceTimersByTime(60_000);
    expect(emit).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
