import { useEffect, useState, useCallback, useRef } from "react";
import { useOnboardingFlow } from "../../hooks/useOnboardingFlow";
import { useVoiceInput } from "../../hooks/useVoiceInput";
import { AwakeningOrb } from "./AwakeningOrb";
import { TypewriterText } from "./TypewriterText";
import { getModelAccessDescriptor } from "../../../shared/model-access";
import { STARTER_MISSIONS } from "../../../shared/starter-missions";
import { FoundAccounts } from "./FoundAccounts";
import { OnboardingImportStep } from "./OnboardingImportStep";
import { PROVIDER_KEY_SITES, PROVIDERS } from "./providers";
import { Welcome } from "./Welcome";
import { OnboardingLanguagePicker } from "./OnboardingLanguagePicker";
import { assistantTraitsSummaryText, type CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import { TasteEditor } from "../taste/TasteEditor";
import { useTasteProfile } from "../../hooks/useTasteProfile";
import { TASTE_MIN_REFERENCES } from "../../../shared/taste";
import {
  ONBOARDING_ASSISTANT_TRAITS,
  ONBOARDING_FIRST_TASK_PROMPT,
  ONBOARDING_PRIORITIES,
  ONBOARDING_RESPONSE_STYLES,
  ONBOARDING_TIME_DRAINS,
  uniqueOnboardingIds,
  type OnboardingAssistantTraitId,
  type OnboardingPriorityId,
  type OnboardingResponseStyleId,
  type OnboardingTimeDrainId,
} from "../../../shared/onboarding";
import { selectFinalTrySuggestion } from "./final-try-utils";
import {
  firstTaskAction,
  matchFirstTaskMessageKey,
  type FirstTaskDraft,
  type OnboardingExit,
} from "./first-task-submission";

interface OnboardingProps {
  onComplete: (dontShowAgain: boolean, action: OnboardingExit) => void | Promise<void>;
  workspaceId?: string | null;
  initialDraft?: FirstTaskDraft;
}

interface OnboardingAmbientAudio {
  context: AudioContext;
  padOscillators: OscillatorNode[];
  padGains: GainNode[];
  padFilter: BiquadFilterNode;
  padMix: GainNode;
  droneOscillator: OscillatorNode;
  droneGain: GainNode;
  droneFilter: BiquadFilterNode;
  noiseSource: AudioBufferSourceNode;
  noiseFilter: BiquadFilterNode;
  noiseGain: GainNode;
  masterGain: GainNode;
  highPass: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  reverb: ConvolverNode;
  reverbGain: GainNode;
  delay: DelayNode;
  delayFeedback: GainNode;
  delayGain: GainNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  chordTimer: number;
  shimmerTimer: number;
  currentChordIndex: number;
}

const AMBIENT_CHORDS: number[][] = [
  [57, 60, 64, 69], // Am add9
  [53, 57, 60, 65], // F add9
  [55, 59, 62, 67], // G add9
  [50, 53, 57, 62], // Dm add9
];

const FILTER_TARGETS = [1250, 980, 1420, 1080];

const midiToFrequency = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

const createReverbImpulse = (context: AudioContext, duration = 4.2, decay = 2.8): AudioBuffer => {
  const length = Math.floor(context.sampleRate * duration);
  const impulse = context.createBuffer(2, length, context.sampleRate);

  for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const envelope = Math.pow(1 - t, decay);
      data[i] = (Math.random() * 2 - 1) * envelope;
    }
  }

  return impulse;
};

const createNoiseBuffer = (context: AudioContext, duration = 3.5): AudioBuffer => {
  const length = Math.floor(context.sampleRate * duration);
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);

  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // Simple low-passed noise for smoother texture.
    last = 0.985 * last + 0.015 * white;
    data[i] = last;
  }

  return buffer;
};

interface OnboardingUiDraft {
  version: number;
  savedAt: number;
  inputValue: string;
  inputMode: "voice" | "keyboard";
  musicEnabled: boolean;
  showControlHints: boolean;
}

const ONBOARDING_UI_DRAFT_KEY = "cowork:onboarding:ui:v1";

const clearOnboardingUiDraft = (): void => {
  if (typeof window === "undefined") return;

  try {
    localStorage.removeItem(ONBOARDING_UI_DRAFT_KEY);
  } catch {
    // Ignore cleanup failures
  }
};

// Use shared starter missions — pick a subset for the onboarding final step. Button titles
// come from the catalog; the prompts are sent to the agent verbatim and stay in English.
const FINAL_TRY_SUGGESTIONS: { id: string; titleKey: CatalogStringKey; prompt: string }[] = [
  {
    id: "project-tracker",
    titleKey: "onboarding.finalTry.suggestionTitles.projectTracker",
    prompt: ONBOARDING_FIRST_TASK_PROMPT,
  },
  {
    id: "project-update",
    titleKey: "onboarding.finalTry.suggestionTitles.projectUpdate",
    prompt:
      "Create a project update from my Linear issues. Summarize progress, blockers, and next steps, and save the update as project-update.md in this workspace. Do not change any issues.",
  },
  {
    id: "inbox-triage",
    titleKey: "onboarding.finalTry.suggestionTitles.inboxTriage",
    prompt:
      "Triage my Gmail inbox. Summarize messages needing a reply, decisions, and follow-ups. Save the summary as inbox-summary.md in this workspace. Do not send, archive, or change any messages.",
  },
  {
    id: "first-file",
    titleKey: "onboarding.finalTry.suggestionTitles.firstFile",
    prompt:
      "Create a practical meeting preparation checklist with sections for objectives, source material, questions, and follow-ups. Save it as meeting-checklist.md in this workspace, then read the saved file to check it.",
  },
  ...STARTER_MISSIONS.filter((mission) => mission.id === "decision-memo").map((mission) => ({
    id: mission.id,
    titleKey: "onboarding.finalTry.suggestionTitles.decisionMemo" as CatalogStringKey,
    prompt: mission.prompt,
  })),
];

export function Onboarding({ onComplete, workspaceId, initialDraft }: OnboardingProps) {
  const { t, language } = useTranslation();
  // First-task notices are stored as emitted text; known ones re-resolve in the current language.
  const localizeNotice = (message: string | undefined): string | undefined => {
    if (!message) return message;
    const key = matchFirstTaskMessageKey(message);
    return key ? t(key) : message;
  };
  const draftNotice =
    initialDraft && initialDraft.workspaceId !== (workspaceId ?? null)
      ? t("onboarding.firstTask.workspaceChanged")
      : localizeNotice(initialDraft?.message);
  const firstDraftRef = useRef(initialDraft?.prompt ?? "");
  const exitRef = useRef<OnboardingExit>({ kind: "explore" });
  const handleFlowComplete = useCallback(
    (done: boolean) => {
      const action = exitRef.current;
      exitRef.current = { kind: "explore" };
      return onComplete(done, action);
    },
    [onComplete],
  );
  const uiDraftRef = useRef<OnboardingUiDraft | null>(null);
  const [inputValue, setInputValue] = useState(
    initialDraft?.prompt ?? uiDraftRef.current?.inputValue ?? "",
  );
  const [inputMode, setInputMode] = useState<"voice" | "keyboard">(
    uiDraftRef.current?.inputMode ?? "keyboard",
  );
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [musicEnabled, setMusicEnabled] = useState(uiDraftRef.current?.musicEnabled ?? false);
  const [showControlHints, setShowControlHints] = useState(
    uiDraftRef.current?.showControlHints ?? true,
  );
  const [themeMode, setThemeMode] = useState<"light" | "dark">(() =>
    document.documentElement.classList.contains("theme-light") ? "light" : "dark",
  );
  const [showKeyRoutes, setShowKeyRoutes] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState("");
  const [profileContextDraft, setProfileContextDraft] = useState("");
  const [timeDrainsOtherDraft, setTimeDrainsOtherDraft] = useState("");
  const [prioritiesOtherDraft, setPrioritiesOtherDraft] = useState("");
  const [workflowToolsDraft, setWorkflowToolsDraft] = useState("");
  const [responseStyleCustomDraft, setResponseStyleCustomDraft] = useState("");
  const [additionalGuidanceDraft, setAdditionalGuidanceDraft] = useState("");
  const ambientAudioRef = useRef<OnboardingAmbientAudio | null>(null);

  const onboarding = useOnboardingFlow({ onComplete: handleFlowComplete, workspaceId });
  const taste = useTasteProfile();
  const isSensitiveInputState =
    onboarding.state === "llm_api_key" || onboarding.state === "llm_testing";
  const isCompactRecapStep = onboarding.state === "recap" || onboarding.state === "final_try";
  const isWelcome = onboarding.firstResultMode;

  // Voice input integration
  const voiceInput = useVoiceInput({
    onTranscript: (text) => {
      setVoiceError(null);
      setInputValue((prev) => (prev ? `${prev} ${text}` : text));
    },
    onError: (error) => {
      // Keep voice mode active and show a recoverable error instead of forcing keyboard mode.
      setVoiceError(error || t("onboarding.voice.transcribeError"));
    },
    onNotConfigured: () => {
      setVoiceError(t("onboarding.voice.notConfigured"));
      setInputMode("keyboard");
    },
    transcriptionMode: "local_preferred",
  });

  // Check if voice is available on mount
  useEffect(() => {
    if (voiceInput.isConfigured) {
      setInputMode("voice");
    }
  }, [voiceInput.isConfigured]);

  // Start the onboarding when component mounts
  useEffect(() => {
    onboarding.start();
  }, []);

  useEffect(() => {
    if (onboarding.state === "dormant") {
      return;
    }

    clearOnboardingUiDraft();
  }, [onboarding.state]);

  useEffect(() => {
    if (isSensitiveInputState) {
      setInputValue("");
    }
  }, [isSensitiveInputState]);

  // A return from provider setup restores text only. Starting it always needs another click.
  useEffect(() => {
    if (onboarding.state !== "first_result" && onboarding.state !== "final_try") return;
    exitRef.current = { kind: "cancel" };
    setInputValue(
      firstDraftRef.current ||
        (onboarding.state === "final_try" ? ONBOARDING_FIRST_TASK_PROMPT : ""),
    );
  }, [onboarding.state]);

  useEffect(() => {
    if (onboarding.state === "ask_user_profile") {
      setProfileNameDraft(onboarding.data.userName || "");
      setProfileContextDraft(onboarding.data.userContext || "");
      return;
    }
    if (onboarding.state === "ask_time_drains") {
      setTimeDrainsOtherDraft(onboarding.data.timeDrainsOther || "");
      return;
    }
    if (onboarding.state === "ask_priorities") {
      setPrioritiesOtherDraft(onboarding.data.prioritiesOther || "");
      return;
    }
    if (onboarding.state === "ask_tools") {
      setWorkflowToolsDraft(onboarding.data.workflowTools || "");
      return;
    }
    if (onboarding.state === "ask_response_style") {
      setResponseStyleCustomDraft(onboarding.data.responseStyleCustom || "");
      return;
    }
    if (onboarding.state === "ask_additional_guidance") {
      setAdditionalGuidanceDraft(onboarding.data.additionalGuidance || "");
    }
  }, [
    onboarding.state,
    onboarding.data.userName,
    onboarding.data.userContext,
    onboarding.data.timeDrainsOther,
    onboarding.data.prioritiesOther,
    onboarding.data.workflowTools,
    onboarding.data.responseStyleCustom,
    onboarding.data.additionalGuidance,
  ]);

  useEffect(() => {
    if (!showControlHints) return;
    if (onboarding.state !== "greeting") {
      setShowControlHints(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setShowControlHints(false);
    }, 6000);

    return () => window.clearTimeout(timer);
  }, [showControlHints, onboarding.state]);

  const stopAmbientMusic = useCallback(() => {
    const ambient = ambientAudioRef.current;
    if (!ambient) return;

    window.clearInterval(ambient.chordTimer);
    window.clearInterval(ambient.shimmerTimer);

    ambient.padOscillators.forEach((oscillator, index) => {
      try {
        oscillator.stop();
      } catch {
        // Already stopped
      }
      oscillator.disconnect();
      ambient.padGains[index]?.disconnect();
    });

    try {
      ambient.droneOscillator.stop();
    } catch {
      // Already stopped
    }
    ambient.droneOscillator.disconnect();

    try {
      ambient.noiseSource.stop();
    } catch {
      // Already stopped
    }
    ambient.noiseSource.disconnect();

    try {
      ambient.lfo.stop();
    } catch {
      // Already stopped
    }
    ambient.lfo.disconnect();
    ambient.lfoGain.disconnect();

    ambient.padMix.disconnect();
    ambient.padFilter.disconnect();
    ambient.droneFilter.disconnect();
    ambient.droneGain.disconnect();
    ambient.noiseFilter.disconnect();
    ambient.noiseGain.disconnect();
    ambient.reverb.disconnect();
    ambient.reverbGain.disconnect();
    ambient.delay.disconnect();
    ambient.delayFeedback.disconnect();
    ambient.delayGain.disconnect();
    ambient.masterGain.disconnect();
    ambient.highPass.disconnect();
    ambient.compressor.disconnect();

    void ambient.context.close().catch(() => {});
    ambientAudioRef.current = null;
  }, []);

  const startAmbientMusic = useCallback(async () => {
    if (!musicEnabled || ambientAudioRef.current) return;

    const AudioContextCtor =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextCtor) return;

    const context = new AudioContextCtor();
    const masterGain = context.createGain();
    const highPass = context.createBiquadFilter();
    const compressor = context.createDynamicsCompressor();

    highPass.type = "highpass";
    highPass.frequency.value = 30;
    highPass.Q.value = 0.7;

    compressor.threshold.value = -24;
    compressor.knee.value = 28;
    compressor.ratio.value = 2.2;
    compressor.attack.value = 0.03;
    compressor.release.value = 0.35;

    masterGain.gain.value = 0;
    masterGain.connect(highPass);
    highPass.connect(compressor);
    compressor.connect(context.destination);

    const reverb = context.createConvolver();
    const reverbGain = context.createGain();
    reverb.buffer = createReverbImpulse(context);
    reverbGain.gain.value = 0.42;
    masterGain.connect(reverb);
    reverb.connect(reverbGain);
    reverbGain.connect(highPass);

    const delay = context.createDelay(4);
    const delayFeedback = context.createGain();
    const delayGain = context.createGain();
    delay.delayTime.value = 0.42;
    delayFeedback.gain.value = 0.24;
    delayGain.gain.value = 0.16;
    masterGain.connect(delay);
    delay.connect(delayFeedback);
    delayFeedback.connect(delay);
    delay.connect(delayGain);
    delayGain.connect(highPass);

    const padMix = context.createGain();
    const padFilter = context.createBiquadFilter();
    padMix.gain.value = 0.34;
    padFilter.type = "lowpass";
    padFilter.frequency.value = FILTER_TARGETS[0];
    padFilter.Q.value = 0.8;
    padMix.connect(padFilter);
    padFilter.connect(masterGain);

    const padOscillators: OscillatorNode[] = [];
    const padGains: GainNode[] = [];
    for (let noteIndex = 0; noteIndex < 4; noteIndex++) {
      const primary = context.createOscillator();
      const primaryGain = context.createGain();
      primary.type = "sawtooth";
      primary.detune.value = -6;
      primaryGain.gain.value = 0.018;
      primary.connect(primaryGain);
      primaryGain.connect(padMix);
      padOscillators.push(primary);
      padGains.push(primaryGain);

      const secondary = context.createOscillator();
      const secondaryGain = context.createGain();
      secondary.type = "triangle";
      secondary.detune.value = 5;
      secondaryGain.gain.value = 0.014;
      secondary.connect(secondaryGain);
      secondaryGain.connect(padMix);
      padOscillators.push(secondary);
      padGains.push(secondaryGain);
    }

    const droneOscillator = context.createOscillator();
    const droneFilter = context.createBiquadFilter();
    const droneGain = context.createGain();
    droneOscillator.type = "sine";
    droneFilter.type = "lowpass";
    droneFilter.frequency.value = 210;
    droneFilter.Q.value = 0.6;
    droneGain.gain.value = 0.055;
    droneOscillator.connect(droneFilter);
    droneFilter.connect(droneGain);
    droneGain.connect(masterGain);

    const noiseSource = context.createBufferSource();
    const noiseFilter = context.createBiquadFilter();
    const noiseGain = context.createGain();
    noiseSource.buffer = createNoiseBuffer(context);
    noiseSource.loop = true;
    noiseFilter.type = "bandpass";
    noiseFilter.frequency.value = 1750;
    noiseFilter.Q.value = 0.45;
    noiseGain.gain.value = 0.008;
    noiseSource.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(reverb);

    const lfo = context.createOscillator();
    const lfoGain = context.createGain();
    lfo.type = "sine";
    lfo.frequency.value = 0.018;
    lfoGain.gain.value = 190;
    lfo.connect(lfoGain);
    lfoGain.connect(padFilter.frequency);

    const applyChord = (index: number) => {
      const chord = AMBIENT_CHORDS[index];
      const now = context.currentTime;

      chord.forEach((midi, noteIndex) => {
        const baseFrequency = midiToFrequency(midi);
        const primary = padOscillators[noteIndex * 2];
        const secondary = padOscillators[noteIndex * 2 + 1];

        primary.frequency.cancelScheduledValues(now);
        primary.frequency.setTargetAtTime(baseFrequency, now, 3.4);
        secondary.frequency.cancelScheduledValues(now);
        secondary.frequency.setTargetAtTime(baseFrequency * 2, now, 3.8);
      });

      const root = chord[0] - 24;
      droneOscillator.frequency.cancelScheduledValues(now);
      droneOscillator.frequency.setTargetAtTime(midiToFrequency(root), now, 5.2);

      padFilter.frequency.cancelScheduledValues(now);
      padFilter.frequency.setTargetAtTime(FILTER_TARGETS[index], now, 4.2);
    };

    let currentChordIndex = 0;
    applyChord(currentChordIndex);

    padOscillators.forEach((oscillator) => oscillator.start());
    droneOscillator.start();
    noiseSource.start();
    lfo.start();

    const chordTimer = window.setInterval(() => {
      currentChordIndex = (currentChordIndex + 1) % AMBIENT_CHORDS.length;
      applyChord(currentChordIndex);
      if (ambientAudioRef.current) {
        ambientAudioRef.current.currentChordIndex = currentChordIndex;
      }
    }, 14000);

    const shimmerTimer = window.setInterval(() => {
      const active = ambientAudioRef.current;
      if (!active) return;

      const chord = AMBIENT_CHORDS[active.currentChordIndex];
      const shimmerMidi = chord[1 + Math.floor(Math.random() * (chord.length - 1))] + 12;
      const now = active.context.currentTime;

      const shimmerOsc = active.context.createOscillator();
      const shimmerGain = active.context.createGain();
      shimmerOsc.type = "sine";
      shimmerOsc.frequency.value = midiToFrequency(shimmerMidi);

      shimmerGain.gain.setValueAtTime(0.0001, now);
      shimmerGain.gain.linearRampToValueAtTime(0.03, now + 0.45);
      shimmerGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.3);

      shimmerOsc.connect(shimmerGain);
      shimmerGain.connect(active.reverb);
      shimmerGain.connect(active.delay);

      shimmerOsc.start(now);
      shimmerOsc.stop(now + 3.4);
      shimmerOsc.onended = () => {
        shimmerOsc.disconnect();
        shimmerGain.disconnect();
      };
    }, 6800);

    if (context.state === "suspended") {
      try {
        await context.resume();
      } catch {
        // Browser may require user gesture; unlock handler below will retry
      }
    }

    masterGain.gain.setTargetAtTime(0.12, context.currentTime + 0.1, 2.4);

    ambientAudioRef.current = {
      context,
      padOscillators,
      padGains,
      padFilter,
      padMix,
      droneOscillator,
      droneGain,
      droneFilter,
      noiseSource,
      noiseFilter,
      noiseGain,
      masterGain,
      highPass,
      compressor,
      reverb,
      reverbGain,
      delay,
      delayFeedback,
      delayGain,
      lfo,
      lfoGain,
      chordTimer,
      shimmerTimer,
      currentChordIndex,
    };
  }, [musicEnabled]);

  const ensureAmbientMusicPlaying = useCallback(async () => {
    if (!musicEnabled) return;

    if (!ambientAudioRef.current) {
      await startAmbientMusic();
    }

    const ambient = ambientAudioRef.current;
    if (ambient && ambient.context.state === "suspended") {
      await ambient.context.resume().catch(() => {});
    }
  }, [musicEnabled, startAmbientMusic]);

  // Start ambient soundtrack during onboarding and stop it when exiting.
  useEffect(() => {
    const shouldPlayMusic =
      musicEnabled && onboarding.state !== "dormant" && onboarding.state !== "transitioning";

    if (shouldPlayMusic) {
      void ensureAmbientMusicPlaying();
    } else {
      stopAmbientMusic();
    }
  }, [musicEnabled, onboarding.state, ensureAmbientMusicPlaying, stopAmbientMusic]);

  // Ensure audio starts once user interacts (for autoplay-restricted environments).
  useEffect(() => {
    if (!musicEnabled) return;

    const unlockAudio = () => {
      void ensureAmbientMusicPlaying();
    };

    const resumeOnFocus = () => {
      void ensureAmbientMusicPlaying();
    };

    window.addEventListener("pointerdown", unlockAudio);
    window.addEventListener("mousedown", unlockAudio);
    window.addEventListener("keydown", unlockAudio);
    window.addEventListener("focus", resumeOnFocus);

    const retryTimer = window.setInterval(() => {
      const ambient = ambientAudioRef.current;
      if (!ambient || ambient.context.state !== "running") {
        void ensureAmbientMusicPlaying();
      }
    }, 2000);

    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("mousedown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
      window.removeEventListener("focus", resumeOnFocus);
      window.clearInterval(retryTimer);
    };
  }, [musicEnabled, ensureAmbientMusicPlaying]);

  // Cleanup audio resources on unmount.
  useEffect(() => {
    return () => {
      stopAmbientMusic();
    };
  }, [stopAmbientMusic]);

  const toggleThemeMode = useCallback(() => {
    setThemeMode((currentMode) => {
      const nextMode = currentMode === "light" ? "dark" : "light";
      const root = document.documentElement;
      root.classList.remove("theme-light", "theme-dark");
      if (nextMode === "light") {
        root.classList.add("theme-light");
      }

      if (window.electronAPI?.saveAppearanceSettings) {
        void window.electronAPI
          .saveAppearanceSettings({ themeMode: nextMode })
          .catch((error) => console.error("Failed to save onboarding theme preference:", error));
      }

      return nextMode;
    });
  }, []);

  const toggleMusicEnabled = useCallback(() => {
    setMusicEnabled((enabled) => {
      const nextEnabled = !enabled;
      if (!nextEnabled) {
        stopAmbientMusic();
      }
      return nextEnabled;
    });
  }, [stopAmbientMusic]);

  // Handle awakening animation
  useEffect(() => {
    if (onboarding.state === "awakening") {
      const timer = setTimeout(() => {
        onboarding.onAwakeningComplete();
      }, 2000);
      return () => clearTimeout(timer);
    }
  }, [onboarding.state, onboarding.onAwakeningComplete]);

  const handleContinueFromRecap = useCallback(() => {
    setVoiceError(null);
    setInputValue("");
    onboarding.continueFromRecap();
  }, [onboarding]);

  const handleConfidencePromptSubmit = useCallback(() => {
    if ("prompt" in exitRef.current || onboarding.preparingFirstResult) return;
    const action = firstTaskAction(inputValue, workspaceId ?? null, initialDraft);
    if (!action) return;
    firstDraftRef.current = inputValue;
    exitRef.current = action;
    setVoiceError(null);
    if (onboarding.state === "first_result") {
      void onboarding.startFirstResult().then((route) => {
        if (exitRef.current !== action) return;
        // Without a route the page stays open for connecting one, and starting takes a new click.
        exitRef.current = route && "prompt" in action ? { ...action, route } : { kind: "cancel" };
      });
    } else onboarding.completeOnboarding();
  }, [inputValue, workspaceId, initialDraft, onboarding]);

  const cancelFirstTask = () => {
    exitRef.current = { kind: "cancel" };
    onboarding.goBack();
  };

  const skipProvider = () => {
    exitRef.current = { kind: "explore" };
    void onboarding.skipLLMSetup();
  };

  // Handle input submission
  const handleInputSubmit = useCallback(() => {
    if (!inputValue.trim() && onboarding.state === "ask_name") {
      // Allow empty name (will use default)
      onboarding.submitName("");
      setInputValue("");
      return;
    }

    if (onboarding.state === "ask_name") {
      onboarding.submitName(inputValue);
      setInputValue("");
    } else if (onboarding.state === "llm_api_key") {
      onboarding.submitApiKey(inputValue);
      setInputValue("");
    } else if (onboarding.state === "final_try" || onboarding.state === "first_result") {
      handleConfidencePromptSubmit();
    }
  }, [inputValue, onboarding, handleConfidencePromptSubmit]);

  // Handle key press
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleInputSubmit();
    }
  };

  // Handle voice button click
  const handleVoiceClick = () => {
    setVoiceError(null);
    if (voiceInput.state === "recording") {
      voiceInput.stopRecording();
    } else if (voiceInput.state === "idle") {
      voiceInput.startRecording();
    }
  };

  const isMicrophonePermissionError =
    !!voiceError &&
    (voiceError.toLowerCase().includes("microphone access is blocked") ||
      voiceError.toLowerCase().includes("not-allowed") ||
      voiceError.toLowerCase().includes("service-not-allowed"));
  const isSpeechServiceUnavailableError =
    !!voiceError &&
    (voiceError.toLowerCase().includes("speech recognition service is unavailable") ||
      voiceError.toLowerCase().includes("system speech recognition is unavailable") ||
      voiceError.toLowerCase().includes("speech recognition error: network"));

  const getOpenSettingsErrorMessage = (error: unknown, fallback: string): string => {
    const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";

    if (raw.includes("No handler registered for 'system:openSettings'")) {
      return t("onboarding.voice.restartAppError");
    }

    return fallback;
  };

  const openMicrophoneSettings = useCallback(() => {
    const maybeOpenSystemSettings = (
      window.electronAPI as typeof window.electronAPI & {
        openSystemSettings?: (
          target: "microphone" | "dictation",
        ) => Promise<{ success: boolean; error?: string }>;
      }
    ).openSystemSettings;

    if (!maybeOpenSystemSettings) {
      setVoiceError(t("onboarding.voice.openSettingsError"));
      return;
    }

    void maybeOpenSystemSettings("microphone")
      .then((result) => {
        if (!result?.success) {
          setVoiceError(
            getOpenSettingsErrorMessage(result?.error, t("onboarding.voice.openSettingsError")),
          );
        }
      })
      .catch((error) => {
        setVoiceError(getOpenSettingsErrorMessage(error, t("onboarding.voice.openSettingsError")));
      });
  }, []);

  const renderVoiceRecoveryHelp = () => {
    if (isMicrophonePermissionError) {
      return (
        <div className="onboarding-voice-help" role="note">
          {t("onboarding.voice.microphonePermissionHelp").map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      );
    }

    if (isSpeechServiceUnavailableError) {
      return (
        <div className="onboarding-voice-help" role="note">
          {t("onboarding.voice.speechServiceHelp").map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      );
    }

    return null;
  };

  // Determine orb state
  const getOrbState = () => {
    if (onboarding.state === "dormant") return "dormant";
    if (onboarding.state === "awakening") return "awakening";
    if (onboarding.state === "transitioning") return "transitioning";
    if (voiceInput.state === "recording") return "listening";
    return "breathing";
  };

  const toggleAssistantTrait = useCallback(
    (traitId: OnboardingAssistantTraitId) => {
      const selected = onboarding.data.assistantTraits.includes(traitId);
      const next = selected
        ? onboarding.data.assistantTraits.filter((item) => item !== traitId)
        : [...onboarding.data.assistantTraits, traitId];
      onboarding.updateData({
        assistantTraits: next.length > 0 ? next : ["adaptive"],
      });
    },
    [onboarding],
  );

  const toggleTimeDrain = useCallback(
    (timeDrainId: OnboardingTimeDrainId) => {
      const selected = onboarding.data.timeDrains.includes(timeDrainId);
      onboarding.updateData({
        timeDrains: selected
          ? onboarding.data.timeDrains.filter((item) => item !== timeDrainId)
          : [...onboarding.data.timeDrains, timeDrainId],
      });
    },
    [onboarding],
  );

  const togglePriority = useCallback(
    (priorityId: OnboardingPriorityId) => {
      const selected = onboarding.data.priorities.includes(priorityId);
      onboarding.updateData({
        priorities: selected
          ? onboarding.data.priorities.filter((item) => item !== priorityId)
          : [...onboarding.data.priorities, priorityId],
      });
    },
    [onboarding],
  );

  const selectResponseStyle = useCallback(
    (styleId: OnboardingResponseStyleId) => {
      onboarding.updateData({ responseStyle: styleId });
    },
    [onboarding],
  );

  const renderSelectionCards = <T extends string>(
    options: Array<{ id: T; title: string; description: string }>,
    selectedIds: T[],
    onToggle: (id: T) => void,
  ) => (
    <div className="onboarding-selection-grid">
      {options.map((option) => {
        const selected = selectedIds.includes(option.id);
        return (
          <button
            key={option.id}
            className={`onboarding-selection-card ${selected ? "selected" : ""}`}
            onClick={() => onToggle(option.id)}
            type="button"
          >
            <div className="onboarding-selection-card-header">
              <span className="onboarding-selection-card-title">{option.title}</span>
              <span className="onboarding-selection-card-check">{selected ? "✓" : ""}</span>
            </div>
            <span className="onboarding-selection-card-desc">{option.description}</span>
          </button>
        );
      })}
    </div>
  );

  const renderAssistantTraitStep = () => (
    <div className="onboarding-step-panel">
      {renderSelectionCards(
        ONBOARDING_ASSISTANT_TRAITS.map((option) => ({
          id: option.id,
          title: t(`onboarding.options.assistantTraits.${option.id}.title`),
          description: t(`onboarding.options.assistantTraits.${option.id}.description`),
        })),
        onboarding.data.assistantTraits,
        toggleAssistantTrait,
      )}
      <div className="onboarding-actions">
        <button
          className="onboarding-btn onboarding-btn-primary"
          lang={language}
          onClick={() => onboarding.submitAssistantTraits(onboarding.data.assistantTraits)}
        >
          {t("onboarding.controls.continueStep")}
        </button>
      </div>
    </div>
  );

  const renderUserProfileStep = () => (
    <div className="onboarding-step-panel onboarding-form-panel">
      <div className="onboarding-form-group">
        <label className="onboarding-form-label">
          {t("onboarding.steps.userProfile.nameLabel")}
        </label>
        <input
          className="onboarding-input"
          placeholder={t("onboarding.steps.userProfile.namePlaceholder")}
          value={profileNameDraft}
          onChange={(e) => setProfileNameDraft(e.target.value)}
        />
      </div>
      <div className="onboarding-form-group">
        <label className="onboarding-form-label">
          {t("onboarding.steps.userProfile.contextLabel")}
        </label>
        <textarea
          className="onboarding-textarea"
          placeholder={t("onboarding.steps.userProfile.contextPlaceholder")}
          value={profileContextDraft}
          onChange={(e) => setProfileContextDraft(e.target.value)}
          rows={5}
        />
      </div>
      <div className="onboarding-actions">
        <button
          className="onboarding-btn onboarding-btn-primary"
          lang={language}
          onClick={() => onboarding.submitUserProfile(profileNameDraft, profileContextDraft)}
          disabled={!profileNameDraft.trim()}
        >
          {t("onboarding.controls.continueStep")}
        </button>
      </div>
    </div>
  );

  const renderTasteStep = () => {
    const profile = taste.view?.profile;
    const refCount = profile?.references.length ?? 0;
    const ready = refCount >= TASTE_MIN_REFERENCES;
    return (
      <div className="onboarding-step-panel onboarding-taste-panel">
        {taste.available && !taste.loading && (
          <div lang={language} style={{ display: "contents" }}>
            <TasteEditor taste={taste} variant="onboarding" />
          </div>
        )}
        <div className="onboarding-actions">
          <button
            className="onboarding-btn onboarding-btn-secondary"
            lang={language}
            type="button"
            onClick={() => onboarding.submitTaste(true)}
          >
            {t("onboarding.controls.skipForNow")}
          </button>
          <button
            className="onboarding-btn onboarding-btn-primary"
            lang={language}
            type="button"
            onClick={() => onboarding.submitTaste(false)}
            disabled={!ready}
            title={
              ready
                ? undefined
                : t("onboarding.controls.saveMoreReferences", {
                    count: TASTE_MIN_REFERENCES - refCount,
                  })
            }
          >
            {t("onboarding.controls.continueStep")}
          </button>
        </div>
      </div>
    );
  };

  const renderTimeDrainsStep = () => {
    const showOther = onboarding.data.timeDrains.includes("other");
    return (
      <div className="onboarding-step-panel">
        {renderSelectionCards(
          ONBOARDING_TIME_DRAINS.map((option) => ({
            id: option.id,
            title: t(`onboarding.options.timeDrains.${option.id}.title`),
            description: t(`onboarding.options.timeDrains.${option.id}.description`),
          })),
          onboarding.data.timeDrains,
          toggleTimeDrain,
        )}
        {showOther && (
          <div className="onboarding-form-group">
            <label className="onboarding-form-label">
              {t("onboarding.steps.timeDrains.otherLabel")}
            </label>
            <input
              className="onboarding-input"
              placeholder={t("onboarding.steps.timeDrains.otherPlaceholder")}
              value={timeDrainsOtherDraft}
              onChange={(e) => setTimeDrainsOtherDraft(e.target.value)}
            />
          </div>
        )}
        <div className="onboarding-actions">
          <button
            className="onboarding-btn onboarding-btn-primary"
            lang={language}
            onClick={() =>
              onboarding.submitTimeDrains(onboarding.data.timeDrains, timeDrainsOtherDraft)
            }
            disabled={
              onboarding.data.timeDrains.length === 0 || (showOther && !timeDrainsOtherDraft.trim())
            }
          >
            {t("onboarding.controls.continueStep")}
          </button>
        </div>
      </div>
    );
  };

  const renderPrioritiesStep = () => {
    const showOther = onboarding.data.priorities.includes("other");
    return (
      <div className="onboarding-step-panel">
        {renderSelectionCards(
          ONBOARDING_PRIORITIES.map((option) => ({
            id: option.id,
            title: t(`onboarding.options.priorities.${option.id}.title`),
            description: t(`onboarding.options.priorities.${option.id}.description`),
          })),
          onboarding.data.priorities,
          togglePriority,
        )}
        {showOther && (
          <div className="onboarding-form-group">
            <label className="onboarding-form-label">
              {t("onboarding.steps.priorities.otherLabel")}
            </label>
            <input
              className="onboarding-input"
              placeholder={t("onboarding.steps.priorities.otherPlaceholder")}
              value={prioritiesOtherDraft}
              onChange={(e) => setPrioritiesOtherDraft(e.target.value)}
            />
          </div>
        )}
        <div className="onboarding-actions">
          <button
            className="onboarding-btn onboarding-btn-primary"
            lang={language}
            onClick={() =>
              onboarding.submitPriorities(onboarding.data.priorities, prioritiesOtherDraft)
            }
            disabled={
              onboarding.data.priorities.length === 0 || (showOther && !prioritiesOtherDraft.trim())
            }
          >
            {t("onboarding.controls.continueStep")}
          </button>
        </div>
      </div>
    );
  };

  const renderToolsStep = () => (
    <div className="onboarding-step-panel onboarding-form-panel">
      <div className="onboarding-form-group">
        <label className="onboarding-form-label">{t("onboarding.steps.tools.label")}</label>
        <textarea
          className="onboarding-textarea"
          placeholder={t("onboarding.steps.tools.placeholder")}
          value={workflowToolsDraft}
          onChange={(e) => setWorkflowToolsDraft(e.target.value)}
          rows={4}
        />
      </div>
      <div className="onboarding-actions">
        <button
          className="onboarding-btn onboarding-btn-primary"
          lang={language}
          onClick={() => onboarding.submitWorkflowTools(workflowToolsDraft)}
          disabled={!workflowToolsDraft.trim()}
        >
          {t("onboarding.controls.continueStep")}
        </button>
        <button
          className="onboarding-btn onboarding-btn-secondary"
          lang={language}
          onClick={() => {
            setWorkflowToolsDraft("");
            onboarding.submitWorkflowTools("");
          }}
        >
          {t("onboarding.controls.skipStep")}
        </button>
      </div>
    </div>
  );

  const renderResponseStyleStep = () => {
    const selected = onboarding.data.responseStyle || "depends";
    return (
      <div className="onboarding-step-panel">
        {renderSelectionCards(
          ONBOARDING_RESPONSE_STYLES.map((option) => ({
            id: option.id,
            title: t(`onboarding.options.responseStyles.${option.id}.title`),
            description: t(`onboarding.options.responseStyles.${option.id}.description`),
          })),
          [selected],
          (styleId) => selectResponseStyle(styleId),
        )}
        {selected === "custom" && (
          <div className="onboarding-form-group">
            <label className="onboarding-form-label">
              {t("onboarding.steps.responseStyle.customLabel")}
            </label>
            <input
              className="onboarding-input"
              placeholder={t("onboarding.steps.responseStyle.customPlaceholder")}
              value={responseStyleCustomDraft}
              onChange={(e) => setResponseStyleCustomDraft(e.target.value)}
            />
          </div>
        )}
        <div className="onboarding-actions">
          <button
            className="onboarding-btn onboarding-btn-primary"
            lang={language}
            onClick={() => onboarding.submitResponseStyle(selected, responseStyleCustomDraft)}
            disabled={selected === "custom" && !responseStyleCustomDraft.trim()}
          >
            {t("onboarding.controls.continueStep")}
          </button>
        </div>
      </div>
    );
  };

  const renderAdditionalGuidanceStep = () => (
    <div className="onboarding-step-panel onboarding-form-panel">
      <div className="onboarding-form-group">
        <label className="onboarding-form-label">
          {t("onboarding.steps.additionalGuidance.label")}
        </label>
        <textarea
          className="onboarding-textarea"
          placeholder={t("onboarding.steps.additionalGuidance.placeholder")}
          value={additionalGuidanceDraft}
          onChange={(e) => setAdditionalGuidanceDraft(e.target.value)}
          rows={4}
        />
      </div>
      <div className="onboarding-actions">
        <button
          className="onboarding-btn onboarding-btn-primary"
          lang={language}
          onClick={() => onboarding.submitAdditionalGuidance(additionalGuidanceDraft)}
        >
          {t("onboarding.controls.continueStep")}
        </button>
      </div>
    </div>
  );

  // Render work style buttons
  const renderWorkStyleButtons = () => (
    <div className="onboarding-actions">
      <button
        className="onboarding-btn onboarding-btn-secondary"
        type="button"
        onClick={() => onboarding.submitWorkStyle("planner")}
      >
        {t("onboarding.steps.workStyle.planner")}
      </button>
      <button
        className="onboarding-btn onboarding-btn-secondary"
        type="button"
        onClick={() => onboarding.submitWorkStyle("flexible")}
      >
        {t("onboarding.steps.workStyle.flexible")}
      </button>
    </div>
  );

  const renderVoiceOptions = () => (
    <div className="onboarding-actions">
      <button
        className="onboarding-btn onboarding-btn-primary"
        type="button"
        onClick={() => onboarding.submitVoicePreference(true)}
      >
        {t("onboarding.steps.voice.enable")}
      </button>
      <button
        className="onboarding-btn onboarding-btn-secondary"
        type="button"
        onClick={() => onboarding.submitVoicePreference(false)}
      >
        {t("onboarding.steps.voice.notNow")}
      </button>
      <div
        style={{
          marginTop: 12,
          color: "var(--onboarding-warm-white)",
          opacity: 0.7,
          fontSize: "0.9rem",
          textAlign: "center",
        }}
      >
        {t("onboarding.steps.voice.changeLater")}
      </div>
    </div>
  );

  const renderCapabilityPillars = () => (
    <div
      className="onboarding-capability-strip"
      aria-label={t("onboarding.steps.capabilities.ariaLabel")}
    >
      <div className="onboarding-capability-label">
        {t("onboarding.steps.capabilities.heading")}
      </div>
      <div className="onboarding-capability-pills">
        {t("onboarding.steps.capabilities.pillars").map((item) => (
          <span key={item} className="onboarding-capability-pill">
            {item}
          </span>
        ))}
      </div>
      {onboarding.showIntroContinue && (
        <button
          type="button"
          className="onboarding-btn-primary onboarding-intro-continue"
          lang={language}
          onClick={onboarding.continueFromIntro}
        >
          {t("onboarding.controls.continueStep")}
        </button>
      )}
    </div>
  );

  const greetingLines = t("onboarding.script.greeting");
  const showCapabilityPillarsOnce =
    onboarding.state === "greeting" &&
    onboarding.currentText === greetingLines[greetingLines.length - 1];

  const renderMemoryTrustStep = () => (
    <div className="onboarding-memory-trust">
      <p className="onboarding-memory-trust-copy">{t("onboarding.steps.memoryTrust.heading")}</p>
      <ul className="onboarding-memory-trust-list">
        <li>{t("onboarding.steps.memoryTrust.onDescription")}</li>
        <li>{t("onboarding.steps.memoryTrust.offDescription")}</li>
        <li>{t("onboarding.steps.memoryTrust.reviewDescription")}</li>
      </ul>
      <button
        className={`onboarding-memory-toggle ${onboarding.data.memoryEnabled ? "enabled" : ""}`}
        role="switch"
        aria-checked={onboarding.data.memoryEnabled}
        onClick={() => onboarding.setMemoryTrustChoice(!onboarding.data.memoryEnabled)}
      >
        <span className="onboarding-memory-toggle-track">
          <span className="onboarding-memory-toggle-knob" />
        </span>
        <span className="onboarding-memory-toggle-label">
          {onboarding.data.memoryEnabled
            ? t("onboarding.steps.memoryTrust.onLabel")
            : t("onboarding.steps.memoryTrust.offLabel")}
        </span>
      </button>
      <div className="onboarding-actions" style={{ marginTop: 20 }}>
        <button
          className="onboarding-btn onboarding-btn-primary"
          onClick={() => onboarding.submitMemoryTrust(onboarding.data.memoryEnabled)}
        >
          {onboarding.data.memoryEnabled
            ? t("onboarding.steps.memoryTrust.continueOn")
            : t("onboarding.steps.memoryTrust.continueOff")}
        </button>
      </div>
    </div>
  );

  // Render style implications with countdown and change option
  const renderStyleImplications = () => {
    const implications =
      onboarding.data.workStyle === "planner"
        ? t("onboarding.script.styleImplicationsPlanner")
        : t("onboarding.script.styleImplicationsFlexible");

    return (
      <div className="onboarding-style-implications">
        <div className="onboarding-implications-list">
          {implications.map((item, index) => (
            <div key={index} className="onboarding-implication-item">
              {item}
            </div>
          ))}
        </div>
        <div className="onboarding-implications-footer">
          <button
            className="onboarding-btn onboarding-btn-secondary onboarding-btn-sm"
            onClick={onboarding.changeWorkStyle}
          >
            {t("onboarding.steps.styleImplications.change")}
          </button>
          <span className="onboarding-countdown">
            {t("onboarding.steps.styleImplications.continuingIn", {
              seconds: onboarding.styleCountdown,
            })}
          </span>
        </div>
      </div>
    );
  };

  const renderPersonalizedRecap = () => {
    // Display-only localized titles; the summaries sent to the agent stay English in
    // src/shared/onboarding.ts.
    const assistantTraitLabels = uniqueOnboardingIds(onboarding.data.assistantTraits).map((id) =>
      t(`onboarding.options.assistantTraits.${id}.title`),
    );
    const timeDrains = uniqueOnboardingIds(onboarding.data.timeDrains)
      .filter((id) => id !== "other")
      .map((id) => t(`onboarding.options.timeDrains.${id}.title`));
    if (onboarding.data.timeDrains.includes("other") && onboarding.data.timeDrainsOther.trim()) {
      timeDrains.push(onboarding.data.timeDrainsOther.trim());
    }
    const priorities = uniqueOnboardingIds(onboarding.data.priorities)
      .filter((id) => id !== "other")
      .map((id) => t(`onboarding.options.priorities.${id}.title`));
    if (onboarding.data.priorities.includes("other") && onboarding.data.prioritiesOther.trim()) {
      priorities.push(onboarding.data.prioritiesOther.trim());
    }
    const responseStyleLabel = (() => {
      const style = onboarding.data.responseStyle;
      if (style === "custom") {
        return (
          onboarding.data.responseStyleCustom.trim() || t("onboarding.recap.customStyleFallback")
        );
      }
      if (style === "short" || style === "detailed" || style === "depends") {
        return t(`onboarding.options.responseStyles.${style}.title`);
      }
      return t("onboarding.recap.notSetYet");
    })();
    // Onboarding sets up an OpenAI-compatible route only for a detected LM Studio, which runs
    // on this computer; without this it read "openai-compatible · Gateway".
    const isLmStudio =
      onboarding.data.selectedProvider === "openai-compatible" &&
      Boolean(onboarding.data.detectedLmStudioModel);
    const providerName = onboarding.data.selectedProvider
      ? onboarding.data.selectedProvider === "openai" && !onboarding.data.apiKey
        ? "ChatGPT"
        : isLmStudio
          ? "LM Studio"
          : PROVIDERS.find((provider) => provider.id === onboarding.data.selectedProvider)?.name ||
            getModelAccessDescriptor(onboarding.data.selectedProvider).name
      : onboarding.usesClaudeCode
        ? "Claude Code"
        : t("onboarding.recap.notConfigured");
    const providerAccess = onboarding.data.selectedProvider
      ? onboarding.data.selectedProvider === "openai" && !onboarding.data.apiKey
        ? t("onboarding.recap.accountSignIn")
        : isLmStudio
          ? t("onboarding.providers.accessLabels.local")
          : t(
              `onboarding.providers.accessLabels.${getModelAccessDescriptor(onboarding.data.selectedProvider).kind}`,
            )
      : onboarding.usesClaudeCode
        ? "Its own sign-in"
        : t("onboarding.recap.connectLater");
    const workStyleLabel =
      onboarding.data.workStyle === "planner"
        ? t("onboarding.steps.workStyle.planner")
        : onboarding.data.workStyle === "flexible"
          ? t("onboarding.steps.workStyle.flexible")
          : t("onboarding.recap.notSetYet");
    const memoryLabel = onboarding.data.memoryEnabled
      ? t("onboarding.recap.memoryOn")
      : t("onboarding.recap.memoryOff");
    const voiceLabel =
      onboarding.data.voiceEnabled === null
        ? t("onboarding.recap.notSetYet")
        : onboarding.data.voiceEnabled
          ? t("onboarding.recap.voiceEnabled")
          : t("onboarding.recap.voiceDisabled");
    const hasWorkContext = Boolean(
      onboarding.data.userContext.trim() || onboarding.data.workflowTools.trim(),
    );
    const hasFocusMap = timeDrains.length > 0 || priorities.length > 0;
    const hasResponseGuidance = Boolean(
      onboarding.data.responseStyle !== "depends" || onboarding.data.additionalGuidance.trim(),
    );
    const hasOperatingMode = Boolean(
      onboarding.data.workStyle || onboarding.data.voiceEnabled !== null,
    );

    const renderEditButton = (
      label: string,
      target: Parameters<typeof onboarding.editRecapSection>[0],
    ) => (
      <button
        type="button"
        className="onboarding-recap-edit-btn"
        onClick={() => onboarding.editRecapSection(target)}
      >
        {label}
      </button>
    );

    return (
      <div className="onboarding-recap">
        <div className="onboarding-recap-hero">
          <div className="onboarding-recap-header">
            <span className="onboarding-recap-eyebrow">{t("onboarding.recap.eyebrow")}</span>
            <h2>{t("onboarding.recap.heading")}</h2>
            <p>{t("onboarding.recap.description")}</p>
          </div>
          <div
            className="onboarding-recap-provider-badge"
            aria-label={t("onboarding.recap.providerBadgeAriaLabel", {
              name: providerName,
              access: providerAccess,
            })}
          >
            <span aria-hidden="true" />
            {providerName} · {providerAccess}
          </div>
        </div>

        <div className="onboarding-recap-scroll" tabIndex={0}>
          <div
            className="onboarding-recap-status-grid"
            aria-label={t("onboarding.recap.statusAriaLabel")}
          >
            <div className="onboarding-recap-status-item">
              <span>{t("onboarding.recap.assistantLabel")}</span>
              <strong>{onboarding.data.assistantName || "CoWork"}</strong>
            </div>
            <div className="onboarding-recap-status-item">
              <span>{t("onboarding.recap.memoryLabel")}</span>
              <strong>{memoryLabel}</strong>
            </div>
            <div className="onboarding-recap-status-item">
              <span>{t("onboarding.recap.modeLabel")}</span>
              <strong>{workStyleLabel}</strong>
            </div>
          </div>

          <div
            className="onboarding-recap-card-grid"
            aria-label={t("onboarding.recap.cardGridAriaLabel")}
          >
            <section className="onboarding-recap-card onboarding-recap-card-featured">
              <div className="onboarding-recap-card-copy">
                <span className="onboarding-recap-row-label">
                  {t("onboarding.recap.assistantLabel")}
                </span>
                <strong>{onboarding.data.assistantName || "CoWork"}</strong>
                <p>{assistantTraitsSummaryText(language, assistantTraitLabels)}</p>
              </div>
              <div className="onboarding-recap-edit-actions">
                {renderEditButton(t("onboarding.recap.editName"), "name")}
                {renderEditButton(t("onboarding.recap.editTraits"), "assistant_traits")}
              </div>
            </section>

            <section className="onboarding-recap-card">
              <div className="onboarding-recap-card-copy">
                <span className="onboarding-recap-row-label">
                  {t("onboarding.recap.modelAccessLabel")}
                </span>
                <strong>{providerName}</strong>
                <p>
                  {onboarding.data.selectedProvider
                    ? t("onboarding.recap.modelAccessDescription", { access: providerAccess })
                    : onboarding.usesClaudeCode
                      ? "New sessions run in your own Claude Code."
                      : t("onboarding.recap.modelAccessEmptyDescription")}
                </p>
              </div>
              <div className="onboarding-recap-edit-actions">
                {renderEditButton(t("onboarding.recap.editChange"), "model")}
              </div>
            </section>

            <section className="onboarding-recap-card">
              <div className="onboarding-recap-card-copy">
                <span className="onboarding-recap-row-label">
                  {t("onboarding.recap.memoryLabel")}
                </span>
                <strong>{memoryLabel}</strong>
                <p>
                  {onboarding.data.memoryEnabled
                    ? t("onboarding.recap.memoryOnDescription")
                    : t("onboarding.recap.memoryOffDescription")}
                </p>
              </div>
              <div className="onboarding-recap-edit-actions">
                {renderEditButton(t("onboarding.recap.editChange"), "memory")}
              </div>
            </section>

            {hasWorkContext && (
              <section className="onboarding-recap-card">
                <div className="onboarding-recap-card-copy">
                  <span className="onboarding-recap-row-label">
                    {t("onboarding.recap.workContextLabel")}
                  </span>
                  <strong>{onboarding.data.userName || t("onboarding.recap.userFallback")}</strong>
                  <p>{onboarding.data.userContext || onboarding.data.workflowTools}</p>
                </div>
                <div className="onboarding-recap-edit-actions">
                  {renderEditButton(t("onboarding.recap.editProfile"), "user_profile")}
                  {renderEditButton(t("onboarding.recap.editTools"), "tools")}
                </div>
              </section>
            )}

            {hasFocusMap && (
              <section className="onboarding-recap-card">
                <div className="onboarding-recap-card-copy">
                  <span className="onboarding-recap-row-label">
                    {t("onboarding.recap.focusLabel")}
                  </span>
                  <strong>
                    {priorities.join(", ") || t("onboarding.recap.prioritiesFallback")}
                  </strong>
                  <p>
                    {timeDrains.length > 0
                      ? t("onboarding.recap.timeDrainsSummary", { drains: timeDrains.join(", ") })
                      : t("onboarding.recap.prioritiesReady")}
                  </p>
                </div>
                <div className="onboarding-recap-edit-actions">
                  {renderEditButton(t("onboarding.recap.editDrains"), "time_drains")}
                  {renderEditButton(t("onboarding.recap.editPriorities"), "priorities")}
                </div>
              </section>
            )}

            {(hasResponseGuidance || hasOperatingMode) && (
              <section className="onboarding-recap-card">
                <div className="onboarding-recap-card-copy">
                  <span className="onboarding-recap-row-label">
                    {t("onboarding.recap.workingStyleLabel")}
                  </span>
                  <strong>{hasResponseGuidance ? responseStyleLabel : workStyleLabel}</strong>
                  <p>
                    {[
                      hasOperatingMode
                        ? t("onboarding.recap.workStyleSummary", { label: workStyleLabel })
                        : null,
                      onboarding.data.voiceEnabled !== null
                        ? t("onboarding.recap.voiceSummary", { label: voiceLabel })
                        : null,
                      onboarding.data.additionalGuidance.trim() || null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <div className="onboarding-recap-edit-actions">
                  {renderEditButton(t("onboarding.recap.editStyle"), "response_style")}
                  {renderEditButton(t("onboarding.recap.editVoice"), "voice")}
                </div>
              </section>
            )}
          </div>

          {(!hasWorkContext || !hasFocusMap || !hasResponseGuidance || !hasOperatingMode) && (
            <div className="onboarding-recap-optional">
              <div>
                <span className="onboarding-recap-row-label">
                  {t("onboarding.recap.optionalPersonalizationLabel")}
                </span>
                <p>{t("onboarding.recap.optionalPersonalizationDescription")}</p>
              </div>
              <div className="onboarding-recap-edit-actions">
                {!hasWorkContext &&
                  renderEditButton(t("onboarding.recap.editAddProfile"), "user_profile")}
                {!hasFocusMap &&
                  renderEditButton(t("onboarding.recap.editAddPriorities"), "priorities")}
                {!hasResponseGuidance &&
                  renderEditButton(t("onboarding.recap.editSetStyle"), "response_style")}
                {!hasOperatingMode && renderEditButton(t("onboarding.recap.editWorkMode"), "style")}
              </div>
            </div>
          )}
        </div>

        <div className="onboarding-actions onboarding-recap-actions">
          <button
            className="onboarding-btn onboarding-btn-primary"
            onClick={handleContinueFromRecap}
          >
            {t("onboarding.recap.looksGood")}
          </button>
        </div>
      </div>
    );
  };

  const renderFinalTryPrompt = () => (
    <div className="onboarding-final-try">
      <p className="onboarding-final-try-copy">{t("onboarding.finalTry.headline")}</p>
      {draftNotice && <p role="alert">{draftNotice}</p>}

      <div className="onboarding-final-try-suggestions">
        {FINAL_TRY_SUGGESTIONS.map((mission) => (
          <button
            key={mission.id}
            className="onboarding-final-try-suggestion"
            onClick={() => {
              selectFinalTrySuggestion(mission.prompt, setInputValue, () => setVoiceError(null));
            }}
          >
            {t(mission.titleKey)}
          </button>
        ))}
      </div>

      <div className="onboarding-final-try-input-row">
        <textarea
          aria-label={t("onboarding.finalTry.inputAriaLabel")}
          rows={3}
          className="onboarding-input onboarding-final-try-input"
          placeholder={t("onboarding.finalTry.inputPlaceholder")}
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          autoFocus
        />
        {voiceInput.isConfigured && (
          <button
            className={`onboarding-final-try-voice-btn ${
              voiceInput.state === "recording" ? "recording" : ""
            }`}
            onClick={handleVoiceClick}
            disabled={voiceInput.state === "processing"}
            aria-label={t("onboarding.finalTry.voiceInputLabel")}
            title={t("onboarding.finalTry.voiceInputLabel")}
          >
            {voiceInput.state === "processing" ? (
              <svg
                className="onboarding-spinner"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="10" strokeDasharray="31.4" strokeDashoffset="10" />
              </svg>
            ) : (
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
            )}
          </button>
        )}
      </div>

      {voiceError && (
        <div className="onboarding-voice-error onboarding-final-try-voice-error" role="alert">
          {voiceError}
        </div>
      )}

      <div className="onboarding-actions onboarding-final-try-actions">
        <button
          className="onboarding-btn onboarding-btn-primary"
          onClick={handleConfidencePromptSubmit}
          disabled={!inputValue.trim()}
        >
          {firstTaskAction(inputValue, workspaceId ?? null, initialDraft)?.kind === "retry"
            ? t("onboarding.finalTry.retryTask")
            : t("onboarding.finalTry.startTask")}
        </button>
        <button
          className="onboarding-btn onboarding-btn-secondary"
          onClick={() => {
            exitRef.current = { kind: "explore" };
            onboarding.completeOnboarding();
          }}
        >
          {t("onboarding.finalTry.exploreCoWork")}
        </button>
      </div>

      <p className="onboarding-final-try-prompt">{t("onboarding.finalTry.nextStep")}</p>
    </div>
  );

  // Render provider selection: one no-key primary route, other sign-ins, then every key route.
  const renderProviders = () => {
    const signingIn = onboarding.accountSignInLoading;
    return (
      <div className={`onboarding-setup-section ${onboarding.showProviders ? "visible" : ""}`}>
        <FoundAccounts
          signingIn={false}
          disabled={signingIn !== null}
          onConnectChatGPT={() => void onboarding.signInWithAccount("chatgpt")}
          onClaudeCode={onboarding.confirmClaudeCode}
          onContinue={(account) =>
            account === "claude" ? onboarding.confirmClaudeCode() : onboarding.confirmChatGPT()
          }
        />
        <button
          type="button"
          className="onboarding-ai-primary-card onboarding-route-primary"
          onClick={() => void onboarding.signInWithAccount("openrouter")}
          disabled={signingIn !== null}
        >
          <span className="onboarding-ai-primary-title">
            {signingIn === "openrouter"
              ? t("onboarding.providers.openRouterWaiting")
              : t("onboarding.providers.openRouterContinue")}
          </span>
          <span className="onboarding-ai-primary-copy">
            {t("onboarding.providers.openRouterCopy")}
          </span>
        </button>
        <p className="onboarding-route-note">{t("onboarding.providers.routeNote")}</p>

        <div
          className="onboarding-route-row"
          role="group"
          aria-label={t("onboarding.providers.otherSignInsAriaLabel")}
        >
          <button
            type="button"
            className="onboarding-route-secondary"
            onClick={() => void onboarding.signInWithAccount("chatgpt")}
            disabled={signingIn !== null}
          >
            {signingIn === "chatgpt" ? t("onboarding.providers.chatgptWaiting") : "ChatGPT"}
          </button>
          <button
            type="button"
            className="onboarding-route-secondary"
            onClick={() => void onboarding.signInWithAccount("grok")}
            disabled={signingIn !== null}
          >
            {signingIn === "grok" ? t("onboarding.providers.grokWaiting") : "Grok"}
          </button>
          {onboarding.data.detectedOllamaModel && (
            <button
              type="button"
              className="onboarding-route-secondary"
              onClick={() => onboarding.acceptOllamaDetection()}
              disabled={signingIn !== null}
              title={t("onboarding.providers.useModelOnThisComputer", {
                model: onboarding.data.detectedOllamaModel,
              })}
            >
              {t("onboarding.providers.localOllama")}
            </button>
          )}
          {onboarding.data.detectedLmStudioModel && (
            <button
              type="button"
              className="onboarding-route-secondary"
              onClick={() => onboarding.acceptLmStudioDetection()}
              disabled={signingIn !== null}
              title={t("onboarding.providers.useModelOnThisComputer", {
                model: onboarding.data.detectedLmStudioModel,
              })}
            >
              {t("onboarding.providers.localLmStudio")}
            </button>
          )}
        </div>

        {onboarding.accountSignInError && (
          <div className="onboarding-test-result error" role="alert">
            <span>{onboarding.accountSignInError}</span>
          </div>
        )}

        <div className="onboarding-route-links">
          <button
            type="button"
            className="onboarding-route-link"
            aria-expanded={showKeyRoutes}
            onClick={() => setShowKeyRoutes((open) => !open)}
          >
            {t("onboarding.providers.useApiKey")}
          </button>
          <button type="button" className="onboarding-route-link" onClick={skipProvider}>
            {t("onboarding.providers.exploreWithoutAi")}
          </button>
        </div>

        {showKeyRoutes && (
          <>
            <div className="onboarding-provider-heading">
              {t("onboarding.providers.keyRoutesHeading")}
            </div>
            <div className="onboarding-provider-pills">
              {PROVIDERS.map((provider) => (
                <button
                  key={provider.id}
                  className={`onboarding-provider-pill ${
                    onboarding.data.selectedProvider === provider.id ? "selected" : ""
                  }`}
                  onClick={() => onboarding.selectProvider(provider.id)}
                >
                  <span className="onboarding-provider-name">{provider.name}</span>
                  <span className="onboarding-provider-badge">
                    {t(
                      `onboarding.providers.accessLabels.${getModelAccessDescriptor(provider.id).kind}`,
                    )}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    );
  };

  // Render API key input
  const renderApiKeyInput = () => {
    const provider = onboarding.data.selectedProvider;
    const keySite = provider ? PROVIDER_KEY_SITES[provider] : undefined;
    const keyNote = provider === "zai" ? t("onboarding.providers.keyNotes.zai") : undefined;

    return (
      <div className={`onboarding-api-input-section ${onboarding.showApiInput ? "visible" : ""}`}>
        {keySite && (
          <p className="onboarding-api-hint">
            {t("onboarding.providers.getKeyFrom")}{" "}
            <a href={keySite.url} target="_blank" rel="noopener noreferrer">
              {keySite.label}
            </a>
            {keyNote ? ` ${keyNote}` : ""}
          </p>
        )}
        <div className="onboarding-input-container">
          <input
            type="password"
            className="onboarding-input"
            placeholder={t("onboarding.providers.pasteApiKey")}
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            autoFocus
          />
          <div className="onboarding-actions">
            <button
              className="onboarding-btn onboarding-btn-primary"
              onClick={handleInputSubmit}
              disabled={!inputValue.trim()}
            >
              {t("onboarding.providers.connect")}
            </button>
            <button
              className="onboarding-btn onboarding-btn-secondary"
              lang={language}
              onClick={skipProvider}
            >
              {t("onboarding.controls.skipStep")}
            </button>
          </div>
        </div>
        {onboarding.testResult && !onboarding.testResult.success && (
          <div className="onboarding-test-result error">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="15" y1="9" x2="9" y2="15" />
              <line x1="9" y1="9" x2="15" y2="15" />
            </svg>
            <span>{onboarding.testResult.error || t("onboarding.script.connectionFailed")}</span>
          </div>
        )}
      </div>
    );
  };

  // Render name input
  const renderNameInput = () => (
    <div className="onboarding-input-container">
      {inputMode === "voice" && voiceInput.isConfigured ? (
        <>
          <button
            className={`onboarding-voice-btn ${
              voiceInput.state === "recording"
                ? "recording"
                : voiceInput.state === "processing"
                  ? "processing"
                  : ""
            }`}
            onClick={handleVoiceClick}
            disabled={voiceInput.state === "processing"}
          >
            {voiceInput.state === "processing" ? (
              <svg
                className="onboarding-spinner"
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="10" strokeDasharray="31.4" strokeDashoffset="10" />
              </svg>
            ) : voiceInput.state === "recording" ? (
              <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
            ) : (
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
            )}
          </button>
          {inputValue && (
            <div style={{ marginTop: 16, color: "var(--onboarding-warm-white)", fontSize: "1rem" }}>
              "{inputValue}"
            </div>
          )}
          {inputValue && (
            <button
              className="onboarding-btn onboarding-btn-primary"
              onClick={handleInputSubmit}
              style={{ marginTop: 16 }}
            >
              {t("onboarding.steps.nameInput.voiceConfirm")}
            </button>
          )}
          {voiceError && (
            <div className="onboarding-voice-error" role="alert">
              {voiceError}
            </div>
          )}
          {renderVoiceRecoveryHelp()}
          {isMicrophonePermissionError && (
            <button
              className="onboarding-btn onboarding-btn-secondary onboarding-btn-sm onboarding-voice-fix-btn"
              onClick={openMicrophoneSettings}
            >
              {t("onboarding.voice.openMicrophoneSettings")}
            </button>
          )}
          {isSpeechServiceUnavailableError && (
            <button
              className="onboarding-btn onboarding-btn-secondary onboarding-btn-sm onboarding-voice-fix-btn"
              onClick={openMicrophoneSettings}
            >
              {t("onboarding.voice.openMicrophoneSettings")}
            </button>
          )}
          <button className="onboarding-mode-toggle" onClick={() => setInputMode("keyboard")}>
            {t("onboarding.steps.nameInput.typeInstead")}
          </button>
        </>
      ) : (
        <>
          <input
            className="onboarding-input"
            placeholder={t("onboarding.steps.nameInput.placeholder")}
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            autoFocus
          />
          <button
            className="onboarding-btn onboarding-btn-primary"
            lang={language}
            onClick={handleInputSubmit}
            style={{ marginTop: 16 }}
          >
            {inputValue.trim()
              ? t("onboarding.controls.continueStep")
              : t("onboarding.controls.skipStep")}
          </button>
          {voiceInput.isConfigured && (
            <button
              className="onboarding-mode-toggle"
              onClick={() => {
                setVoiceError(null);
                setInputMode("voice");
              }}
            >
              {t("onboarding.steps.nameInput.useVoice")}
            </button>
          )}
        </>
      )}
    </div>
  );

  return (
    <div
      className={`cinematic-onboarding ${isWelcome ? "welcome-page " : ""}onboarding-state-${onboarding.state} ${
        onboarding.state === "transitioning" ? "transitioning" : ""
      }`}
      lang={language}
    >
      {/* Ambient background */}
      <div className="onboarding-ambient" />

      {onboarding.canGoBack && (
        <button
          className="onboarding-back-btn"
          lang={language}
          onClick={cancelFirstTask}
          aria-label={t("onboarding.controls.backAriaLabel")}
          title={t("onboarding.controls.back")}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
      )}

      <div className="onboarding-top-right-controls">
        {!isWelcome && (
          <button
            className="onboarding-skip-btn"
            lang={language}
            onClick={() => {
              exitRef.current = { kind: "skip" };
              onboarding.exitOnboarding();
            }}
            aria-label={t("onboarding.controls.skip")}
            title={t("onboarding.controls.skip")}
            type="button"
          >
            {t("onboarding.controls.skip")}
          </button>
        )}

        <div className="onboarding-control-btn-wrap">
          <button
            className="onboarding-theme-btn"
            lang={language}
            onClick={toggleThemeMode}
            aria-label={
              themeMode === "light"
                ? t("onboarding.controls.switchToDarkMode")
                : t("onboarding.controls.switchToLightMode")
            }
            title={
              themeMode === "light"
                ? t("onboarding.controls.switchToDarkMode")
                : t("onboarding.controls.switchToLightMode")
            }
          >
            {themeMode === "light" ? (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" />
              </svg>
            ) : (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="5" />
                <line x1="12" y1="1" x2="12" y2="3" />
                <line x1="12" y1="21" x2="12" y2="23" />
                <line x1="4.2" y1="4.2" x2="5.6" y2="5.6" />
                <line x1="18.4" y1="18.4" x2="19.8" y2="19.8" />
                <line x1="1" y1="12" x2="3" y2="12" />
                <line x1="21" y1="12" x2="23" y2="12" />
                <line x1="4.2" y1="19.8" x2="5.6" y2="18.4" />
                <line x1="18.4" y1="5.6" x2="19.8" y2="4.2" />
              </svg>
            )}
          </button>
          {showControlHints && onboarding.state === "greeting" && (
            <span className="onboarding-control-once-hint" lang={language}>
              {t("onboarding.controls.themeHint")}
            </span>
          )}
        </div>

        {!isWelcome && (
          <div className="onboarding-control-btn-wrap">
            <button
              className={`onboarding-music-btn ${musicEnabled ? "active" : ""}`}
              lang={language}
              onClick={toggleMusicEnabled}
              aria-label={
                musicEnabled
                  ? t("onboarding.controls.muteMusic")
                  : t("onboarding.controls.enableMusic")
              }
              title={
                musicEnabled
                  ? t("onboarding.controls.muteMusic")
                  : t("onboarding.controls.enableMusic")
              }
            >
              {musicEnabled ? (
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                  <path d="M18.5 5.5a9 9 0 0 1 0 13" />
                </svg>
              ) : (
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
              )}
            </button>
            {showControlHints && onboarding.state === "greeting" && (
              <span className="onboarding-control-once-hint" lang={language}>
                {t("onboarding.controls.musicHint")}
              </span>
            )}
          </div>
        )}
        <OnboardingLanguagePicker />
      </div>

      {/* Main content */}
      {isWelcome ? (
        <Welcome
          onboarding={onboarding}
          notice={draftNotice}
          text={inputValue}
          onText={setInputValue}
          action={firstTaskAction(inputValue, workspaceId ?? null, initialDraft)?.kind}
          voice={
            voiceInput.isConfigured ? { state: voiceInput.state, toggle: handleVoiceClick } : null
          }
          voiceError={voiceError}
          onStartTask={handleConfidencePromptSubmit}
          onCancelTask={cancelFirstTask}
          onExplore={() => {
            exitRef.current = { kind: "explore" };
            onboarding.exitOnboarding();
          }}
          onPersonalize={() => {
            exitRef.current = { kind: "cancel" };
            firstDraftRef.current = inputValue;
            setInputValue("");
            onboarding.personalizeFirst();
          }}
        />
      ) : (
        <div
          className={`onboarding-content ${isCompactRecapStep ? "onboarding-content-compact" : ""}`}
        >
          {/* Orb */}
          <AwakeningOrb
            state={getOrbState()}
            audioLevel={voiceInput.state === "recording" ? voiceInput.audioLevel : 0}
          />

          {/* Text */}
          {onboarding.currentText &&
            onboarding.state !== "dormant" &&
            onboarding.state !== "recap" && (
              <TypewriterText
                text={onboarding.currentText}
                speed={40}
                onComplete={onboarding.onTextComplete}
                showCursor={
                  onboarding.state !== "ask_name" &&
                  onboarding.state !== "ask_assistant_traits" &&
                  onboarding.state !== "ask_user_profile" &&
                  onboarding.state !== "ask_taste" &&
                  onboarding.state !== "ask_time_drains" &&
                  onboarding.state !== "ask_priorities" &&
                  onboarding.state !== "ask_tools" &&
                  onboarding.state !== "ask_response_style" &&
                  onboarding.state !== "ask_additional_guidance" &&
                  onboarding.state !== "ask_voice" &&
                  onboarding.state !== "ask_work_style" &&
                  onboarding.state !== "ask_memory_trust" &&
                  onboarding.state !== "llm_setup" &&
                  onboarding.state !== "llm_api_key" &&
                  onboarding.state !== "final_try"
                }
              />
            )}

          {/* Product positioning cue (intro only) */}
          {showCapabilityPillarsOnce && renderCapabilityPillars()}

          {/* Name input */}
          {onboarding.showInput && onboarding.state === "ask_name" && renderNameInput()}

          {onboarding.state === "ask_assistant_traits" && renderAssistantTraitStep()}

          {onboarding.state === "ask_user_profile" && renderUserProfileStep()}

          {onboarding.state === "ask_taste" && renderTasteStep()}

          {onboarding.state === "ask_time_drains" && renderTimeDrainsStep()}

          {onboarding.state === "ask_priorities" && renderPrioritiesStep()}

          {onboarding.state === "ask_tools" && renderToolsStep()}

          {onboarding.state === "ask_response_style" && renderResponseStyleStep()}

          {onboarding.state === "ask_additional_guidance" && renderAdditionalGuidanceStep()}

          {/* Voice suggestion */}
          {onboarding.showVoiceOptions && onboarding.state === "ask_voice" && renderVoiceOptions()}

          {/* Work style buttons */}
          {onboarding.showInput &&
            onboarding.state === "ask_work_style" &&
            renderWorkStyleButtons()}

          {/* Style implications with countdown */}
          {onboarding.showStyleImplications && renderStyleImplications()}

          {/* Memory trust toggle */}
          {onboarding.state === "ask_memory_trust" && renderMemoryTrustStep()}

          {/* Import from Hermes Agent / OpenClaw, before provider setup */}
          {onboarding.state === "import_offer" && (
            <OnboardingImportStep
              workspaceId={workspaceId}
              onFinish={(imported) => void onboarding.finishImportOffer(imported)}
            />
          )}

          {/* Provider selection */}
          {onboarding.showProviders && renderProviders()}

          {/* API key input */}
          {onboarding.showApiInput && renderApiKeyInput()}

          {/* Personalized recap */}
          {onboarding.state === "recap" && renderPersonalizedRecap()}

          {/* Final confidence moment */}
          {onboarding.state === "final_try" && renderFinalTryPrompt()}

          {/* Testing indicator */}
          {onboarding.state === "llm_testing" && (
            <div className="onboarding-test-result">
              <svg
                className="onboarding-spinner"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <circle cx="12" cy="12" r="10" strokeDasharray="31.4" strokeDashoffset="10" />
              </svg>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default Onboarding;
