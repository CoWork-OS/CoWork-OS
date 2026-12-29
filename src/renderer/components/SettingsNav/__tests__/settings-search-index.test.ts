import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { findSettingsPage, settingsTargetKey, type SettingsTarget } from "../settings-pages";
import { SETTINGS_SEARCH_INDEX, type SettingsSearchEntry } from "../settings-search-index";

const COMPONENTS = path.resolve(__dirname, "../..");

/**
 * The files whose text each place in Settings shows, relative to src/renderer/components.
 * `Settings.tsx#<code>` is only the part of that file that starts with the given code: one
 * render function, or one case that adds its own section headings.
 */
const SOURCES: Record<string, readonly string[]> = {
  general: ["GeneralSettings.tsx", "TodayPrepSetting.tsx", "TraySettings.tsx"],
  appearance: ["AppearanceSettings.tsx", "TypographySettings.tsx"],
  notifications: ["TraySettings.tsx"],
  shortcuts: ["ShortcutSettings.tsx", "TraySettings.tsx"],
  voice: ["VoiceSettings.tsx", "VoiceSettings/LiveSessionSettings.tsx"],
  "aimodels:llm": ["Settings.tsx#const renderLLMPanel =", "UsageLimit/UsageLimitSetting.tsx"],
  "aimodels:claude": ["ClaudeCodeSettings.tsx"],
  "aimodels:agents": ["ConnectedAgentsSettings.tsx", "AgentRegistry.tsx"],
  "aimodels:image": ["Settings.tsx#const renderImagePanel ="],
  "aimodels:video": ["Settings.tsx#const renderVideoPanel ="],
  "aimodels:search": ["SearchSettings.tsx"],
  jev: ["Settings.tsx#const renderJevSettingsSection ="],
  personality: [
    "PersonalitySettings.tsx",
    "personality/PersonalityIdentityTab.tsx",
    "personality/PersonalityTraitsTab.tsx",
    "personality/PersonalityInstructionsTab.tsx",
    "personality/PersonalityStyleTab.tsx",
    "personality/PersonalityAdvancedTab.tsx",
    "taste/TasteEditor.tsx",
  ],
  memory: [
    "MemoryHubSettings.tsx",
    "memory/MemorySettingsTab.tsx",
    "memory/MemoryImportSection.tsx",
    "memory/WorkspaceKitPanel.tsx",
    "memory/GameBriefRow.tsx",
  ],
  "integrations:connectors": [
    "ConnectorsSettings.tsx",
    "ConnectorWritePause.tsx",
    "ManagedAccountsPanel.tsx",
    "native-integration-catalog.ts",
  ],
  mcp: ["MCPSettings.tsx"],
  "skills:custom": ["SkillsSettings.tsx"],
  "skills:store": ["SkillHubBrowser.tsx"],
  tools: [
    "BuiltinToolsSettings.tsx",
    "AlwaysAllowedAppsList.tsx",
    "ChronicleSettings.tsx",
    "ChronicleTimeline.tsx",
    "ComputerUseSettings.tsx",
    "AndroidPhoneSettings.tsx",
    "CuaSpaceSettings.tsx",
  ],
  extensions: ["ExtensionsSettings.tsx"],
  browser: [
    "BrowserSettingsPanel.tsx",
    "DeclaredAgentSettings.tsx",
    "BrowserAgentSites/AgentSiteRulesEditor.tsx",
    "CamofoxSettings.tsx",
    "BrowserImportPanel.tsx",
  ],
  "integrations:identity": ["ContactIdentitySettings.tsx"],
  "automations:routines": ["RoutineSettingsPanel.tsx"],
  "automations:scheduled": ["ScheduledTasksSettings.tsx"],
  "automations:triggers": ["EventTriggersPanel.tsx", "EventGate/EventGateSettings.tsx"],
  "automations:hooks": ["HooksSettings.tsx"],
  "automations:queue": ["QueueSettings.tsx", "WatchdogSettingsSection.tsx"],
  "automations:subconscious": ["SubconsciousSettingsPanel.tsx"],
  system: [
    'Settings.tsx#case "system":',
    "PermissionSettingsPanel.tsx",
    "RecurringApprovalsSettings.tsx",
  ],
  guardrails: ["Settings.tsx#const securityForms =", "GuardrailSettings.tsx"],
  secrets: ["SecretsSettings/SecretsSettingsPanel.tsx", "PasswordManagersSettings.tsx"],
  policies: ["AdminPoliciesPanel.tsx", "AgentSecurityPanel.tsx"],
  "access:controlplane": ["ControlPlaneSettings.tsx"],
  "access:webaccess": ["WebAccessSettingsPanel.tsx"],
  "integrations:git": ["WorktreeSettings.tsx"],
  "integrations:gpu": ["GpuMachineSettings.tsx"],
  storage: [
    "StorageSettings/StorageSettingsPanel.tsx",
    "SessionCleanup/SessionCleanupSection.tsx",
    "../../shared/storage-usage.ts",
  ],
  profiles: ["ProfileSettings.tsx"],
  insights: ["UsageInsightsPanel.tsx"],
  pulse: ["PulseSettingsPanel.tsx"],
  updates: ["UpdateSettings.tsx"],
};

/** Titles in our own words, where the page's label is unclear away from the page. */
const OWN_TITLES = new Set([
  "Volume",
  "Speech Rate",
  "Voice language",
  "Turn on Claude Code",
  "Image fallback provider",
  "Video fallback provider",
  "Fallback search provider",
  "Import and export personality",
  "Import memory",
  "Command timeout",
  "Routine triggers",
  "Routine approval policy",
]);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const sourceCache = new Map<string, string>();
function readSource(source: string): string {
  const cached = sourceCache.get(source);
  if (cached !== undefined) return cached;
  const [file, start] = source.split("#");
  let text = fs.readFileSync(path.join(COMPONENTS, file), "utf8");
  if (start) {
    const from = text.indexOf(start);
    if (from < 0) throw new Error(`${file} has no "${start}": update SOURCES in this test`);
    // It ends where the next statement of the component, or the next case, begins.
    const length = text
      .slice(from + 1)
      .search(/\n {2}(?:const|return|if) ?|\n {6}(?:case |default:)/);
    text = length < 0 ? text.slice(from) : text.slice(from, from + 1 + length);
  }
  text = text
    .replace(/&(amp|lt|gt|quot|apos);/g, (_match, name: string) => ENTITIES[name])
    .replace(/\s+/g, " ");
  sourceCache.set(source, text);
  return text;
}

/** Whether the text is one whole piece of JSX text, or a whole string such as a label prop. */
function shows(source: string, text: string): boolean {
  const code = readSource(source);
  return (
    [">", "> ", '{" "} '].some((before) =>
      ["<", " <"].some((after) => code.includes(`${before}${text}${after}`)),
    ) || ['"', "'", "`"].some((quote) => code.includes(`${quote}${text}${quote}`))
  );
}

const sourcesOf = (target: SettingsTarget): readonly string[] =>
  SOURCES[settingsTargetKey(target)] ?? [];
const describeEntry = (entry: SettingsSearchEntry): string =>
  `${settingsTargetKey(entry.target)} "${entry.title}"`;
const searched = (entry: SettingsSearchEntry): string =>
  sourcesOf(entry.target).join(", ") || "no files: add this place to SOURCES in this test";

describe("settings search index", () => {
  it("opens only places that Settings has", () => {
    const lost = SETTINGS_SEARCH_INDEX.filter((entry) => !findSettingsPage(entry.target));
    expect(lost.map(describeEntry)).toEqual([]);
  });

  it("lists each setting of a place once", () => {
    const names = SETTINGS_SEARCH_INDEX.map((entry) => describeEntry(entry).toLowerCase());
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });

  it("does not list a tab again as a setting", () => {
    const repeated = SETTINGS_SEARCH_INDEX.filter(
      (entry) =>
        findSettingsPage(entry.target)?.tab.label.toLowerCase() === entry.title.toLowerCase(),
    );
    expect(repeated.map(describeEntry)).toEqual([]);
  });

  it("keeps keywords in lower case and without repeats", () => {
    const wrong = SETTINGS_SEARCH_INDEX.filter(({ keywords = [] }) =>
      keywords.some(
        (word, index) =>
          !word.trim() || word !== word.toLowerCase() || keywords.indexOf(word) !== index,
      ),
    );
    expect(wrong.map(describeEntry)).toEqual([]);
  });

  it("scrolls to text that is on the page", () => {
    const missing = SETTINGS_SEARCH_INDEX.flatMap((entry) =>
      [entry.innerTab, entry.anchor ?? entry.title]
        .filter((text) => text !== undefined)
        .filter(
          (text) =>
            !sourcesOf(entry.target).some(
              (source) => shows(source, text) || shows(source, `${text}:`),
            ),
        )
        .map((text) => `${describeEntry(entry)}: "${text}" is not a label in ${searched(entry)}`),
    );
    expect(missing).toEqual([]);
  });

  // The page header is drawn above the panel, so its text would be found first.
  it("does not scroll to the name of the page or of one of its tabs", () => {
    const stuck = SETTINGS_SEARCH_INDEX.filter((entry) => {
      const page = findSettingsPage(entry.target)?.page;
      if (!page || page.ownHeader) return false;
      const header = [page.label, ...page.tabs.map((tab) => tab.label)];
      const text = (entry.anchor ?? entry.title).toLowerCase();
      return header.some((label) => label.toLowerCase() === text);
    });
    expect(stuck.map(describeEntry)).toEqual([]);
  });

  it("names a setting as its page does, also when it scrolls to a tab or section", () => {
    const renamed = SETTINGS_SEARCH_INDEX.filter((entry) => {
      if (!entry.anchor || OWN_TITLES.has(entry.title)) return false;
      return !sourcesOf(entry.target).some(
        (source) => shows(source, entry.title) || shows(source, `${entry.title}:`),
      );
    }).map((entry) => `${describeEntry(entry)} is not a label in ${searched(entry)}`);
    expect(renamed).toEqual([]);
  });
});
