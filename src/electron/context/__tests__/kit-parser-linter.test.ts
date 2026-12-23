import { describe, expect, it } from "vitest";
import { buildDefaultGameBriefMarkdown } from "../../../shared/game-brief";
import { WORKSPACE_KIT_CONTRACTS } from "../kit-contracts";
import { lintKitDoc } from "../kit-linter";
import { parseKitDocumentFromString, splitFrontmatter } from "../kit-parser";

describe("kit-parser-linter", () => {
  it("parses frontmatter into metadata and body", () => {
    const raw = [
      "---",
      "file: AGENTS.md",
      "updated: 2026-03-10",
      "scope: task, main-session",
      "---",
      "",
      "# Workspace Rules",
      "",
      "- Be concise",
      "",
    ].join("\n");

    const result = splitFrontmatter(raw);

    expect(result.meta.file).toBe("AGENTS.md");
    expect(result.meta.updated).toBe("2026-03-10");
    expect(result.body).toContain("# Workspace Rules");
    expect(result.body).not.toContain("file: AGENTS.md");
  });

  it("preserves DESIGN.md frontmatter as injectable design tokens", () => {
    const contract = WORKSPACE_KIT_CONTRACTS["DESIGN.md"];
    const doc = parseKitDocumentFromString(
      [
        "---",
        "name: Product UI",
        "colors:",
        '  primary: "#22d3ee"',
        "radii:",
        '  sm: "8px"',
        "---",
        "",
        "# Design System",
        "",
        "## Principles",
        "- Use calm operator UI",
        "",
      ].join("\n"),
      contract,
    );

    expect(doc).not.toBeNull();
    expect(doc?.meta.name).toBe("Product UI");
    expect(doc?.body).toContain("colors:");
    expect(doc?.body).toContain('primary: "#22d3ee"');
    expect(doc?.body).toContain("# Design System");
    expect(lintKitDoc(doc!, contract)).toEqual([]);
  });

  it("warns when freshness-tracked docs are missing updated frontmatter", () => {
    const contract = WORKSPACE_KIT_CONTRACTS["AGENTS.md"];
    const doc = parseKitDocumentFromString("# Workspace Rules\n\n- Keep notes durable\n", contract);

    expect(doc).not.toBeNull();
    expect(doc?.warnings).toContain("Missing updated date in AGENTS.md");

    const issues = lintKitDoc(doc!, contract, new Date("2026-03-14T00:00:00Z"));
    expect(issues.some((issue) => issue.code === "missing_updated")).toBe(true);
  });

  it("detects stale documents and likely overlap content", () => {
    const contract = WORKSPACE_KIT_CONTRACTS["SOUL.md"];
    const doc = parseKitDocumentFromString(
      [
        "---",
        "file: SOUL.md",
        "updated: 2025-01-01",
        "scope: task, main-session, role",
        "mutability: user_owned",
        "---",
        "",
        "# Persona",
        "",
        "- Collaboration style: direct",
        "- This document includes temporary priorities that should move elsewhere",
        "",
      ].join("\n"),
      contract,
    );

    expect(doc).not.toBeNull();

    const issues = lintKitDoc(doc!, contract, new Date("2026-03-14T00:00:00Z"));
    expect(issues.some((issue) => issue.code === "stale")).toBe(true);
    expect(issues.some((issue) => issue.code === "possible_overlap")).toBe(true);
  });

  it("detects possible secrets in ACCESS.md", () => {
    const contract = WORKSPACE_KIT_CONTRACTS["ACCESS.md"];
    const doc = parseKitDocumentFromString(
      [
        "---",
        "file: ACCESS.md",
        "updated: 2026-03-10",
        "scope: task, role",
        "mutability: system_locked",
        "---",
        "",
        "# Access",
        "",
        "## Allow",
        "- all",
        "",
        "## Notes",
        "- never store secrets in access notes",
        "",
      ].join("\n"),
      contract,
    );

    expect(doc).not.toBeNull();

    const issues = lintKitDoc(doc!, contract, new Date("2026-03-14T00:00:00Z"));
    expect(
      issues.some((issue) => issue.code === "possible_secret" && issue.level === "error"),
    ).toBe(true);
  });

  it("returns null for documents whose sanitized body becomes empty", () => {
    const contract = WORKSPACE_KIT_CONTRACTS["AGENTS.md"];
    const doc = parseKitDocumentFromString("   \n\n   ", contract);
    expect(doc).toBeNull();
  });
});

describe("GAME.md lint", () => {
  const contract = WORKSPACE_KIT_CONTRACTS["GAME.md"];
  const frontmatter = [
    "---",
    "file: GAME.md",
    "updated: 2026-12-18",
    "scope: game",
    "mutability: user_owned",
    "---",
    "",
  ].join("\n");

  function lintBrief(body: string) {
    const doc = parseKitDocumentFromString(`${frontmatter}${body}`, contract, "GAME.md");
    expect(doc).not.toBeNull();
    return lintKitDoc(doc!, contract, new Date("2026-12-18T00:00:00Z"));
  }

  function withLine(line: string): string {
    return `${buildDefaultGameBriefMarkdown()}\n${line}\n`;
  }

  it("lints the default template clean", () => {
    expect(lintBrief(buildDefaultGameBriefMarkdown())).toEqual([]);
  });

  it.each([
    ["an OpenAI-style key", "- Rule: sk-abcdefghijklmnop1234"],
    ["a hyphenated API key", `- Rule: ${"sk-ant-api03-" + "aB3-dE5_gH7-jK9"}`],
    ["a GitHub token", "- Rule: ghp_abcdefghijklmnopqrstuvwx1234"],
    ["an AWS access key", "- Rule: AKIAABCDEFGHIJKLMNOP"],
    ["a bearer token", "Header: Bearer abcdefghijklmnopqrstuvwxyz"],
    ["a private key block", "-----BEGIN RSA PRIVATE KEY-----"],
    ["an env-style key", "FAL_KEY=abcdef123456"],
    ["an id:secret pair", "12345678-1234-1234-1234-123456789abc:0123456789abcdef0123456789abcdef"],
    ["a signed storage link", "https://files.test/a.png?X-Amz-Signature=abc"],
    ["a token query string", "https://files.test/a.png?token=abcdefghijklmnop12"],
  ])("flags %s as a possible secret", (_name, line) => {
    const issues = lintBrief(withLine(line));
    const secrets = issues.filter((issue) => issue.code === "possible_secret");
    expect(secrets).toHaveLength(1);
    expect(secrets[0].level).toBe("error");
  });

  it.each([
    "Keep keys and private links out of this file.",
    "- Rule: the secret door opens only after the third switch",
    "- Leave alone: the password-protected level select",
    "- Next: the desk-lamp-puzzle-near-the-window room",
  ])("does not flag ordinary game wording: %s", (line) => {
    const issues = lintBrief(withLine(line));
    expect(issues.some((issue) => issue.code === "possible_secret")).toBe(false);
  });

  it("warns when the brief claims to approve spending", () => {
    const issues = lintBrief(withLine("approved_cap_usd: 5"));
    expect(issues).toContainEqual(
      expect.objectContaining({ code: "game_spend_approval_wording", level: "warning" }),
    );
  });

  it("warns when the paid generation ceiling is not an amount", () => {
    const body = buildDefaultGameBriefMarkdown().replace(
      "- Paid generation ceiling: $0",
      "- Paid generation ceiling: a little",
    );
    const issues = lintBrief(body);
    expect(issues.some((issue) => issue.code === "game_spend_ceiling_invalid")).toBe(true);
  });

  it("warns when a long guide is pasted in", () => {
    const body = `# Guide\n\n## Start here if you're the agent\n\nRead every section first.\n`;
    const issues = lintBrief(body);
    expect(issues.some((issue) => issue.code === "game_guide_pasted")).toBe(true);
  });

  it("reports job handles as possible overlap", () => {
    const issues = lintBrief(withLine("- Rule: keep the request_id of the last render"));
    expect(issues.some((issue) => issue.code === "possible_overlap")).toBe(true);
  });

  it("warns when the brief is cut for the prompt", () => {
    const filler = Array.from({ length: 120 }, (_, i) => `- Rule: keep tile ${i} on the grid edge`);
    const issues = lintBrief(withLine(filler.join("\n")));
    expect(issues.some((issue) => issue.code === "truncated_for_injection")).toBe(true);
  });

  it("leaves the ACCESS.md secret check unchanged", () => {
    const access = WORKSPACE_KIT_CONTRACTS["ACCESS.md"];
    const doc = parseKitDocumentFromString("# Access\n\n- the password lives elsewhere\n", access);
    const issues = lintKitDoc(doc!, access, new Date("2026-03-14T00:00:00Z"));
    expect(issues.some((issue) => issue.code === "possible_secret")).toBe(true);
    expect(issues.some((issue) => issue.code.startsWith("game_"))).toBe(false);
  });
});
