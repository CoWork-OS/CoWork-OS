import React, { useState, useEffect } from "react";
import { settingsBuiltinToolsCopy } from "../i18n/settings/builtin-tools";
import { settingsCommonCopy } from "../i18n/settings/common";
import { useLanguage } from "../i18n/useLanguage";
import { AlwaysAllowedAppsList } from "./AlwaysAllowedAppsList";
import {
  FileText,
  Globe,
  Search,
  Monitor,
  Wrench,
  Terminal,
  Image,
  ChevronDown,
  Code,
  ArrowDownToLine,
  MousePointer2,
  History,
} from "lucide-react";
import {
  RUN_COMMAND_RM_AUTO_APPROVE_KEY,
  VISUAL_ANALYSIS_AUTO_APPROVE_KEY,
  withSafeCommandAutoApprove,
  withVisualAnalysisAutoApprove,
} from "../../shared/command-auto-approve";

interface ToolCategoryConfig {
  enabled: boolean;
  priority: "high" | "normal" | "low";
  description?: string;
}

interface BuiltinToolsSettingsData {
  categories: {
    code: ToolCategoryConfig;
    webfetch: ToolCategoryConfig;
    browser: ToolCategoryConfig;
    search: ToolCategoryConfig;
    system: ToolCategoryConfig;
    file: ToolCategoryConfig;
    skill: ToolCategoryConfig;
    shell: ToolCategoryConfig;
    image: ToolCategoryConfig;
    chronicle: ToolCategoryConfig;
    computer_use: ToolCategoryConfig;
  };
  toolOverrides: Record<string, { enabled: boolean; priority?: "high" | "normal" | "low" }>;
  toolTimeouts: Record<string, number>;
  toolAutoApprove: Record<string, boolean>;
  runCommandApprovalMode: "per_command" | "single_bundle";
  codexRuntimeMode: "native" | "acpx";
  computerUseAutomation: {
    browserAutomationMode: "background" | "visible" | "ask";
    nativeComputerUseMode: "background" | "ask_visible" | "visible";
  };
  version: string;
}

type CategoryKey = keyof BuiltinToolsSettingsData["categories"];

const IC = { size: 18, strokeWidth: 1.5 } as const;
const CATEGORY_ICONS: Record<CategoryKey, React.ReactNode> = {
  code: <Code {...IC} />,
  webfetch: <ArrowDownToLine {...IC} />,
  file: <FileText {...IC} />,
  browser: <Globe {...IC} />,
  search: <Search {...IC} />,
  system: <Monitor {...IC} />,
  skill: <Wrench {...IC} />,
  shell: <Terminal {...IC} />,
  image: <Image {...IC} />,
  chronicle: <History {...IC} />,
  computer_use: <MousePointer2 {...IC} />,
};

/** Stable order for settings UI (matches backend category keys). */
const CATEGORY_ORDER: CategoryKey[] = [
  "code",
  "webfetch",
  "browser",
  "search",
  "system",
  "file",
  "skill",
  "shell",
  "image",
  "chronicle",
  "computer_use",
];

const PRIORITY_OPTIONS: Array<"high" | "normal" | "low"> = ["high", "normal", "low"];

export function BuiltinToolsSettings() {
  const language = useLanguage();
  const copy = settingsBuiltinToolsCopy[language];
  const commonCopy = settingsCommonCopy[language];
  const [settings, setSettings] = useState<BuiltinToolsSettingsData | null>(null);
  const [categories, setCategories] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      setLoading(true);
      const [loadedSettings, loadedCategories] = await Promise.all([
        window.electronAPI.getBuiltinToolsSettings(),
        window.electronAPI.getBuiltinToolsCategories(),
      ]);
      const mergedCategories = {
        ...loadedSettings.categories,
      } as BuiltinToolsSettingsData["categories"];
      for (const key of CATEGORY_ORDER) {
        if (!mergedCategories[key]) {
          mergedCategories[key] = {
            enabled: true,
            priority: key === "code" || key === "webfetch" ? "high" : "normal",
            description: copy.categories[key].description,
          };
        }
      }
      setSettings({
        ...loadedSettings,
        categories: mergedCategories,
        computerUseAutomation: {
          browserAutomationMode:
            loadedSettings.computerUseAutomation?.browserAutomationMode || "background",
          nativeComputerUseMode:
            loadedSettings.computerUseAutomation?.nativeComputerUseMode === "background_first"
              ? "background"
              : loadedSettings.computerUseAutomation?.nativeComputerUseMode || "background",
        },
      });
      setCategories(loadedCategories);
    } catch (error) {
      console.error("Failed to load built-in tools settings:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleCategoryToggle = async (category: CategoryKey, enabled: boolean) => {
    if (!settings) return;

    const newSettings = {
      ...settings,
      categories: {
        ...settings.categories,
        [category]: {
          ...settings.categories[category],
          enabled,
        },
      },
    };

    setSettings(newSettings);

    try {
      setSaving(true);
      await window.electronAPI.saveBuiltinToolsSettings(newSettings);
    } catch (error) {
      console.error("Failed to save settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleCategoryPriority = async (
    category: CategoryKey,
    priority: "high" | "normal" | "low",
  ) => {
    if (!settings) return;

    const newSettings = {
      ...settings,
      categories: {
        ...settings.categories,
        [category]: {
          ...settings.categories[category],
          priority,
        },
      },
    };

    setSettings(newSettings);

    try {
      setSaving(true);
      await window.electronAPI.saveBuiltinToolsSettings(newSettings);
    } catch (error) {
      console.error("Failed to save settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleToolAutoApprove = async (toolAutoApprove: Record<string, boolean>) => {
    if (!settings) return;

    const newSettings = { ...settings, toolAutoApprove };

    setSettings(newSettings);

    try {
      setSaving(true);
      await window.electronAPI.saveBuiltinToolsSettings(newSettings);
    } catch (error) {
      console.error("Failed to save settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleRunCommandApprovalMode = async (mode: "per_command" | "single_bundle") => {
    if (!settings) return;

    const newSettings = {
      ...settings,
      runCommandApprovalMode: mode,
    };

    setSettings(newSettings);

    try {
      setSaving(true);
      await window.electronAPI.saveBuiltinToolsSettings(newSettings);
    } catch (error) {
      console.error("Failed to save settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleRunCommandTimeout = async (value: string) => {
    if (!settings) return;

    const parsed = Number(value);
    const nextTimeouts = { ...settings.toolTimeouts };

    if (!value || !Number.isFinite(parsed) || parsed <= 0) {
      delete nextTimeouts.run_command;
    } else {
      nextTimeouts.run_command = Math.round(parsed);
    }

    const newSettings = {
      ...settings,
      toolTimeouts: nextTimeouts,
    };

    setSettings(newSettings);

    try {
      setSaving(true);
      await window.electronAPI.saveBuiltinToolsSettings(newSettings);
    } catch (error) {
      console.error("Failed to save settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleCodexRuntimeMode = async (mode: "native" | "acpx") => {
    if (!settings) return;

    const newSettings = {
      ...settings,
      codexRuntimeMode: mode,
    };

    setSettings(newSettings);

    try {
      setSaving(true);
      await window.electronAPI.saveBuiltinToolsSettings(newSettings);
    } catch (error) {
      console.error("Failed to save settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleBrowserAutomationMode = async (mode: "background" | "visible" | "ask") => {
    if (!settings) return;

    const newSettings = {
      ...settings,
      computerUseAutomation: {
        ...settings.computerUseAutomation,
        browserAutomationMode: mode,
      },
    };

    setSettings(newSettings);

    try {
      setSaving(true);
      await window.electronAPI.saveBuiltinToolsSettings(newSettings);
    } catch (error) {
      console.error("Failed to save settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleNativeComputerUseMode = async (mode: "background" | "ask_visible" | "visible") => {
    if (!settings) return;

    const newSettings = {
      ...settings,
      computerUseAutomation: {
        ...settings.computerUseAutomation,
        nativeComputerUseMode: mode,
      },
    };

    setSettings(newSettings);

    try {
      setSaving(true);
      await window.electronAPI.saveBuiltinToolsSettings(newSettings);
    } catch (error) {
      console.error("Failed to save settings:", error);
    } finally {
      setSaving(false);
    }
  };

  const handleToolToggle = async (tool: string, enabled: boolean) => {
    if (!settings) return;

    const newSettings = {
      ...settings,
      toolOverrides: {
        ...settings.toolOverrides,
        [tool]: {
          ...settings.toolOverrides?.[tool],
          enabled,
        },
      },
    };

    setSettings(newSettings);

    try {
      setSaving(true);
      await window.electronAPI.saveBuiltinToolsSettings(newSettings);
    } catch (error) {
      console.error("Failed to save settings:", error);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="settings-loading">{commonCopy.loading}</div>;
  }

  if (!settings) {
    return <div className="settings-error">{copy.loadFailed}</div>;
  }

  return (
    <div className="builtin-tools-settings">
      <div className="settings-section">
        <h3>{copy.heading}</h3>
        <p className="settings-description">{copy.intro}</p>
      </div>

      <div className="builtin-tools-categories">
        {CATEGORY_ORDER.map((category) => {
          const labels = copy.categories[category];
          const config = settings.categories[category];
          const tools = categories[category] || [];
          const runCommandAutoApprove =
            category === "shell" ? Boolean(settings.toolAutoApprove?.run_command) : false;
          const runCommandApprovalMode =
            category === "shell" ? settings.runCommandApprovalMode : "per_command";
          const runCommandTimeout =
            category === "shell" ? (settings.toolTimeouts?.run_command ?? "") : "";
          const browserAutomationMode =
            settings.computerUseAutomation?.browserAutomationMode || "background";
          const nativeComputerUseMode =
            settings.computerUseAutomation?.nativeComputerUseMode || "background";

          return (
            <div
              key={category}
              className={`builtin-tool-category ${!config.enabled ? "disabled" : ""}`}
            >
              <div className="builtin-tool-category-header">
                <div className="builtin-tool-category-info">
                  <div className="builtin-tool-category-icon">{CATEGORY_ICONS[category]}</div>
                  <div className="builtin-tool-category-text">
                    <div className="builtin-tool-category-name">{labels.name}</div>
                    <div className="builtin-tool-category-desc">{labels.description}</div>
                  </div>
                </div>

                <div className="builtin-tool-category-controls">
                  <select
                    className="builtin-tool-priority-select"
                    value={config.priority}
                    onChange={(e) =>
                      handleCategoryPriority(category, e.target.value as "high" | "normal" | "low")
                    }
                    disabled={!config.enabled}
                    title={copy.toolPriority}
                    aria-label={copy.toolPriorityLabel(labels.name)}
                  >
                    {PRIORITY_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {copy.priority[opt]}
                      </option>
                    ))}
                  </select>

                  <label className="builtin-tool-toggle">
                    <input
                      type="checkbox"
                      aria-label={copy.enableTool(labels.name)}
                      checked={config.enabled}
                      onChange={(e) => handleCategoryToggle(category, e.target.checked)}
                    />
                    <span className="builtin-tool-toggle-slider"></span>
                  </label>

                  <button
                    className="builtin-tool-expand-btn"
                    onClick={() =>
                      setExpandedCategory(expandedCategory === category ? null : category)
                    }
                    aria-label={
                      expandedCategory === category
                        ? copy.hideTools(labels.name)
                        : copy.showTools(labels.name)
                    }
                    aria-expanded={expandedCategory === category}
                    title={
                      expandedCategory === category ? copy.hideToolsTitle : copy.showToolsTitle
                    }
                  >
                    <ChevronDown
                      size={16}
                      strokeWidth={2}
                      style={{
                        transform: expandedCategory === category ? "rotate(180deg)" : "none",
                        transition: "transform 200ms var(--ease-out)",
                      }}
                    />
                  </button>
                </div>
              </div>

              {category === "shell" && expandedCategory === category && (
                <div className="builtin-tool-advanced">
                  <div className="builtin-tool-advanced-row">
                    <div className="builtin-tool-advanced-text">
                      <div className="builtin-tool-advanced-label">{copy.approvalMode}</div>
                      <div className="builtin-tool-advanced-hint">{copy.approvalModeHint}</div>
                    </div>
                    <select
                      className="builtin-tool-mode-select"
                      aria-label={copy.shellApprovalModeLabel}
                      value={runCommandApprovalMode}
                      onChange={(e) =>
                        handleRunCommandApprovalMode(
                          e.target.value as "per_command" | "single_bundle",
                        )
                      }
                      disabled={!config.enabled}
                    >
                      <option value="per_command">{copy.perCommand}</option>
                      <option value="single_bundle">{copy.singleBundle}</option>
                    </select>
                  </div>

                  <div className="builtin-tool-advanced-row">
                    <div className="builtin-tool-advanced-text">
                      <div className="builtin-tool-advanced-label">{copy.codexRuntime}</div>
                      <div className="builtin-tool-advanced-hint">{copy.codexRuntimeHint}</div>
                    </div>
                    <select
                      className="builtin-tool-mode-select"
                      aria-label={copy.codexRuntime}
                      value={settings.codexRuntimeMode}
                      onChange={(e) => handleCodexRuntimeMode(e.target.value as "native" | "acpx")}
                      disabled={!config.enabled}
                    >
                      <option value="native">{copy.native}</option>
                      <option value="acpx">{copy.acpViaAcpx}</option>
                    </select>
                  </div>

                  <div className="builtin-tool-advanced-row">
                    <div className="builtin-tool-advanced-text">
                      <div className="builtin-tool-advanced-label">
                        {copy.autoApproveSafeCommands}
                      </div>
                      <div className="builtin-tool-advanced-hint">
                        {copy.autoApproveSafeCommandsHint}
                        {runCommandAutoApprove &&
                          settings.toolAutoApprove?.[RUN_COMMAND_RM_AUTO_APPROVE_KEY] &&
                          " The cowork CLI also turned this on for rm. Switching it off stops both."}
                      </div>
                    </div>
                    <label className="builtin-tool-toggle">
                      <input
                        type="checkbox"
                        aria-label={copy.autoApproveSafeCommands}
                        checked={runCommandAutoApprove}
                        onChange={(e) =>
                          handleToolAutoApprove(
                            withSafeCommandAutoApprove(settings.toolAutoApprove, e.target.checked),
                          )
                        }
                        disabled={!config.enabled}
                      />
                      <span className="builtin-tool-toggle-slider"></span>
                    </label>
                  </div>

                  <div className="builtin-tool-advanced-row">
                    <div className="builtin-tool-advanced-text">
                      <div className="builtin-tool-advanced-label">
                        Look at pictures and PDF pages without asking
                      </div>
                      <div className="builtin-tool-advanced-hint">
                        Applies in every workspace. Each one is sent to your model provider. Files
                        outside the workspace can still ask first.
                      </div>
                    </div>
                    <label className="builtin-tool-toggle">
                      <input
                        type="checkbox"
                        aria-label="Look at pictures and PDF pages without asking"
                        checked={
                          settings.toolAutoApprove?.[VISUAL_ANALYSIS_AUTO_APPROVE_KEY] === true
                        }
                        onChange={(e) =>
                          handleToolAutoApprove(
                            withVisualAnalysisAutoApprove(
                              settings.toolAutoApprove,
                              e.target.checked,
                            ),
                          )
                        }
                      />
                      <span className="builtin-tool-toggle-slider"></span>
                    </label>
                  </div>

                  <div className="builtin-tool-advanced-row">
                    <div className="builtin-tool-advanced-text">
                      <div className="builtin-tool-advanced-label">{copy.runCommandTimeout}</div>
                      <div className="builtin-tool-advanced-hint">{copy.runCommandTimeoutHint}</div>
                    </div>
                    <input
                      className="builtin-tool-timeout-input"
                      type="number"
                      aria-label={copy.runCommandTimeout}
                      min={1000}
                      step={1000}
                      value={runCommandTimeout}
                      onChange={(e) => handleRunCommandTimeout(e.target.value)}
                      disabled={!config.enabled}
                      placeholder="30000"
                    />
                  </div>
                </div>
              )}

              {category === "computer_use" && expandedCategory === category && (
                <div className="builtin-tool-advanced">
                  <div className="builtin-tool-advanced-row">
                    <div className="builtin-tool-advanced-text">
                      <div className="builtin-tool-advanced-label">{copy.browserAutomation}</div>
                      <div className="builtin-tool-advanced-hint">{copy.browserAutomationHint}</div>
                    </div>
                    <select
                      className="builtin-tool-mode-select"
                      aria-label={copy.browserAutomation}
                      value={browserAutomationMode}
                      onChange={(e) =>
                        handleBrowserAutomationMode(
                          e.target.value as "background" | "visible" | "ask",
                        )
                      }
                      disabled={!config.enabled}
                    >
                      <option value="background">{copy.backgroundRecommended}</option>
                      <option value="visible">{copy.visibleWorkbench}</option>
                      <option value="ask">{copy.ask}</option>
                    </select>
                  </div>

                  <div className="builtin-tool-advanced-row">
                    <div className="builtin-tool-advanced-text">
                      <div className="builtin-tool-advanced-label">{copy.nativeDesktopControl}</div>
                      <div className="builtin-tool-advanced-hint">
                        {copy.nativeDesktopControlHint}
                      </div>
                    </div>
                    <select
                      className="builtin-tool-mode-select"
                      aria-label={copy.nativeDesktopControl}
                      value={nativeComputerUseMode}
                      onChange={(e) =>
                        handleNativeComputerUseMode(
                          e.target.value as "background" | "ask_visible" | "visible",
                        )
                      }
                      disabled={!config.enabled}
                    >
                      <option value="background">{copy.backgroundOnlyRecommended}</option>
                      <option value="ask_visible">{copy.askBeforeVisible}</option>
                      <option value="visible">{copy.visibleControl}</option>
                    </select>
                  </div>

                  <AlwaysAllowedAppsList disabled={!config.enabled} />
                </div>
              )}

              {expandedCategory === category && tools.length > 0 && (
                <div className="builtin-tool-list">
                  {tools.map((tool) => {
                    const toolOverride = settings.toolOverrides?.[tool];
                    const toolEnabled = toolOverride ? toolOverride.enabled : config.enabled;

                    return (
                      <div key={tool} className="builtin-tool-item">
                        <code>{tool}</code>
                        <label className="builtin-tool-toggle">
                          <input
                            type="checkbox"
                            aria-label={copy.enableTool(tool)}
                            checked={toolEnabled}
                            onChange={(e) => handleToolToggle(tool, e.target.checked)}
                            disabled={!config.enabled || saving}
                          />
                          <span className="builtin-tool-toggle-slider"></span>
                        </label>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="settings-section">
        <h3>{copy.aboutToolPriority}</h3>
        <p className="settings-description">{copy.aboutToolPriorityIntro}</p>
        <ul className="settings-list">
          <li>
            <strong>{copy.priority.high}:</strong> {copy.priorityHighDetail}
          </li>
          <li>
            <strong>{copy.priority.normal}:</strong> {copy.priorityNormalDetail}
          </li>
          <li>
            <strong>{copy.priority.low}:</strong> {copy.priorityLowDetail}
          </li>
        </ul>
        <p className="settings-hint">{copy.aboutToolPriorityExample}</p>
      </div>

      {saving && <div className="builtin-tools-saving">{commonCopy.saving}</div>}
    </div>
  );
}
