import { useState, useEffect, useRef } from "react";
import type { PersonalityConfigV2, PersonaDefinition } from "../../shared/types";
import { PersonalityIdentityTab } from "./personality/PersonalityIdentityTab";
import { PersonalityTraitsTab } from "./personality/PersonalityTraitsTab";
import { PersonalityInstructionsTab } from "./personality/PersonalityInstructionsTab";
import { PersonalityStyleTab } from "./personality/PersonalityStyleTab";
import { PersonalityAdvancedTab } from "./personality/PersonalityAdvancedTab";
import { PersonalityMemoryTab } from "./personality/PersonalityMemoryTab";
import { PersonalityTasteTab } from "./personality/PersonalityTasteTab";
import { useTranslation } from "../i18n/useTranslation";

type TabId =
  | "identity"
  | "memory"
  | "personality"
  | "instructions"
  | "style"
  | "taste"
  | "advanced";

interface PersonalitySettingsProps {
  onSettingsChanged?: () => void;
  /** Opens Settings > Memory ("What CoWork knows"). */
  onOpenMemoryHub?: () => void;
}

export function PersonalitySettings({
  onSettingsChanged,
  onOpenMemoryHub,
}: PersonalitySettingsProps) {
  const [config, setConfig] = useState<PersonalityConfigV2 | null>(null);
  const configRef = useRef<PersonalityConfigV2 | null>(null);
  // The response style as loaded: saves send it so main can tell a style the user changed
  // here from a stale copy of one the adaptive style engine changed meanwhile.
  const loadedStyleRef = useRef<PersonalityConfigV2["style"] | null>(null);
  const saveInFlightRef = useRef(false);
  const saveQueuedRef = useRef(false);
  const reloadAfterSaveRef = useRef(false);
  const [personas, setPersonas] = useState<PersonaDefinition[]>([]);
  const [presets, setPresets] = useState<
    Record<
      string,
      { name: string; description: string; icon: string; traits: Record<string, number> }
    >
  >({});
  const [relationshipStats, setRelationshipStats] = useState<{
    tasksCompleted: number;
    projectsCount: number;
    daysTogether: number;
    nextMilestone: number | null;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("identity");
  const [toast, setToast] = useState<string | null>(null);
  const { t, language } = useTranslation();

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (!window.electronAPI?.onPersonalitySettingsChanged) return;
    const unsub = window.electronAPI.onPersonalitySettingsChanged(() => {
      if (saveInFlightRef.current) {
        reloadAfterSaveRef.current = true;
        return;
      }
      loadData();
      onSettingsChanged?.();
    });
    return unsub;
  }, [onSettingsChanged]);

  const loadData = async () => {
    try {
      setLoading(true);
      const [loadedConfig, loadedPersonas, loadedPresets, stats] = await Promise.all([
        window.electronAPI.getPersonalityConfigV2(),
        window.electronAPI.getPersonaDefinitions?.(),
        window.electronAPI.getPersonalityTraitPresets?.(),
        window.electronAPI.getRelationshipStats?.(),
      ]);
      const nextConfig = loadedConfig as PersonalityConfigV2;
      configRef.current = nextConfig;
      loadedStyleRef.current = nextConfig?.style ? { ...nextConfig.style } : null;
      setConfig(nextConfig);
      setPersonas((loadedPersonas as PersonaDefinition[]) ?? []);
      setPresets(
        (loadedPresets as Record<
          string,
          { name: string; description: string; icon: string; traits: Record<string, number> }
        >) ?? {},
      );
      setRelationshipStats(stats as typeof relationshipStats);
    } catch (err) {
      console.error("Failed to load personality settings:", err);
    } finally {
      setLoading(false);
    }
  };

  const handleUpdate = (updates: Partial<PersonalityConfigV2>) => {
    const current = configRef.current;
    if (!current) return;
    const nextConfig = { ...current, ...updates };
    configRef.current = nextConfig;
    setConfig(nextConfig);
  };

  const handleSave = async () => {
    if (!configRef.current) return;
    if (saveInFlightRef.current) {
      saveQueuedRef.current = true;
      setSaving(true);
      return;
    }

    saveInFlightRef.current = true;
    let saved = false;
    try {
      setSaving(true);
      do {
        saveQueuedRef.current = false;
        const configToSave = configRef.current;
        if (!configToSave) break;
        await window.electronAPI.savePersonalityConfigV2(configToSave, {
          responseStyleBaseline: loadedStyleRef.current,
        });
        // What was saved is the new baseline for the next save from this form.
        loadedStyleRef.current = configToSave.style ? { ...configToSave.style } : null;
        saved = true;
      } while (saveQueuedRef.current);
      if (saved) {
        onSettingsChanged?.();
      }
    } catch (err) {
      console.error("Failed to save personality settings:", err);
    } finally {
      saveInFlightRef.current = false;
      setSaving(false);
      if (reloadAfterSaveRef.current) {
        reloadAfterSaveRef.current = false;
        void loadData();
      }
    }
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2000);
  };

  if (loading || !config) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.personality.loading")}
      </div>
    );
  }

  const tabs: { id: TabId; label: string }[] = [
    { id: "identity", label: t("settings.personality.tabs.identity") },
    { id: "memory", label: t("settings.personality.tabs.memory") },
    { id: "personality", label: t("settings.personality.tabs.personality") },
    { id: "instructions", label: t("settings.personality.tabs.instructions") },
    { id: "style", label: t("settings.personality.tabs.style") },
    { id: "taste", label: t("settings.personality.tabs.taste") },
    { id: "advanced", label: t("settings.personality.tabs.advanced") },
  ];

  return (
    <div className="personality-settings" lang={language}>
      <div className="personality-nav">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`personality-nav-btn ${activeTab === t.id ? "active" : ""}`}
            onClick={() => setActiveTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === "identity" && (
        <PersonalityIdentityTab
          config={config}
          relationshipStats={relationshipStats}
          onUpdate={handleUpdate}
          onSave={handleSave}
          saving={saving}
        />
      )}
      {activeTab === "memory" && <PersonalityMemoryTab onOpenMemoryHub={onOpenMemoryHub} />}
      {activeTab === "personality" && (
        <PersonalityTraitsTab
          config={config}
          presets={presets}
          onUpdate={handleUpdate}
          onSave={handleSave}
          saving={saving}
          onToast={showToast}
        />
      )}
      {activeTab === "instructions" && (
        <PersonalityInstructionsTab
          config={config}
          onUpdate={handleUpdate}
          onSave={handleSave}
          saving={saving}
        />
      )}
      {activeTab === "style" && (
        <PersonalityStyleTab
          config={config}
          personas={personas}
          onUpdate={handleUpdate}
          onSave={handleSave}
          saving={saving}
        />
      )}
      {activeTab === "taste" && <PersonalityTasteTab />}
      {activeTab === "advanced" && (
        <PersonalityAdvancedTab
          config={config}
          onUpdate={handleUpdate}
          onSave={handleSave}
          saving={saving}
        />
      )}

      {toast && <div className="personality-toast">{toast}</div>}

      <div className="settings-tip">
        <h4>{t("settings.personality.chatCommands.heading")}</h4>
        <ul className="command-examples">
          <li>
            <code>{t("settings.personality.chatCommands.friendlyPhrase")}</code> —{" "}
            {t("settings.personality.chatCommands.friendlyAction")}
          </li>
          <li>
            <code>{t("settings.personality.chatCommands.namePhrase")}</code> —{" "}
            {t("settings.personality.chatCommands.nameAction")}
          </li>
          <li>
            <code>{t("settings.personality.chatCommands.myNamePhrase")}</code> —{" "}
            {t("settings.personality.chatCommands.myNameAction")}
          </li>
          <li>
            <code>{t("settings.personality.chatCommands.piratePhrase")}</code> —{" "}
            {t("settings.personality.chatCommands.pirateAction")}
          </li>
        </ul>
      </div>
    </div>
  );
}
