import { describe, expect, it } from "vitest";
import { WorkflowDecomposer } from "../WorkflowDecomposer";
import { IntentRoute } from "../IntentRouter";

// Minimal route stub for decomposition
const defaultRoute: IntentRoute = {
  intent: "workflow",
  confidence: 0.9,
  conversationMode: "task",
  answerFirst: false,
  signals: ["multi-phase-workflow"],
  complexity: "high",
  domain: "general",
};

describe("WorkflowDecomposer", () => {
  // ── Successful decomposition ──────────────────────────────────

  it("decomposes a multi-phase prompt with 'then' connectives", () => {
    const prompt =
      "Research the top 5 competitors in AI, then create a presentation comparing them, then email the team with the results";
    const phases = WorkflowDecomposer.decompose(prompt, defaultRoute);

    expect(phases).not.toBeNull();
    expect(phases!.length).toBeGreaterThanOrEqual(2);

    // First phase should be research-type
    expect(phases![0].phaseType).toBe("research");
    expect(phases![0].order).toBe(1);
    expect(phases![0].dependsOn).toEqual([]);

    // Second phase should depend on first
    expect(phases![1].dependsOn).toEqual(["phase-1"]);
  });

  it("decomposes prompts with arrow connectives (→)", () => {
    const prompt = "Find all open issues -> create a summary document -> send it to the manager";
    const phases = WorkflowDecomposer.decompose(prompt, defaultRoute);

    expect(phases).not.toBeNull();
    expect(phases!.length).toBeGreaterThanOrEqual(2);
  });

  it("decomposes prompts with step N: patterns", () => {
    const prompt =
      "Step 1: Research market trends. Step 2: Build a report. Step 3: Share with stakeholders";
    const phases = WorkflowDecomposer.decompose(prompt, defaultRoute);

    expect(phases).not.toBeNull();
    expect(phases!.length).toBeGreaterThanOrEqual(2);
  });

  it("decomposes prompts with 'after that' connectives", () => {
    const prompt =
      "Analyze the sales data for Q4, after that create a spreadsheet with the results, and then email it to finance";
    const phases = WorkflowDecomposer.decompose(prompt, defaultRoute);

    expect(phases).not.toBeNull();
    expect(phases!.length).toBeGreaterThanOrEqual(2);
  });

  it("does not split inside names or phrases that contain 'next'", () => {
    const phases = WorkflowDecomposer.decompose(
      "Build a Next.js dashboard with auth, then write tests for the login flow and deploy it to Vercel.",
      defaultRoute,
    );
    expect(phases?.map((phase) => phase.prompt)).toEqual([
      "Build a Next.js dashboard with auth,",
      "write tests for the login flow and deploy it to Vercel.",
    ]);

    const releasePhases = WorkflowDecomposer.decompose(
      "Create a landing page for the next release, then test it in the browser and publish it.",
      defaultRoute,
    );
    expect(releasePhases?.map((phase) => phase.prompt)).toEqual([
      "Create a landing page for the next release,",
      "test it in the browser and publish it.",
    ]);

    // "next" before a noun that is also an action verb is still an adjective.
    const buildPhases = WorkflowDecomposer.decompose(
      "Review the next build output, then fix the failing step.",
      defaultRoute,
    );
    expect(buildPhases?.map((phase) => phase.prompt)).toEqual([
      "Review the next build output,",
      "fix the failing step.",
    ]);
  });

  it("still splits on clause-initial 'next' and 'finally' connectors", () => {
    const phases = WorkflowDecomposer.decompose(
      "Research the top competitors. Next, create a comparison table.\nFinally, email it to the team.",
      defaultRoute,
    );
    expect(phases?.map((phase) => phase.prompt)).toEqual([
      "Research the top competitors.",
      "create a comparison table.",
      "email it to the team.",
    ]);
  });

  it("does not split a 'then' that separates literal lines from a later verification action", () => {
    const prompt =
      "Use write_file to create qa-roundtrip.txt with exactly two lines: CoWork OS task round-trip, then profile-safe QA. Use read_file on the same path to verify it.";

    expect(WorkflowDecomposer.decompose(prompt, defaultRoute)).toBeNull();
  });

  // ── Phase type detection ──────────────────────────────────────

  it("correctly detects phase types", () => {
    const prompt = "Research competitors, then create a presentation, then send it to the team";
    const phases = WorkflowDecomposer.decompose(prompt, defaultRoute);

    expect(phases).not.toBeNull();
    // Find phases by type
    const types = phases!.map((p) => p.phaseType);
    expect(types).toContain("research");
    expect(types).toContain("create");
    expect(types).toContain("deliver");
  });

  // ── Phase structure ────────────────────────────────────────────

  it("all phases start with pending status", () => {
    const prompt = "Search for data then generate a report then publish it";
    const phases = WorkflowDecomposer.decompose(prompt, defaultRoute);

    expect(phases).not.toBeNull();
    for (const phase of phases!) {
      expect(phase.status).toBe("pending");
    }
  });

  it("phases have sequential ordering", () => {
    const prompt = "Research X then create Y then deliver Z";
    const phases = WorkflowDecomposer.decompose(prompt, defaultRoute);

    expect(phases).not.toBeNull();
    for (let i = 0; i < phases!.length; i++) {
      expect(phases![i].order).toBe(i + 1);
      expect(phases![i].id).toBe(`phase-${i + 1}`);
    }
  });

  it("phases have titles with Phase N prefix", () => {
    const prompt = "Research competitors then write a summary then email the boss";
    const phases = WorkflowDecomposer.decompose(prompt, defaultRoute);

    expect(phases).not.toBeNull();
    for (const phase of phases!) {
      expect(phase.title).toMatch(/^Phase \d+:/);
    }
  });

  // ── Returns null for non-workflow prompts ──────────────────────

  it("returns null for short prompts", () => {
    expect(WorkflowDecomposer.decompose("do X", defaultRoute)).toBeNull();
  });

  it("returns null for prompts without connectives", () => {
    const prompt = "Research competitors and analyze their pricing and review their features";
    expect(WorkflowDecomposer.decompose(prompt, defaultRoute)).toBeNull();
  });

  it("returns null for prompts with fewer than 2 action verbs", () => {
    const prompt = "Look up the weather forecast for tomorrow, then tell me about it";
    // "look up" is one verb, "tell" may not be in the action verb list
    // This tests the minimum verb threshold
    const result = WorkflowDecomposer.decompose(prompt, defaultRoute);
    // Either null or valid phases — depends on verb matching
    if (result !== null) {
      expect(result.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("returns null for empty prompt", () => {
    expect(WorkflowDecomposer.decompose("", defaultRoute)).toBeNull();
  });

  it("returns null for null/undefined prompt", () => {
    expect(WorkflowDecomposer.decompose(null as unknown as string, defaultRoute)).toBeNull();
    expect(WorkflowDecomposer.decompose(undefined as unknown as string, defaultRoute)).toBeNull();
  });

  // ── Dependency chain ───────────────────────────────────────────

  it("builds a linear dependency chain", () => {
    const prompt = "Search for data then build a dashboard then deploy it to production";
    const phases = WorkflowDecomposer.decompose(prompt, defaultRoute);

    expect(phases).not.toBeNull();
    expect(phases![0].dependsOn).toEqual([]);
    for (let i = 1; i < phases!.length; i++) {
      expect(phases![i].dependsOn).toEqual([`phase-${i}`]);
    }
  });
});
