import { describe, expect, it } from "vitest";

import { evaluateDomainCompletion, getLoopGuardrailConfig } from "../completion-checks";

describe("completion-checks loop guardrails", () => {
  it("uses tighter follow-up lock thresholds for code-domain tasks", () => {
    const config = getLoopGuardrailConfig("code");
    expect(config.followUpLockMinStreak).toBe(10);
    expect(config.followUpLockMinToolCalls).toBe(10);
  });
});

describe("evaluateDomainCompletion", () => {
  // ── Not-last-step: always passes ────────────────────────────────────
  it("passes when isLastStep=false regardless of text", () => {
    expect(
      evaluateDomainCompletion({
        domain: "research",
        isLastStep: false,
        assistantText: "",
        hadAnyToolSuccess: false,
      }),
    ).toEqual({ failed: false });
  });

  // ── Code/operations: always passes ──────────────────────────────────
  it("passes for code domain with no text and no tool success", () => {
    expect(
      evaluateDomainCompletion({
        domain: "code",
        isLastStep: true,
        assistantText: "",
        hadAnyToolSuccess: false,
      }),
    ).toEqual({ failed: false });
  });

  // ── No tool success, no text ─────────────────────────────────────────
  it("passes for non-code domain with no text and no tool success (graceful)", () => {
    expect(
      evaluateDomainCompletion({
        domain: "general",
        isLastStep: true,
        assistantText: "",
        hadAnyToolSuccess: false,
      }),
    ).toEqual({ failed: false });
  });

  // ── Tool success + no text → always fails ────────────────────────────
  it("fails when tools succeeded but response is empty", () => {
    const result = evaluateDomainCompletion({
      domain: "research",
      isLastStep: true,
      assistantText: "",
      hadAnyToolSuccess: true,
    });
    expect(result.failed).toBe(true);
    expect(result.reason).toMatch(/summary/i);
  });

  // ── Research domain: tool success + substantive text → passes ────────
  it("passes for research domain when tools succeeded and response has findings", () => {
    const result = evaluateDomainCompletion({
      domain: "research",
      isLastStep: true,
      assistantText: "Found 3 relevant sources. According to the data, the trend is upward.",
      hadAnyToolSuccess: true,
    });
    expect(result.failed).toBe(false);
  });

  it("suggests elaboration for research domain when tools succeeded but response is just 'done'", () => {
    const result = evaluateDomainCompletion({
      domain: "research",
      isLastStep: true,
      assistantText: "done",
      hadAnyToolSuccess: true,
    });
    expect(result).toMatchObject({ failed: false, needsElaboration: true });
    expect(result.reason).toMatch(/findings/i);
  });

  it("suggests elaboration for research domain when tools succeeded but response is 'completed.'", () => {
    const result = evaluateDomainCompletion({
      domain: "research",
      isLastStep: true,
      assistantText: "completed.",
      hadAnyToolSuccess: true,
    });
    expect(result).toMatchObject({ failed: false, needsElaboration: true });
  });

  it("suggests elaboration for writing domain when tools succeeded but response is just 'finished'", () => {
    const result = evaluateDomainCompletion({
      domain: "writing",
      isLastStep: true,
      assistantText: "finished",
      hadAnyToolSuccess: true,
    });
    expect(result).toMatchObject({ failed: false, needsElaboration: true });
    expect(result.reason).toMatch(/content/i);
  });

  // ── General domain: tool success + 'done' → passes (tool evidence suffices) ──
  it("passes for general domain when tools succeeded even with 'done' response", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "done",
      hadAnyToolSuccess: true,
    });
    expect(result.failed).toBe(false);
  });

  it("passes for a concise general-domain result when prior tool execution already succeeded", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "hello world",
      hadAnyToolSuccess: false,
      hadPriorToolSuccess: true,
      stepDescription: "Return the result directly.",
      taskIntent: "run command 'echo hello world'",
    });
    expect(result.failed).toBe(false);
  });

  it("suggests elaboration for a general-domain status-only reply when only prior tool execution succeeded", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "done",
      hadAnyToolSuccess: false,
      hadPriorToolSuccess: true,
      stepDescription: "Return the result directly.",
    });
    expect(result).toMatchObject({ failed: false, needsElaboration: true });
    expect(result.reason).toMatch(/actual result|next step/i);
  });

  it("suggests elaboration when no tool success and response is a non-substantive phrase", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "all set",
      hadAnyToolSuccess: false,
    });
    expect(result).toMatchObject({ failed: false, needsElaboration: true });
    expect(result.reason).toMatch(/actual result/i);
  });

  it("passes for a concise literal reply when the task explicitly asks for direct output", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "42",
      hadAnyToolSuccess: false,
      stepDescription: "Return the result directly.",
      taskIntent: "Answer with exactly 42.",
    });
    expect(result.failed).toBe(false);
  });

  it("passes for a concise literal reply when the step asks for an exact quoted output", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "hello world",
      hadAnyToolSuccess: false,
      stepDescription: "Output is exactly `hello world`",
      taskIntent: 'run command "echo hello world"',
    });
    expect(result.failed).toBe(false);
  });

  it("passes for a concise literal reply when success is phrased as printed output", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "hello world",
      hadAnyToolSuccess: false,
      stepDescription: "Return the result clearly.",
      taskIntent:
        "You want the command run in the current session context, and success means it prints `hello world`.",
    });
    expect(result.failed).toBe(false);
  });

  it("passes for a concise literal reply when the step asks for an exact quoted exit code", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "0",
      hadAnyToolSuccess: false,
      stepDescription: "Exit code is `0`",
      taskIntent: 'run command "echo hello world"',
    });
    expect(result.failed).toBe(false);
  });

  // ── Research quality gate without tool success ────────────────────────
  it("accepts a one-word answer when the user asked for one word", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "Four",
      hadAnyToolSuccess: false,
      taskIntent: "what is 2+2? answer in one word\nwhat is 2+2? answer in one word",
      stepDescription: "Calculate 2 + 2 and provide the result as one word.",
    });
    expect(result.failed).toBe(false);
  });

  it("accepts a one-sentence answer when the user asked for one short sentence", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "3 + 3 = 6.",
      hadAnyToolSuccess: false,
      taskIntent: "Simple Arithmetic\nwhat is 3+3? answer in one short sentence",
      stepDescription: "Calculate 3 + 3 and provide the result in one short sentence.",
    });
    expect(result.failed).toBe(false);
  });

  it("accepts a short factual answer to a short question", () => {
    const result = evaluateDomainCompletion({
      domain: "auto",
      isLastStep: true,
      assistantText: "Paris.",
      hadAnyToolSuccess: false,
      taskIntent: "Capital of France\nwhat is the capital of France?",
      stepDescription: "Answer the question.",
    });
    expect(result.failed).toBe(false);
  });

  it("accepts brevity requested in Turkish", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "Dört.",
      hadAnyToolSuccess: false,
      taskIntent: "İki artı iki kaç eder, tek kelimeyle cevap ver",
    });
    expect(result.failed).toBe(false);
  });

  it.each([
    ["Say hello\nSay hello.", "Hello there."],
    ["What is 2+2\nWhat is 2+2", "4"],
    ["Capital\nCapital of France", "Paris."],
    ["Translate cat\nTranslate 'cat' to French", "Chat."],
    ["Pick a number\nPick a random number between 1 and 10", "7"],
  ])("accepts a short reply to the short request %j", (taskIntent, assistantText) => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText,
      hadAnyToolSuccess: false,
      taskIntent,
      stepDescription: taskIntent.split("\n")[1],
    });
    expect(result.failed).toBe(false);
  });

  it("leaves creative quality to review instead of enforcing a character count", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "Cats are nice.",
      hadAnyToolSuccess: false,
      taskIntent: "Cat poem\nWrite a poem about cats",
    });
    expect(result.failed).toBe(false);
  });

  it("accepts a plain summary of a file in the research domain", () => {
    const result = evaluateDomainCompletion({
      domain: "research",
      isLastStep: true,
      assistantText: "The README says this is a small QA project with a short setup section.",
      hadAnyToolSuccess: true,
      taskIntent: "Summarize README\nSummarize README.md",
      stepDescription: "Read README.md",
    });
    expect(result.failed).toBe(false);
  });

  it("suggests elaboration for a bare acknowledgement to a short question", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "Sure.",
      hadAnyToolSuccess: false,
      taskIntent: "can you summarize the quarterly report?",
    });
    expect(result).toMatchObject({ failed: false, needsElaboration: true });
  });

  it("does not infer a missing milestone from answer length", () => {
    const result = evaluateDomainCompletion({
      domain: "general",
      isLastStep: true,
      assistantText: "Looks fine.",
      hadAnyToolSuccess: false,
      taskIntent: "Plan the migration of our billing service to the new provider.",
      stepDescription: "Draft a migration plan with milestones.",
    });
    expect(result.failed).toBe(false);
  });

  it("accepts a requested direct comparison without requiring research keywords", () => {
    expect(
      evaluateDomainCompletion({
        domain: "research",
        isLastStep: true,
        hadAnyToolSuccess: false,
        taskIntent:
          "Compare the supplied event budgets. Answer directly; no files or external tools.",
        assistantText:
          "Plan A: €200. Plan B: €160. Savings: €40. Choose Plan B because it is €40 cheaper overall.",
      }).failed,
    ).toBe(false);
  });

  it("suggests elaboration for a status-only response when a direct comparison was requested", () => {
    expect(
      evaluateDomainCompletion({
        domain: "research",
        isLastStep: true,
        hadAnyToolSuccess: false,
        taskIntent: "Compare the budgets and answer directly.",
        assistantText: "Done.",
      }).needsElaboration,
    ).toBe(true);
  });

  it("does not require a fixed vocabulary for research answers", () => {
    const result = evaluateDomainCompletion({
      domain: "research",
      isLastStep: true,
      assistantText: "The topic is interesting and I looked into it a bit.",
      hadAnyToolSuccess: false,
    });
    expect(result.failed).toBe(false);
  });

  it("passes for research domain with findings signal and sufficient length", () => {
    const result = evaluateDomainCompletion({
      domain: "research",
      isLastStep: true,
      assistantText:
        "According to three sources, the evidence strongly supports the conclusion that the market grew 12% in 2025.",
      hadAnyToolSuccess: false,
    });
    expect(result.failed).toBe(false);
  });
  it.each(["writing", "research"] as const)(
    "accepts the exact requested reply in a %s session",
    (domain) => {
      const input = {
        domain,
        isLastStep: true,
        hadAnyToolSuccess: false,
        stepDescription: 'Reply exactly "Recovery acknowledged." No tools are needed.',
      };
      expect(
        evaluateDomainCompletion({ ...input, assistantText: "Recovery acknowledged." }).failed,
      ).toBe(false);
      expect(evaluateDomainCompletion({ ...input, assistantText: "Acknowledged." }).failed).toBe(
        true,
      );
      expect(
        evaluateDomainCompletion({
          ...input,
          taskIntent: 'Reply exactly "First".',
          stepDescription: 'Reply exactly "Recovery acknowledged."',
          assistantText: "Recovery acknowledged.",
        }).failed,
      ).toBe(true);
    },
  );

  it.each([
    ["writing", "Give this product a title.", "Azul"],
    ["research", "Bu plan hangi dosya biçimini destekler?", "Yalnızca CSV."],
    ["research", "Which option costs less?", "A, €9."],
    [
      "research",
      "What formats are available?",
      "The plan only supports CSV. PDF is not supported.",
    ],
    ["writing", 'Reply exactly "Done."', "Done."],
    ["general", "Why does this log contain 'Reply exactly \"x\"'?", "It is quoted."],
  ] as const)("accepts the actual %s answer to %s", (domain, taskIntent, assistantText) => {
    expect(
      evaluateDomainCompletion({
        domain,
        taskIntent,
        assistantText,
        isLastStep: true,
        hadAnyToolSuccess: false,
      }),
    ).toEqual({ failed: false });
  });
});
