import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

import { buildAgentDispatchPrompt } from "../agent-dispatch";
import { buildCompletionContract } from "../../agent/executor-completion-utils";

describe("agent-dispatch", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-agent-dispatch-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it.each([
    ["Explain the examples in this paragraph.", false],
    ["Write output/report.md with your findings.", true],
  ] as const)("checks only the assigned request for output evidence in %s", (request, writes) => {
    const prompt = buildAgentDispatchPrompt(
      { displayName: "QA", description: "Write output files for a review" },
      { title: "Work", prompt: request },
      {
        planSummary: "A peer is to write a PDF into their folder.",
        fileOwnershipZone: "output/qa",
        peerAgentZones: [{ role: "Peer", zone: "output/peer" }],
      },
    );
    expect(prompt).toContain("output/qa");
    expect(prompt).toContain("output/peer");
    const contract = buildCompletionContract({
      taskTitle: "@QA: Work",
      taskPrompt: prompt,
      requiresDirectAnswer: true,
      requiresDecisionSignal: false,
      isWatchSkipRecommendationTask: false,
    });
    expect(contract.requiresArtifactEvidence).toBe(writes);
  });

  it("injects role profile when workspacePath is provided", () => {
    fs.mkdirSync(path.join(tmpDir, ".cowork", "agents", "qa-analyst"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, ".cowork", "agents", "qa-analyst", "SOUL.md"),
      "# SOUL\n\nCalm and concise",
      "utf-8",
    );

    const prompt = buildAgentDispatchPrompt(
      { displayName: "QA Analyst" },
      { title: "Audit", prompt: "Review logs" },
      { includeRoleDetails: false, workspacePath: tmpDir },
    );

    expect(prompt).toContain("ROLE PROFILE");
    expect(prompt).toContain("Calm and concise");
    expect(prompt).toContain("Parent task: Audit");
    expect(prompt).not.toContain("You are QA Analyst");
  });

  it("omits role profile when includeRoleProfile is false", () => {
    const prompt = buildAgentDispatchPrompt(
      { displayName: "QA Analyst" },
      { title: "Audit", prompt: "Review logs" },
      { includeRoleDetails: false, includeRoleProfile: false, workspacePath: tmpDir },
    );

    expect(prompt).not.toContain("ROLE PROFILE");
    expect(prompt).not.toContain("ROLE NOTES");
    expect(prompt).toContain("Parent task: Audit");
    expect(prompt).not.toContain("You are QA Analyst");
  });
});
