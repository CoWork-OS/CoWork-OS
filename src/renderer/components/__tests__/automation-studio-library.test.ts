import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { translate } from "../../i18n/catalog";
import { libraryRunStateLabel } from "../AutomationStudioPanel";

const styles = readFileSync(
  fileURLToPath(new URL("../automation-studio.css", import.meta.url)),
  "utf8",
);
const studioSource = readFileSync(
  fileURLToPath(new URL("../AutomationStudioPanel.tsx", import.meta.url)),
  "utf8",
);

describe("Automation Library", () => {
  it("labels a row's latest run in sentence case", () => {
    // libraryRunStateLabel defaults to English; expectations come from the catalog.
    const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
    const noRecentRun = translate("en", "settings.automationStudio.runStateNoRecentRun");
    expect(libraryRunStateLabel(undefined)).toBe(noRecentRun);
    expect(libraryRunStateLabel("")).toBe(noRecentRun);
    expect(libraryRunStateLabel("completed")).toBe(
      capitalize(translate("en", "settings.automationStudio.status.completed")),
    );
    expect(libraryRunStateLabel("waiting_for_approval")).toBe(
      capitalize(translate("en", "settings.automationStudio.status.waitingForApproval")),
    );
    // CSS no longer capitalizes every word ("No Recent Run").
    expect(styles).not.toMatch(/\.studio-run-state\s*\{[^}]*text-transform:\s*capitalize/s);
  });

  it("pluralizes the summary counts", () => {
    // The panel resolves the count words through the catalog; pin the call sites.
    expect(studioSource).toContain('"settings.automationStudio.automationsCount.one"');
    expect(studioSource).toContain('"settings.automationStudio.automationsCount.many"');
    expect(studioSource).toContain("automationsCountLabel(libraryItems.length, t)");
    expect(studioSource).toContain('t("settings.automationStudio.withTriggersOn")');
    expect(translate("en", "settings.automationStudio.automationsCount.one")).toBe("automation");
    expect(translate("en", "settings.automationStudio.automationsCount.many")).toBe("automations");
    expect(translate("en", "settings.automationStudio.withTriggersOn")).toBe("with triggers on");
    expect(studioSource).not.toContain("<span>automations</span>");
    expect(studioSource).not.toContain("<span>triggers on</span>");
  });

  it("styles the search as a field with the scope hint under it", () => {
    expect(studioSource).toContain('className="studio-library-search-field"');
    expect(studioSource).toContain('aria-describedby="studio-library-search-hint"');
    expect(styles).toMatch(/\.studio-library-search\s*\{[^}]*display:\s*grid/s);
    expect(styles).toMatch(
      /\.studio-library-search-field\s*\{[^}]*border:\s*1px solid var\(--studio-line\);[^}]*background:\s*var\(--color-bg-input\)/s,
    );
    expect(styles).toMatch(
      /\.studio-library-search > span\s*\{[^}]*color:\s*var\(--color-text-muted\)/s,
    );
  });

  it("never lets the list force the page wider than the main column", () => {
    expect(styles).toMatch(
      /\.studio-flow-row\s*\{[^}]*grid-template-columns:\s*auto minmax\(0, 1fr\) 90px 130px 90px;/s,
    );
    expect(styles).toMatch(/\.studio-flow-list\s*\{[^}]*min-width:\s*0;/s);
    expect(styles).toMatch(/\.studio-library-layout\s*\{[^}]*flex-wrap:\s*wrap;/s);
    // A narrow main column (small window, sidebar open) drops the kind and time columns.
    expect(styles).toMatch(
      /@container \(max-width: 760px\)\s*\{\s*\.studio-flow-row\s*\{\s*grid-template-columns:\s*auto minmax\(0, 1fr\) auto;/s,
    );
  });
});
