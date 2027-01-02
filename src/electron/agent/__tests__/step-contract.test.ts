import { describe, expect, it } from "vitest";
import {
  descriptionHasChecklistReportCue,
  descriptionHasDiscoveryIntent,
  descriptionHasProtectiveConstraintIntent,
  descriptionHasReadOnlyIntent,
  descriptionHasStrongWriteIntent,
  descriptionHasWriteIntent,
  extractArtifactPathCandidates,
  extractArtifactPathAlternativeGroups,
  extractArtifactExtensionsFromText,
  isReadOnlyConstraintOnlyStep,
  isReadOnlyInspectionStep,
  isArtifactPathLikeToken,
  isLikelyCommandSnippet,
  requestAsksForWorkspaceChange,
} from "../step-contract";

describe("step-contract path extraction", () => {
  it("does not require a JSON artifact for planner import/export capabilities", () => {
    expect(
      extractArtifactExtensionsFromText(
        "Build index.html with export/import JSON and local saving",
      ),
    ).toEqual([".html"]);
    expect(
      extractArtifactExtensionsFromText(
        "Verify JSON export/import, JSON round-trip and JSON validation",
      ),
    ).toEqual([]);
    expect(
      extractArtifactExtensionsFromText("Verify JSON export/import and write verification.json"),
    ).toEqual([".json"]);
    expect(extractArtifactExtensionsFromText("Write a JSON file with the results")).toEqual([
      ".json",
    ]);
    // Verification steps written by planner lanes in live runs.
    expect(
      extractArtifactExtensionsFromText(
        "Verify: confirm all deliverable files exist, exported non-ASCII JSON satisfies the import byte limit, and recorded browser checks identify any blocked cases.",
      ),
    ).toEqual([]);
    expect(
      extractArtifactExtensionsFromText(
        "Verify: pass executable assertions for valid JSON round trips and rejection of malformed imports.",
      ),
    ).toEqual([]);
    expect(extractArtifactExtensionsFromText("Save the results as JSON")).toEqual([".json"]);
  });
  it("does not treat command snippets as artifact paths", () => {
    const text =
      "Verification: run the app via local server (`python3 -m http.server` or equivalent), then validate interactions.";
    const candidates = extractArtifactPathCandidates(text);
    expect(candidates).toEqual([]);
  });

  it("anchors extraction to path-like tokens while ignoring command-like backticks", () => {
    const text =
      "Create project scaffold under `./win95-ui/` with files `index.html` and `scripts/main.js`, then run `python win95-ui/scripts/validate.py`.";
    const candidates = extractArtifactPathCandidates(text);
    expect(candidates).toEqual(
      expect.arrayContaining(["./win95-ui/", "index.html", "scripts/main.js"]),
    );
    expect(candidates).not.toEqual(expect.arrayContaining(["win95-ui/scripts/validate.py"]));
  });

  it("expands alternate config extensions into concrete candidate paths", () => {
    const paths = extractArtifactPathCandidates(
      "Read package.json and electron-builder.yml/.json, or build scripts if present.",
    );
    expect(paths).toContain("package.json");
    expect(paths).toContain("electron-builder.yml");
    expect(paths).toContain("electron-builder.json");
    expect(paths).not.toContain("electron-builder.yml/.json");
    expect(extractArtifactPathAlternativeGroups("electron-builder.yml/.json")).toEqual([
      ["electron-builder.yml", "electron-builder.json"],
    ]);
    expect(extractArtifactExtensionsFromText("electron-builder.yml/.json")).toEqual([]);
  });

  it("does not treat alternate-extension paths inside shell snippets as artifacts", () => {
    expect(extractArtifactPathCandidates("Run `cat electron-builder.yml/.json`.")).toEqual([]);
  });

  // Live 2026-10-19: the tail "Support/cowork-os/..." became a workspace file.
  it("keeps an absolute path with spaces whole instead of a workspace-relative tail", () => {
    const pack =
      "/Users/alex/Library/Application Support/cowork-os/extensions/unity/skills/implement-in-app-purchases/references/pre-check.md";
    expect(
      extractArtifactPathCandidates(
        `Read the skill instructions and ${pack}, check repository status.`,
      ),
    ).toEqual([pack]);
    expect(extractArtifactPathCandidates(`Read \`${pack}\` first.`)).toEqual([pack]);
    expect(
      extractArtifactPathCandidates("Open ~/Library/Mobile Documents/My Notes/plan.md now."),
    ).toEqual(["~/Library/Mobile Documents/My Notes/plan.md"]);
  });

  it("does not join separate paths across words, punctuation, or complete file names", () => {
    expect(extractArtifactPathCandidates("Compare /tmp/out and docs/a.md")).toEqual(["docs/a.md"]);
    expect(extractArtifactPathCandidates("Read /tmp/out, docs/a.md")).toEqual(["docs/a.md"]);
    expect(extractArtifactPathCandidates("Diff /tmp/a.md docs/b.md")).toEqual([
      "/tmp/a.md",
      "docs/b.md",
    ]);
  });
});

describe("step-contract token classification", () => {
  it("flags CLI snippets as commands", () => {
    expect(isLikelyCommandSnippet("python3 -m http.server")).toBe(true);
    expect(isLikelyCommandSnippet("py -m http.server")).toBe(true);
    expect(isLikelyCommandSnippet("py tools/check.py")).toBe(true);
    expect(isLikelyCommandSnippet("py/report.md")).toBe(false);
    expect(isLikelyCommandSnippet("npm run build")).toBe(true);
  });

  it("recognizes source file paths as artifact-like tokens", () => {
    expect(isArtifactPathLikeToken("scripts/main.js")).toBe(true);
    expect(isArtifactPathLikeToken("index.html")).toBe(true);
    expect(isArtifactPathLikeToken("python3 -m http.server")).toBe(false);
  });
});

describe("requestAsksForWorkspaceChange", () => {
  it.each([
    "Summarize the README. Keep it short.",
    "Review index.ts",
    "Tell me what's in README.md. Don't change anything.",
    "Check that there is no source document to edit.",
  ])("reads %j as a question", (request) => {
    expect(requestAsksForWorkspaceChange(request)).toBe(false);
  });

  it("retains a separate write request after a negated edit target", () => {
    expect(
      requestAsksForWorkspaceChange("There is no source document to edit; create report.md."),
    ).toBe(true);
  });

  it.each([
    "Fix the parser",
    "Clean up notes.txt",
    "Translate README.md into French",
    "Make data.csv sorted by count",
    "Update the README with install steps",
  ])("reads %j as a change request", (request) => {
    expect(requestAsksForWorkspaceChange(request)).toBe(true);
  });
});

describe("step-contract write intent", () => {
  it("keeps a packaging audit read-only when it merely mentions build scripts", () => {
    const description =
      "Audit the current packaging: check git status, read package.json and build scripts if present, and dump the existing code signature.";
    expect(descriptionHasStrongWriteIntent(description)).toBe(false);
    expect(descriptionHasWriteIntent(description)).toBe(false);
  });

  it("does not treat generic make phrasing as write intent without artifact cues", () => {
    expect(
      descriptionHasWriteIntent(
        "Make a recommendation for the rollout approach and explain tradeoffs.",
      ),
    ).toBe(false);
  });

  it("treats lock/define/set style artifact directives as write intent", () => {
    expect(
      descriptionHasWriteIntent(
        "Lock requirements in /tmp/linux/coworkos/requirements.md with distro defaults.",
      ),
    ).toBe(true);
  });

  it("treats passive saved-as artifact phrasing as write intent", () => {
    expect(
      descriptionHasWriteIntent(
        "Synthesize the findings into a report saved as `/tmp/new/ai-agent-trends-2026-03-08.md`.",
      ),
    ).toBe(true);
    expect(
      descriptionHasStrongWriteIntent(
        "Synthesize the findings into a report saved as `/tmp/new/ai-agent-trends-2026-03-08.md`.",
      ),
    ).toBe(true);
  });

  it("does not treat output naming-only phrasing as write intent", () => {
    expect(
      descriptionHasWriteIntent(
        "Set research window and define output file name daily-ai-agent-trends-2026-03-03.md.",
      ),
    ).toBe(false);
  });

  it("does not treat prepare-summary phrasing as strong write intent by itself", () => {
    expect(
      descriptionHasStrongWriteIntent("Prepare final summary document for KARU_Whitepaper.md"),
    ).toBe(false);
  });

  it.each([
    "Investigate the crash in parser.ts and patch it",
    "Check the config and correct the port number",
    "Look into the flaky test and stabilize it",
    "Analyze the slow query and optimize it",
    "Inspect the migration and change the column type",
    "Review the CSS and adjust the spacing",
    "Convert it to TypeScript",
    "Resolve the merge conflicts in app.ts",
    "Bump the version and upgrade the lockfile",
    "Repair the broken symlink and migrate the config",
  ])("treats remediation verbs as write intent: %s", (description) => {
    expect(descriptionHasStrongWriteIntent(description)).toBe(true);
  });

  it.each([
    "Review the change log for the release",
    "Check whether the totals are correct",
    "Resolve the hostname for the staging server",
    "Summarize what changed in the last release",
  ])("does not treat noun/adjective uses as write intent: %s", (description) => {
    expect(descriptionHasStrongWriteIntent(description)).toBe(false);
  });

  it("recognizes checklist/report phrasing cues for verification-mode policy decisions", () => {
    expect(
      descriptionHasChecklistReportCue(
        "Verification step: run final editorial checklist in newsletter/weekly/YYYY-WW/final-checklist.md",
      ),
    ).toBe(true);
  });
});

describe("step-contract read-only inspection steps", () => {
  it.each([
    // Live 2026-10-19 (task e17e79b3): "implement" is a folder name inside the path.
    "Read the skill instructions and /Users/alex/Library/Application Support/cowork-os/extensions/unity/skills/implement-in-app-purchases/references/pre-check.md, check repository status, and scan existing purchasing integrations to resolve the required implementation route before reading other references or changing files.",
    // Live 2026-10-19 (task 34ca9a3e): "save" is a list noun; the overwrite is negated.
    "Inspect Git status, ProjectSettings/ProjectVersion.txt, Packages/manifest.json, and existing purchase, wallet, save, UI, and test code under Assets to identify the Unity version and integration points without overwriting uncommitted changes.",
    "Review scripts/update-version.sh and src/build/config.ts to understand the release flow.",
    "Inspect the supplied fields: item names Venue, Catering, Materials, and Credit; EUR amounts 900, 450, 125, and -50; and budget cap 2000. Confirm that this is a new workbook with no source document to modify, and check whether workshop-budget.xlsx already exists in the session workspace before writing.",
    "Check that there are no existing files to edit before writing the report.",
  ])("treats %s as read-only", (description) => {
    expect(isReadOnlyInspectionStep(description)).toBe(true);
  });

  it.each([
    "Inspect ProjectSettings/ProjectVersion.txt and update Packages/manifest.json to add com.unity.purchasing.",
    "Read config.json, then fix the failing test in src/a.test.ts.",
    "Review the notes, edit, and save notes.md.",
    "Inspect the purchase code and save the findings to notes/iap-scan.md.",
    "Review the draft; findings saved to review.md.",
    "Check the project and scaffold a new widget.",
    "Inspect the workspace; there is no source document to modify, but update notes.md with the findings.",
    "Check the existing document to modify and then edit notes.md.",
    // A prohibition is a guardrail, not an inspection cue.
    "Wait 55 seconds and only then overwrite `qa-cancel-mid-shell.txt` with the marker. Do not create or modify the file before the wait.",
  ])("keeps write intent in %s", (description) => {
    expect(isReadOnlyInspectionStep(description)).toBe(false);
  });

  it("does not read write verbs out of file paths", () => {
    expect(descriptionHasStrongWriteIntent("Read skills/implement-in-app-purchases/SKILL.md")).toBe(
      false,
    );
    expect(descriptionHasStrongWriteIntent("Implement skills/iap/SKILL.md")).toBe(true);
  });
});

describe("step-contract read-only intent", () => {
  it("keeps report scope discovery read-only when update is a noun", () => {
    const description =
      "Establish the report scope from the retrieved issues, grouping by project where project fields are available. Retrieve remaining pages where supported, and identify missing fields or inaccessible records that limit the update.";
    expect(descriptionHasWriteIntent(description)).toBe(false);
    expect(descriptionHasReadOnlyIntent(description)).toBe(true);
  });
  it.each([
    "Establish the report scope and write project-update.md",
    "Define the project scope in scope.md",
    "Update the report with the latest issues",
    "Write the update to project-update.md",
  ])("retains write requirements for %s", (description) => {
    expect(descriptionHasWriteIntent(description)).toBe(true);
  });
  it("treats remote source fetch steps that mention README.md as read-only discovery", () => {
    const description =
      'Search for "Hermes Agent" and "OpenClaw" to pin down the exact GitHub repositories. Fetch their `README.md` and stats pages.';

    expect(descriptionHasReadOnlyIntent(description)).toBe(true);
    expect(descriptionHasDiscoveryIntent(description)).toBe(true);
    expect(descriptionHasWriteIntent(description)).toBe(false);
    expect(extractArtifactPathCandidates(description)).toEqual(["README.md"]);
  });

  it("treats an exclusion-only filename mention as a protective constraint", () => {
    const description =
      "Explicitly exclude onboarding-checklist.md and all paths outside the workspace from consideration.";

    expect(descriptionHasProtectiveConstraintIntent(description)).toBe(true);
    expect(descriptionHasReadOnlyIntent(description)).toBe(true);
    expect(descriptionHasWriteIntent(description)).toBe(false);
  });

  it("preserves mutation intent when a write step also contains a protective constraint", () => {
    const description =
      "Rename each inbox file, but do not touch onboarding-checklist.md or anything outside the workspace.";

    expect(descriptionHasProtectiveConstraintIntent(description)).toBe(true);
    expect(descriptionHasReadOnlyIntent(description)).toBe(true);
    expect(descriptionHasWriteIntent(description)).toBe(true);
  });

  it("recognizes a standalone coordinated file-operation prohibition as a guardrail", () => {
    const description =
      "Do not create, modify, move, delete, or access any other file or directory.";

    expect(descriptionHasProtectiveConstraintIntent(description)).toBe(true);
    expect(isReadOnlyConstraintOnlyStep(description)).toBe(true);
  });

  it("keeps steps that pair a prohibition with real work", () => {
    for (const description of [
      "Do not modify any other files; update the version field in package.json.",
      "Don't touch other files, just fix the failing test",
      "Never delete files; append today's entry to notes.md",
    ]) {
      expect(isReadOnlyConstraintOnlyStep(description)).toBe(false);
    }
    expect(
      descriptionHasProtectiveConstraintIntent(
        "Summarize revenue by region from sales.csv; do not access the internet.",
      ),
    ).toBe(false);
  });

  it("keeps a positive deliverable step that also protects source files", () => {
    const description =
      "Do not modify the source CSV; create a separate summary report in the workspace.";

    expect(isReadOnlyConstraintOnlyStep(description)).toBe(false);
  });
});
