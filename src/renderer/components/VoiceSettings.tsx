import { useState, useEffect, useRef, useCallback } from "react";
import {
  type VoiceSettings as VoiceSettingsType,
  type VoiceProvider,
  type VoiceInputMode,
  type VoiceResponseMode,
  type VoiceState,
  type VoiceCapabilities,
  type ElevenLabsVoice,
  AZURE_OPENAI_VOICES,
  VOICE_LANGUAGES,
  DEFAULT_VOICE_SETTINGS,
} from "../../shared/types";
import { MicrophonePicker } from "./MicrophonePicker/MicrophonePicker";
import {
  OPENAI_SPEECH_MAX_RATE,
  OPENAI_SPEECH_VOICES,
  resolveOpenAISpeechVoice,
} from "../../shared/openai-voices";
import { VOCABULARY_MAX_ENTRIES } from "../../shared/dictation-vocabulary";
import { VocabularyField } from "./VoiceSettings/VocabularyField";
import { LiveSessionSettings } from "./VoiceSettings/LiveSessionSettings";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { getLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";

const OPENAI_VOICE_DESCRIPTION_KEYS: Record<string, CatalogStringKey> = {
  alloy: "settings.voice.openAiVoiceDescriptions.alloy",
  echo: "settings.voice.openAiVoiceDescriptions.echo",
  fable: "settings.voice.openAiVoiceDescriptions.fable",
  onyx: "settings.voice.openAiVoiceDescriptions.onyx",
  nova: "settings.voice.openAiVoiceDescriptions.nova",
  shimmer: "settings.voice.openAiVoiceDescriptions.shimmer",
};

const VOICE_LANGUAGE_NAME_KEYS: Record<string, CatalogStringKey> = {
  "en-US": "settings.voice.voiceLanguageNames.en-US",
  "en-GB": "settings.voice.voiceLanguageNames.en-GB",
  "en-AU": "settings.voice.voiceLanguageNames.en-AU",
  "es-ES": "settings.voice.voiceLanguageNames.es-ES",
  "es-MX": "settings.voice.voiceLanguageNames.es-MX",
  "fr-FR": "settings.voice.voiceLanguageNames.fr-FR",
  "de-DE": "settings.voice.voiceLanguageNames.de-DE",
  "it-IT": "settings.voice.voiceLanguageNames.it-IT",
  "pt-BR": "settings.voice.voiceLanguageNames.pt-BR",
  "ja-JP": "settings.voice.voiceLanguageNames.ja-JP",
  "ko-KR": "settings.voice.voiceLanguageNames.ko-KR",
  "zh-CN": "settings.voice.voiceLanguageNames.zh-CN",
  "tr-TR": "settings.voice.voiceLanguageNames.tr-TR",
};

// Audio playback helper for renderer process
async function playAudioData(audioData: Uint8Array, volume: number): Promise<void> {
  const audioContext = new AudioContext();
  const arrayBuffer = new Uint8Array(audioData).buffer;

  try {
    const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
    const gainNode = audioContext.createGain();
    gainNode.gain.value = volume / 100;
    gainNode.connect(audioContext.destination);

    const source = audioContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(gainNode);

    return new Promise((resolve) => {
      source.onended = () => {
        audioContext.close();
        resolve();
      };
      source.start(0);
    });
  } catch (error) {
    audioContext.close();
    throw error;
  }
}

interface VoiceSettingsProps {
  onStateChange?: (state: VoiceState) => void;
}

export function createVoiceSettingsAutosave(
  save: (patch: Partial<VoiceSettingsType>) => Promise<VoiceSettingsType>,
  onSaved: (settings: VoiceSettingsType) => void,
  delayMs = 500,
  onError?: (error: unknown) => void,
) {
  let pending: Partial<VoiceSettingsType> = {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let disposed = false;
  let saveChain = Promise.resolve();
  const flush = async () => {
    if (timer) clearTimeout(timer);
    timer = null;
    saveChain = saveChain.then(async () => {
      const patch = pending;
      if (Object.keys(patch).length === 0) return;
      pending = {};
      const startedAt = generation;
      try {
        const updated = await save(patch);
        if (!disposed && startedAt === generation && Object.keys(pending).length === 0) {
          onSaved(updated);
        }
      } catch (error) {
        onError?.(error);
        if (!disposed) pending = { ...patch, ...pending };
      }
    });
    await saveChain;
  };
  return {
    queue(patch: Partial<VoiceSettingsType>) {
      disposed = false;
      pending = { ...pending, ...patch };
      generation += 1;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void flush(), delayMs);
    },
    flush,
    saveNow(patch: Partial<VoiceSettingsType>) {
      disposed = false;
      pending = { ...pending, ...patch };
      generation += 1;
      return flush();
    },
    dispose() {
      disposed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      void flush();
    },
  };
}

export function VoiceSettings({ onStateChange }: VoiceSettingsProps) {
  const { t, language } = useTranslation();
  const voiceDescription = (voiceId: string): string => {
    const key = OPENAI_VOICE_DESCRIPTION_KEYS[voiceId];
    return key ? t(key) : voiceId;
  };
  const voiceLanguageName = (code: string): string => {
    const key = VOICE_LANGUAGE_NAME_KEYS[code];
    return key ? t(key) : code;
  };
  const [settings, setSettings] = useState<VoiceSettingsType>(DEFAULT_VOICE_SETTINGS);
  const [voiceState, setVoiceState] = useState<VoiceState>({
    isActive: false,
    isListening: false,
    isSpeaking: false,
    isProcessing: false,
    audioLevel: 0,
  });
  const [capabilities, setCapabilities] = useState<VoiceCapabilities | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [elevenLabsKeyPending, setElevenLabsKeyPending] = useState(false);
  const [elevenLabsCatalog, setElevenLabsCatalog] = useState<{
    apiKey: string;
    voices: ElevenLabsVoice[];
  } | null>(null);

  // Test connection states
  const [testingElevenLabs, setTestingElevenLabs] = useState(false);
  const [elevenLabsTestResult, setElevenLabsTestResult] = useState<{
    apiKey: string;
    success: boolean;
    voiceCount?: number;
    error?: string;
  } | null>(null);
  const [testingOpenAI, setTestingOpenAI] = useState(false);
  const [openAITestResult, setOpenAITestResult] = useState<{
    success: boolean;
    error?: string;
  } | null>(null);
  const [testingAzure, setTestingAzure] = useState(false);
  const [azureTestResult, setAzureTestResult] = useState<{
    success: boolean;
    error?: string;
  } | null>(null);

  // Test speech state
  const [testingSpeech, setTestingSpeech] = useState(false);

  // Debounce ref for text input saves to prevent race conditions
  const autosaveRef = useRef<ReturnType<typeof createVoiceSettingsAutosave> | null>(null);
  if (!autosaveRef.current) {
    autosaveRef.current = createVoiceSettingsAutosave(
      async (patch) => {
        setSaving(true);
        setSaveFailed(false);
        try {
          return await window.electronAPI.saveVoiceSettings(patch);
        } finally {
          setSaving(false);
        }
      },
      (updated) => {
        setSettings(updated);
        setElevenLabsKeyPending(false);
      },
      500,
      (error) => {
        setSaveFailed(true);
        console.error("Failed to save voice settings:", error);
      },
    );
  }

  const elevenLabsApiKey = settings.elevenLabsApiKey || "";
  const canLoadElevenLabs = Boolean(elevenLabsApiKey) && !elevenLabsKeyPending;
  const elevenLabsVoices =
    canLoadElevenLabs && elevenLabsCatalog?.apiKey === elevenLabsApiKey
      ? elevenLabsCatalog.voices
      : null;

  useEffect(() => {
    setElevenLabsCatalog(null);
    if (!canLoadElevenLabs || settings.ttsProvider !== "elevenlabs") return;
    let cancelled = false;

    const loadVoices = async () => {
      let voices: ElevenLabsVoice[] = [];
      try {
        // The host reads the persisted key, so wait for autosave to acknowledge it.
        voices = await window.electronAPI.getElevenLabsVoices();
      } catch (error) {
        if (!cancelled) console.error("Failed to load ElevenLabs voices:", error);
      }
      if (!cancelled) setElevenLabsCatalog({ apiKey: elevenLabsApiKey, voices });
    };

    void loadVoices();
    return () => {
      cancelled = true;
    };
  }, [canLoadElevenLabs, elevenLabsApiKey, settings.ttsProvider]);

  useEffect(() => {
    loadSettings();

    // Subscribe to voice events
    const unsubscribe = window.electronAPI.onVoiceEvent((event) => {
      if (event.type === "voice:state-changed") {
        const newState = event.data as VoiceState;
        setVoiceState(newState);
        onStateChange?.(newState);
      }
    });

    return () => {
      unsubscribe();
      // Settings panels unmount when switching tabs. Flush the last edit
      // before cancelling the debounce instead of silently dropping it.
      autosaveRef.current?.dispose();
    };
  }, [onStateChange]);

  const loadSettings = async () => {
    try {
      setLoading(true);
      const [loaded, loadedCapabilities] = await Promise.all([
        window.electronAPI.getVoiceSettings(),
        window.electronAPI.getVoiceCapabilities(),
      ]);
      setSettings(loaded);
      setCapabilities(loadedCapabilities);
    } catch (error) {
      console.error("Failed to load voice settings:", error);
    } finally {
      setLoading(false);
    }
  };

  const saveSettings = async (newSettings: Partial<VoiceSettingsType>) => {
    setSettings((prev) => ({ ...prev, ...newSettings }));
    await autosaveRef.current?.saveNow(newSettings);
  };

  // Debounced save for text inputs - prevents race conditions when typing
  const debouncedSave = useCallback((newSettings: Partial<VoiceSettingsType>) => {
    autosaveRef.current?.queue(newSettings);

    // Update local state immediately for responsive UI
    setSettings((prev) => ({ ...prev, ...newSettings }));
  }, []);

  const handleToggleEnabled = async () => {
    await saveSettings({ enabled: !settings.enabled });
  };

  const handleTTSProviderChange = async (provider: VoiceProvider) => {
    // When switching to Azure, also switch STT to Azure for consistency
    // When switching away from Azure, switch STT to OpenAI (most common)
    if (provider === "azure" && settings.sttProvider !== "azure") {
      await saveSettings({ ttsProvider: provider, sttProvider: "azure" });
    } else if (provider !== "azure" && settings.sttProvider === "azure") {
      await saveSettings({ ttsProvider: provider, sttProvider: "openai" });
    } else {
      await saveSettings({ ttsProvider: provider });
    }
  };

  const handleSTTProviderChange = async (provider: VoiceProvider) => {
    await saveSettings({ sttProvider: provider });
  };

  // Text input handlers use debounced save to prevent race conditions
  const handleElevenLabsApiKeyChange = (apiKey: string) => {
    setElevenLabsKeyPending(true);
    setElevenLabsTestResult(null);
    debouncedSave({ elevenLabsApiKey: apiKey });
  };

  const handleElevenLabsAgentsApiKeyChange = (apiKey: string) => {
    debouncedSave({ elevenLabsAgentsApiKey: apiKey });
  };

  const handleElevenLabsAgentIdChange = (agentId: string) => {
    debouncedSave({ elevenLabsAgentId: agentId });
  };

  const handleElevenLabsAgentPhoneNumberIdChange = (phoneNumberId: string) => {
    debouncedSave({ elevenLabsAgentPhoneNumberId: phoneNumberId });
  };

  const handleOpenAIApiKeyChange = (apiKey: string) => {
    debouncedSave({ openaiApiKey: apiKey });
  };

  const handleAzureEndpointChange = (endpoint: string) => {
    debouncedSave({ azureEndpoint: endpoint });
  };

  const handleAzureApiKeyChange = (apiKey: string) => {
    debouncedSave({ azureApiKey: apiKey });
  };

  const handleAzureTtsDeploymentChange = (deploymentName: string) => {
    debouncedSave({ azureTtsDeploymentName: deploymentName });
  };

  const handleAzureSttDeploymentChange = (deploymentName: string) => {
    debouncedSave({ azureSttDeploymentName: deploymentName });
  };

  const handleAzureVoiceChange = async (voice: string) => {
    await saveSettings({
      azureVoice: voice as "alloy" | "echo" | "fable" | "onyx" | "nova" | "shimmer",
    });
  };

  const handleVoiceChange = async (voiceId: string) => {
    if (settings.ttsProvider === "elevenlabs") {
      await saveSettings({ elevenLabsVoiceId: voiceId });
    } else if (settings.ttsProvider === "openai") {
      await saveSettings({
        openaiVoice: resolveOpenAISpeechVoice(voiceId),
      });
    }
  };

  const handleInputModeChange = async (mode: VoiceInputMode) => {
    await saveSettings({ inputMode: mode });
  };

  const handleResponseModeChange = async (mode: VoiceResponseMode) => {
    await saveSettings({ responseMode: mode });
  };

  const handleVolumeChange = async (volume: number) => {
    await saveSettings({ volume });
  };

  const handleSpeechRateChange = async (rate: number) => {
    await saveSettings({ speechRate: rate });
  };

  const handleLanguageChange = async (language: string) => {
    await saveSettings({ language });
  };

  const handleTestElevenLabs = async () => {
    if (!canLoadElevenLabs) return;
    setTestingElevenLabs(true);
    setElevenLabsTestResult(null);
    try {
      const result = await window.electronAPI.testElevenLabsConnection();
      setElevenLabsTestResult(
        result.success
          ? { apiKey: elevenLabsApiKey, success: true, voiceCount: result.voiceCount }
          : { apiKey: elevenLabsApiKey, success: false, error: result.error },
      );
    } catch (error: Any) {
      setElevenLabsTestResult({
        apiKey: elevenLabsApiKey,
        success: false,
        error: error.message,
      });
    } finally {
      setTestingElevenLabs(false);
    }
  };

  const handleTestOpenAI = async () => {
    setTestingOpenAI(true);
    setOpenAITestResult(null);
    try {
      const result = await window.electronAPI.testOpenAIVoiceConnection();
      setOpenAITestResult(
        result.success ? { success: true } : { success: false, error: result.error },
      );
    } catch (error: Any) {
      setOpenAITestResult({
        success: false,
        error: error.message,
      });
    } finally {
      setTestingOpenAI(false);
    }
  };

  const handleTestAzure = async () => {
    setTestingAzure(true);
    setAzureTestResult(null);
    try {
      const result = await window.electronAPI.testAzureVoiceConnection();
      setAzureTestResult(
        result.success ? { success: true } : { success: false, error: result.error },
      );
    } catch (error: Any) {
      setAzureTestResult({
        success: false,
        error: error.message,
      });
    } finally {
      setTestingAzure(false);
    }
  };

  const handleTestSpeech = async () => {
    setTestingSpeech(true);
    try {
      const result = await window.electronAPI.voiceSpeak(
        translate(getLanguage(), "settings.voice.testSpeechMessage"),
      );
      if (result.success && result.audioData) {
        // Play audio in renderer process
        await playAudioData(result.audioData, settings.volume);
      } else if (!result.success) {
        console.error("Test speech failed:", result.error);
      }
    } catch (error) {
      console.error("Test speech failed:", error);
    } finally {
      await window.electronAPI.voiceStopSpeaking();
      setTestingSpeech(false);
    }
  };

  const handleStopSpeaking = async () => {
    await window.electronAPI.voiceStopSpeaking();
    setTestingSpeech(false);
  };

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.voice.loadingSettings")}
      </div>
    );
  }

  return (
    <div className="voice-settings" lang={language}>
      {saveFailed && (
        <div className="test-result error" role="alert" lang={language}>
          {t("settings.voice.saveFailed")}
          <button
            type="button"
            className="button-secondary"
            onClick={() => void autosaveRef.current?.flush()}
            disabled={saving}
          >
            {t("settings.voice.retrySave")}
          </button>
        </div>
      )}

      {/* Enable/Disable */}
      <div className="settings-section" lang={language}>
        <div className="settings-header-row">
          <div>
            <h3>{t("settings.voice.voiceMode")}</h3>
            <p className="settings-description">{t("settings.voice.voiceModeDescription")}</p>
          </div>
          <label className="toggle-switch">
            <input
              type="checkbox"
              aria-label={t("settings.voice.voiceMode")}
              checked={settings.enabled}
              onChange={handleToggleEnabled}
              disabled={saving}
            />
            <span className="toggle-slider" />
          </label>
        </div>

        {/* Status indicator */}
        {settings.enabled && (
          <div
            className={`voice-status ${voiceState.isActive ? "active" : "inactive"}`}
            role="status"
          >
            <span className="status-dot" />
            <span className="status-text">
              {voiceState.isSpeaking
                ? t("settings.voice.statusSpeaking")
                : voiceState.isListening
                  ? t("settings.voice.statusListening")
                  : voiceState.isProcessing
                    ? t("settings.voice.statusProcessing")
                    : voiceState.isActive
                      ? t("settings.voice.statusReady")
                      : t("settings.voice.statusInactive")}
            </span>
          </div>
        )}
      </div>

      {/* TTS Provider */}
      <div className="settings-section" lang={language}>
        <h4>{t("settings.voice.ttsProviderHeading")}</h4>
        <p className="settings-description">{t("settings.voice.ttsProviderDescription")}</p>
        <div className="llm-provider-tabs">
          <button
            className={`llm-provider-tab ${settings.ttsProvider === "elevenlabs" ? "active" : ""}`}
            onClick={() => handleTTSProviderChange("elevenlabs")}
            disabled={saving}
          >
            <span className="llm-provider-tab-label">ElevenLabs</span>
            {settings.elevenLabsApiKey && <span className="llm-provider-tab-status" />}
          </button>
          <button
            className={`llm-provider-tab ${settings.ttsProvider === "openai" ? "active" : ""}`}
            onClick={() => handleTTSProviderChange("openai")}
            disabled={saving}
          >
            <span className="llm-provider-tab-label">OpenAI</span>
            {settings.openaiApiKey && <span className="llm-provider-tab-status" />}
          </button>
          <button
            className={`llm-provider-tab ${settings.ttsProvider === "azure" ? "active" : ""}`}
            onClick={() => handleTTSProviderChange("azure")}
            disabled={saving}
          >
            <span className="llm-provider-tab-label">Azure OpenAI</span>
            {settings.azureApiKey && settings.azureEndpoint && (
              <span className="llm-provider-tab-status" />
            )}
          </button>
          <button
            className={`llm-provider-tab ${settings.ttsProvider === "local" ? "active" : ""}`}
            onClick={() => handleTTSProviderChange("local")}
            disabled={saving || !capabilities?.systemTts.available}
            title={capabilities?.systemTts.reason}
          >
            <span className="llm-provider-tab-label">{t("settings.voice.systemProvider")}</span>
            {capabilities?.systemTts.available && <span className="llm-provider-tab-status" />}
          </button>
        </div>
        {capabilities && !capabilities.systemTts.available && (
          <p className="settings-hint">{capabilities.systemTts.reason}</p>
        )}
      </div>

      {/* ElevenLabs Configuration */}
      {settings.ttsProvider === "elevenlabs" && (
        <div className="settings-section" lang={language}>
          <h4>{t("settings.voice.elevenLabsConfiguration")}</h4>

          <div className="settings-field">
            <label>{t("settings.common.apiKey")}</label>
            <div className="input-with-button">
              <input
                type="password"
                className="settings-input"
                placeholder={t("settings.voice.elevenLabsApiKeyPlaceholder")}
                value={elevenLabsApiKey}
                onChange={(e) => handleElevenLabsApiKeyChange(e.target.value)}
              />
              <button
                className="button-secondary"
                onClick={handleTestElevenLabs}
                disabled={testingElevenLabs || !canLoadElevenLabs}
              >
                {testingElevenLabs ? t("settings.common.testing") : t("settings.voice.test")}
              </button>
            </div>
            <p className="settings-hint">
              {t("settings.voice.getApiKeyFrom")}
              <a
                href="https://elevenlabs.io/app/settings/api-keys"
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("settings.voice.elevenLabsDashboard")}
              </a>
            </p>
            {canLoadElevenLabs && elevenLabsTestResult?.apiKey === elevenLabsApiKey && (
              <div
                className={`test-result ${elevenLabsTestResult.success ? "success" : "error"}`}
                role={elevenLabsTestResult.success ? "status" : "alert"}
                lang={elevenLabsTestResult.success || !elevenLabsTestResult.error ? language : "en"}
              >
                {elevenLabsTestResult.success
                  ? t("settings.voice.connectedWithVoices", {
                      count: String(elevenLabsTestResult.voiceCount),
                    })
                  : elevenLabsTestResult.error || t("settings.common.connectionFailed")}
              </div>
            )}
          </div>

          <div className="settings-field">
            <label>{t("settings.voice.voice")}</label>
            <select
              className="settings-select"
              value={settings.elevenLabsVoiceId || ""}
              onChange={(e) => handleVoiceChange(e.target.value)}
              disabled={!elevenLabsVoices?.length}
            >
              <option value="">
                {!elevenLabsApiKey
                  ? t("settings.voice.elevenLabsVoiceNoKey")
                  : !canLoadElevenLabs
                    ? saveFailed
                      ? t("settings.voice.elevenLabsVoiceSaveKey")
                      : t("settings.voice.elevenLabsVoiceSavingKey")
                    : !elevenLabsVoices
                      ? t("settings.voice.elevenLabsVoiceLoading")
                      : !elevenLabsVoices.length
                        ? t("settings.voice.elevenLabsVoiceNone")
                        : t("settings.voice.elevenLabsVoiceSelect")}
              </option>
              {elevenLabsVoices?.map((voice) => (
                <option key={voice.voice_id} value={voice.voice_id}>
                  {voice.name}
                  {voice.category && ` (${voice.category})`}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Phone Calls Configuration (ElevenLabs Agents) */}
      <div className="settings-section" lang={language}>
        <h4>{t("settings.voice.phoneCallsHeading")}</h4>
        <p className="settings-description">{t("settings.voice.phoneCallsDescription")}</p>

        <div className="settings-field">
          <label>{t("settings.voice.agentsApiKey")}</label>
          <input
            type="password"
            className="settings-input"
            placeholder={t("settings.voice.agentsApiKeyPlaceholder")}
            value={settings.elevenLabsAgentsApiKey || ""}
            onChange={(e) => handleElevenLabsAgentsApiKeyChange(e.target.value)}
          />
          <p className="settings-hint">
            {t("settings.voice.agentsRecommendedBefore")}
            <code>agents-write</code>
            {t("settings.voice.agentsRecommendedAfter")}
          </p>
          <p className="settings-hint">
            {t("settings.voice.getApiKeyFrom")}
            <a
              href="https://elevenlabs.io/app/settings/api-keys"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("settings.voice.elevenLabsDashboard")}
            </a>
          </p>
        </div>

        <div className="settings-field">
          <label>{t("settings.voice.agentId")}</label>
          <input
            type="text"
            className="settings-input"
            placeholder={t("settings.voice.agentIdPlaceholder")}
            value={settings.elevenLabsAgentId || ""}
            onChange={(e) => handleElevenLabsAgentIdChange(e.target.value)}
          />
          <p className="settings-hint">{t("settings.voice.agentIdHint")}</p>
        </div>

        <div className="settings-field">
          <label>{t("settings.voice.outboundPhoneNumberId")}</label>
          <input
            type="text"
            className="settings-input"
            placeholder={t("settings.voice.outboundPhoneNumberIdPlaceholder")}
            value={settings.elevenLabsAgentPhoneNumberId || ""}
            onChange={(e) => handleElevenLabsAgentPhoneNumberIdChange(e.target.value)}
          />
          <p className="settings-hint">{t("settings.voice.outboundPhoneNumberIdHint")}</p>
        </div>
      </div>

      {/* OpenAI Configuration - show when TTS or STT uses OpenAI */}
      {(settings.ttsProvider === "openai" || settings.sttProvider === "openai") && (
        <div className="settings-section" lang={language}>
          <h4>{t("settings.voice.openAiConfiguration")}</h4>

          <div className="settings-field">
            <label>{t("settings.common.apiKey")}</label>
            <div className="input-with-button">
              <input
                type="password"
                className="settings-input"
                placeholder={t("settings.voice.openAiApiKeyPlaceholder")}
                value={settings.openaiApiKey || ""}
                onChange={(e) => handleOpenAIApiKeyChange(e.target.value)}
              />
              <button
                className="button-secondary"
                onClick={handleTestOpenAI}
                disabled={testingOpenAI}
              >
                {testingOpenAI ? t("settings.common.testing") : t("settings.voice.test")}
              </button>
            </div>
            <p className="settings-hint">
              {settings.ttsProvider === "openai" && settings.sttProvider === "openai"
                ? t("settings.voice.requiredForTtsAndStt")
                : settings.ttsProvider === "openai"
                  ? t("settings.voice.requiredForTts")
                  : "Required for STT."}
            </p>
            {openAITestResult && (
              <div
                className={`test-result ${openAITestResult.success ? "success" : "error"}`}
                role={openAITestResult.success ? "status" : "alert"}
                lang={openAITestResult.success || !openAITestResult.error ? language : "en"}
              >
                {openAITestResult.success
                  ? t("settings.voice.connected")
                  : openAITestResult.error || t("settings.common.connectionFailed")}
              </div>
            )}
          </div>

          {/* Voice selection only when using OpenAI for TTS */}
          {settings.ttsProvider === "openai" && (
            <div className="settings-field">
              <label>{t("settings.voice.voice")}</label>
              <div className="voice-grid">
                {OPENAI_SPEECH_VOICES.map((voice) => (
                  <button
                    key={voice.id}
                    className={`voice-option ${settings.openaiVoice === voice.id ? "selected" : ""}`}
                    onClick={() => handleVoiceChange(voice.id)}
                    title={voiceDescription(voice.id)}
                  >
                    <span className="voice-name">{voice.name}</span>
                    <span className="voice-description">{voiceDescription(voice.id)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Azure OpenAI Configuration - show when TTS or STT uses Azure */}
      {(settings.ttsProvider === "azure" || settings.sttProvider === "azure") && (
        <div className="settings-section" lang={language}>
          <h4>{t("settings.voice.azureConfiguration")}</h4>

          <div className="settings-field">
            <label>{t("settings.voice.azureEndpointLabel")}</label>
            <input
              type="text"
              className="settings-input"
              placeholder="https://your-resource.openai.azure.com"
              value={settings.azureEndpoint || ""}
              onChange={(e) => handleAzureEndpointChange(e.target.value)}
            />
            <p className="settings-hint">{t("settings.voice.azureEndpointHint")}</p>
          </div>

          <div className="settings-field">
            <label>{t("settings.common.apiKey")}</label>
            <div className="input-with-button">
              <input
                type="password"
                className="settings-input"
                placeholder={t("settings.voice.azureApiKeyPlaceholder")}
                value={settings.azureApiKey || ""}
                onChange={(e) => handleAzureApiKeyChange(e.target.value)}
              />
              <button
                className="button-secondary"
                onClick={handleTestAzure}
                disabled={testingAzure || !settings.azureApiKey || !settings.azureEndpoint}
              >
                {testingAzure ? t("settings.common.testing") : t("settings.voice.test")}
              </button>
            </div>
            <p className="settings-hint">
              {t("settings.voice.azureApiKeyHintBefore")}
              <a href="https://portal.azure.com" target="_blank" rel="noopener noreferrer">
                {t("settings.voice.azurePortal")}
              </a>
              {t("settings.voice.azureApiKeyHintAfter")}
            </p>
            {azureTestResult && (
              <div
                className={`test-result ${azureTestResult.success ? "success" : "error"}`}
                role={azureTestResult.success ? "status" : "alert"}
                lang={azureTestResult.success || !azureTestResult.error ? language : "en"}
              >
                {azureTestResult.success
                  ? t("settings.voice.connected")
                  : azureTestResult.error || t("settings.common.connectionFailed")}
              </div>
            )}
          </div>

          {/* TTS Deployment Name - only show when using Azure for TTS */}
          {settings.ttsProvider === "azure" && (
            <div className="settings-field">
              <label>{t("settings.voice.ttsDeploymentName")}</label>
              <input
                type="text"
                className="settings-input"
                placeholder={t("settings.voice.ttsDeploymentPlaceholder")}
                value={settings.azureTtsDeploymentName || ""}
                onChange={(e) => handleAzureTtsDeploymentChange(e.target.value)}
              />
              <p className="settings-hint">{t("settings.voice.ttsDeploymentHint")}</p>
            </div>
          )}

          {/* STT Deployment Name - only show when using Azure for STT */}
          {settings.sttProvider === "azure" && (
            <div className="settings-field">
              <label>{t("settings.voice.sttDeploymentName")}</label>
              <input
                type="text"
                className="settings-input"
                placeholder={t("settings.voice.sttDeploymentPlaceholder")}
                value={settings.azureSttDeploymentName || ""}
                onChange={(e) => handleAzureSttDeploymentChange(e.target.value)}
              />
              <p className="settings-hint">{t("settings.voice.sttDeploymentHint")}</p>
            </div>
          )}

          {/* Voice selection - only when using Azure for TTS */}
          {settings.ttsProvider === "azure" && (
            <div className="settings-field">
              <label>{t("settings.voice.voice")}</label>
              <div className="voice-grid">
                {AZURE_OPENAI_VOICES.map((voice) => (
                  <button
                    key={voice.id}
                    className={`voice-option ${settings.azureVoice === voice.id ? "selected" : ""}`}
                    onClick={() => handleAzureVoiceChange(voice.id)}
                    title={voiceDescription(voice.id)}
                  >
                    <span className="voice-name">{voice.name}</span>
                    <span className="voice-description">{voiceDescription(voice.id)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Speech-to-Text Provider */}
      <div className="settings-section" lang={language}>
        <h4>{t("settings.voice.sttProviderHeading")}</h4>
        <p className="settings-description">{t("settings.voice.sttProviderDescription")}</p>
        <div className="llm-provider-tabs">
          <button
            className={`llm-provider-tab ${settings.sttProvider === "openai" ? "active" : ""}`}
            onClick={() => handleSTTProviderChange("openai")}
            disabled={saving}
          >
            <span className="llm-provider-tab-label">OpenAI</span>
            {settings.openaiApiKey && <span className="llm-provider-tab-status" />}
          </button>
          <button
            className={`llm-provider-tab ${settings.sttProvider === "azure" ? "active" : ""}`}
            onClick={() => handleSTTProviderChange("azure")}
            disabled={saving}
          >
            <span className="llm-provider-tab-label">{t("settings.voice.azureWhisper")}</span>
            {settings.azureApiKey && settings.azureEndpoint && (
              <span className="llm-provider-tab-status" />
            )}
          </button>
          <button
            className={`llm-provider-tab ${settings.sttProvider === "local" ? "active" : ""}`}
            onClick={() => handleSTTProviderChange("local")}
            disabled={saving || !capabilities?.systemStt.available}
            title={capabilities?.systemStt.reason}
          >
            <span className="llm-provider-tab-label">{t("settings.voice.systemProvider")}</span>
            {capabilities?.systemStt.available && <span className="llm-provider-tab-status" />}
          </button>
        </div>
        {capabilities && !capabilities.systemStt.available && (
          <p className="settings-hint">{capabilities.systemStt.reason}</p>
        )}
      </div>

      {/* Microphone */}
      <div className="settings-section">
        <MicrophonePicker />
      </div>

      {/* Voice Input Mode */}
      <div className="settings-section" lang={language}>
        <h4>{t("settings.voice.voiceInputMode")}</h4>
        <div className="llm-provider-tabs">
          <button
            className={`llm-provider-tab ${settings.inputMode === "push_to_talk" ? "active" : ""}`}
            onClick={() => handleInputModeChange("push_to_talk")}
            disabled={saving}
          >
            <span className="llm-provider-tab-label">{t("settings.voice.pushToTalk")}</span>
          </button>
          <button
            className={`llm-provider-tab ${settings.inputMode === "voice_activity" ? "active" : ""}`}
            onClick={() => handleInputModeChange("voice_activity")}
            disabled={saving}
          >
            <span className="llm-provider-tab-label">{t("settings.voice.voiceActivity")}</span>
          </button>
          <button
            className={`llm-provider-tab ${settings.inputMode === "disabled" ? "active" : ""}`}
            onClick={() => handleInputModeChange("disabled")}
            disabled={saving}
          >
            <span className="llm-provider-tab-label">{t("settings.voice.disabled")}</span>
          </button>
        </div>
        <p className="settings-hint">
          {settings.inputMode === "push_to_talk"
            ? t("settings.voice.pushToTalkHint", { key: settings.pushToTalkKey })
            : settings.inputMode === "voice_activity"
              ? t("settings.voice.voiceActivityHint")
              : t("settings.voice.voiceInputDisabledHint")}
        </p>
      </div>

      {/* Response Mode */}
      <div className="settings-section" lang={language}>
        <h4>{t("settings.voice.responseMode")}</h4>
        <p className="settings-description">{t("settings.voice.responseModeDescription")}</p>
        <select
          className="settings-select"
          value={settings.responseMode}
          onChange={(e) => handleResponseModeChange(e.target.value as VoiceResponseMode)}
          disabled={saving}
        >
          <option value="auto">{t("settings.voice.responseAuto")}</option>
          <option value="smart">{t("settings.voice.responseSmart")}</option>
          <option value="manual">{t("settings.voice.responseManual")}</option>
        </select>
      </div>

      {/* Volume and Speech Rate */}
      <div className="settings-section" lang={language}>
        <h4>{t("settings.voice.voiceSettingsHeading")}</h4>

        <div className="settings-field">
          <label>{t("settings.voice.volumeLabel", { volume: settings.volume })}</label>
          <input
            type="range"
            min="0"
            max="100"
            value={settings.volume}
            onChange={(e) => handleVolumeChange(parseInt(e.target.value))}
            className="settings-slider"
          />
        </div>

        <div className="settings-field">
          <label>{t("settings.voice.speechRateLabel", { rate: settings.speechRate })}</label>
          <input
            type="range"
            min="0.5"
            max="2"
            step="0.1"
            value={settings.speechRate}
            onChange={(e) => handleSpeechRateChange(parseFloat(e.target.value))}
            className="settings-slider"
          />
          {settings.ttsProvider === "openai" && settings.speechRate > OPENAI_SPEECH_MAX_RATE && (
            <p className="settings-hint">OpenAI voices speak at up to {OPENAI_SPEECH_MAX_RATE}x.</p>
          )}
        </div>
      </div>

      {/* Language */}
      <div className="settings-section" lang={language}>
        <h4>{t("settings.voice.language")}</h4>
        <select
          className="settings-select"
          value={settings.language}
          onChange={(e) => handleLanguageChange(e.target.value)}
          disabled={saving}
        >
          {VOICE_LANGUAGES.map((lang) => (
            <option key={lang.code} value={lang.code}>
              {voiceLanguageName(lang.code)}
            </option>
          ))}
        </select>
      </div>

      {/* Vocabulary */}
      <div className="settings-section" lang={language}>
        <h4>{t("settings.voice.vocabulary")}</h4>
        <p className="settings-description">
          {t("settings.voice.vocabularyDescription", { maxEntries: VOCABULARY_MAX_ENTRIES })}
        </p>
        <VocabularyField
          words={settings.vocabulary ?? []}
          disabled={saving}
          onSave={(vocabulary) => void saveSettings({ vocabulary })}
        />
      </div>

      {/* Test Speech */}
      <div className="settings-section" lang={language}>
        <h4>{t("settings.voice.testVoiceHeading")}</h4>
        <p className="settings-description">{t("settings.voice.testVoiceDescription")}</p>
        <div className="button-group">
          <button
            className="button-primary"
            onClick={handleTestSpeech}
            disabled={testingSpeech || !settings.enabled}
          >
            {testingSpeech ? t("settings.voice.statusSpeaking") : t("settings.voice.testSpeech")}
          </button>
          {(testingSpeech || voiceState.isSpeaking) && (
            <button className="button-secondary" onClick={handleStopSpeaking}>
              {t("settings.voice.stop")}
            </button>
          )}
        </div>
      </div>

      {/* Live session: its own settings, saved separately */}
      <LiveSessionSettings />
    </div>
  );
}
