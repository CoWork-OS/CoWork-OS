import { useState, useCallback, useEffect, useRef } from "react";
import { getLanguage, type SupportedLanguage } from "../i18n";
import {
  completionRef,
  confirmNameRef,
  finalTryPromptRef,
  getCatalog,
  importOfferRef,
  interpolate,
  llmSelectedLine,
  recapIntroRef,
  translate,
  translateList,
  type CatalogKey,
  type CatalogListPrefix,
  type CatalogParamKey,
  type CatalogParams,
  type CatalogRef,
  type CatalogStringKey,
} from "../i18n/catalog";
import { useLanguage } from "../i18n/useLanguage";
import { matchFirstTaskMessageKey } from "../components/Onboarding/first-task-submission";
import {
  AGENT_IMPORT_SOURCE_NAMES,
  type LLMProviderType,
  type LLMSettingsData,
  type PersonaId,
} from "../../shared/types";
import { leaveClaudeCode, readFirstTaskAccess } from "../components/Onboarding/first-task-access";
import { recommendChatGPTModelForPlan } from "../../shared/chatgpt-plan";
import { GEMINI_DEFAULT_MODEL, OPENROUTER_FREE_MODEL_ID } from "../../shared/llm-provider-catalog";
import { GROQ_DEFAULT_MODEL } from "../../shared/groq-models";
import { KIMI_DEFAULT_MODEL } from "../../shared/kimi-models";
import {
  deriveOnboardingPersonalityPreset,
  deriveOnboardingPersona,
  deriveResponseStylePreferences,
  LM_STUDIO_BASE_URL,
  pickLmStudioChatModel,
  type OnboardingAssistantTraitId,
  type OnboardingPriorityId,
  type OnboardingResponseStyleId,
  type OnboardingTimeDrainId,
} from "../../shared/onboarding";

/** Describe the taste saved during onboarding, if there is anything to describe. */
async function describeOnboardingTaste(): Promise<void> {
  const api = window.electronAPI;
  if (!api?.getTasteProfile || !api.describeTaste) return;
  try {
    const { profile } = await api.getTasteProfile();
    if (profile.references.length === 0 && profile.vibes.length === 0) return;
    if (profile.summary) return;
    await api.describeTaste();
  } catch {
    // The summary can be written later from Settings; onboarding must not fail over it.
  }
}

// Onboarding conversation states
export type OnboardingState =
  | "first_result"
  | "dormant"
  | "awakening"
  | "greeting"
  | "ask_name"
  | "confirm_name"
  | "ask_assistant_traits"
  | "confirm_assistant_traits"
  | "ask_user_profile"
  | "confirm_user_profile"
  | "ask_taste"
  | "confirm_taste"
  | "ask_time_drains"
  | "confirm_time_drains"
  | "ask_priorities"
  | "confirm_priorities"
  | "ask_tools"
  | "confirm_tools"
  | "ask_response_style"
  | "confirm_response_style"
  | "ask_additional_guidance"
  | "confirm_additional_guidance"
  | "ask_voice"
  | "confirm_voice"
  | "ask_work_style"
  | "reflect_style"
  | "ask_memory_trust"
  | "confirm_memory_trust"
  | "transition_setup"
  | "import_offer"
  | "llm_setup"
  | "llm_api_key"
  | "llm_testing"
  | "llm_confirmed"
  | "recap"
  | "final_try"
  | "completion"
  | "transitioning";

interface UseOnboardingOptions {
  onComplete: (dontShowAgain: boolean) => void | Promise<void>;
  workspaceId?: string | null;
}

interface OnboardingData {
  assistantName: string;
  persona: PersonaId;
  assistantTraits: OnboardingAssistantTraitId[];
  userName: string;
  userContext: string;
  timeDrains: OnboardingTimeDrainId[];
  timeDrainsOther: string;
  priorities: OnboardingPriorityId[];
  prioritiesOther: string;
  workflowTools: string;
  responseStyle: OnboardingResponseStyleId | null;
  responseStyleCustom: string;
  additionalGuidance: string;
  voiceEnabled: boolean | null;
  workStyle: "planner" | "flexible" | null;
  memoryEnabled: boolean;
  selectedProvider: LLMProviderType | null;
  apiKey: string;
  ollamaUrl: string;
  detectedOllamaModel: string | null;
  detectedLmStudioModel: string | null;
}

type RecapEditTarget =
  | "name"
  | "assistant_traits"
  | "user_profile"
  | "time_drains"
  | "priorities"
  | "tools"
  | "response_style"
  | "guidance"
  | "voice"
  | "style"
  | "memory"
  | "model";

interface OnboardingSaveResult {
  success: boolean;
  error?: string;
}

const INITIAL_ONBOARDING_DATA: OnboardingData = {
  assistantName: "",
  persona: "companion",
  assistantTraits: ["adaptive"],
  userName: "",
  userContext: "",
  timeDrains: [],
  timeDrainsOther: "",
  priorities: [],
  prioritiesOther: "",
  workflowTools: "",
  responseStyle: "depends",
  responseStyleCustom: "",
  additionalGuidance: "",
  voiceEnabled: null,
  workStyle: null,
  memoryEnabled: true,
  selectedProvider: null,
  apiKey: "",
  ollamaUrl: "http://localhost:11434",
  detectedOllamaModel: null,
  detectedLmStudioModel: null,
};

const ONBOARDING_RESUME_KEY = "cowork:onboarding:flow:v1";

const getFallbackSourceForState = (
  state: OnboardingState,
  data: OnboardingData,
  greetingIndex: number,
): OnboardingTextSource | null => {
  switch (state) {
    case "greeting": {
      const greetingCount = translateList(getLanguage(), "onboarding.script.greeting").length;
      const index = Math.min(Math.max(greetingIndex, 0), greetingCount - 1);
      return { kind: "list", prefix: "onboarding.script.greeting", index };
    }
    case "ask_name":
      return catalogSource("onboarding.script.askName");
    case "confirm_name":
      return confirmNameSource(data.assistantName);
    case "ask_assistant_traits":
      return catalogSource("onboarding.script.askAssistantTraits");
    case "confirm_assistant_traits":
      return catalogSource("onboarding.script.confirmAssistantTraits");
    case "ask_user_profile":
      return catalogSource("onboarding.script.askUserProfile");
    case "confirm_user_profile":
      return catalogSource("onboarding.script.confirmUserProfile");
    case "ask_taste":
      return catalogSource("onboarding.script.askTaste");
    case "confirm_taste":
      return catalogSource("onboarding.script.confirmTasteSaved");
    case "ask_time_drains":
      return catalogSource("onboarding.script.askTimeDrains");
    case "confirm_time_drains":
      return catalogSource("onboarding.script.confirmTimeDrains");
    case "ask_priorities":
      return catalogSource("onboarding.script.askPriorities");
    case "confirm_priorities":
      return catalogSource("onboarding.script.confirmPriorities");
    case "ask_tools":
      return catalogSource("onboarding.script.askTools");
    case "confirm_tools":
      return catalogSource("onboarding.script.confirmTools");
    case "ask_response_style":
      return catalogSource("onboarding.script.askResponseStyle");
    case "confirm_response_style":
      return catalogSource("onboarding.script.confirmResponseStyle");
    case "ask_additional_guidance":
      return catalogSource("onboarding.script.askAdditionalGuidance");
    case "confirm_additional_guidance":
      return catalogSource("onboarding.script.confirmAdditionalGuidance");
    case "ask_voice":
      return catalogSource("onboarding.script.askVoice");
    case "confirm_voice":
      return catalogSource(
        data.voiceEnabled
          ? "onboarding.script.confirmVoiceOn"
          : "onboarding.script.confirmVoiceOff",
      );
    case "ask_work_style":
      return catalogSource("onboarding.script.askWorkStyle");
    case "reflect_style":
      return catalogSource(
        data.workStyle === "planner"
          ? "onboarding.script.reflectStylePlanner"
          : "onboarding.script.reflectStyleFlexible",
      );
    case "ask_memory_trust":
      return catalogSource("onboarding.script.askMemoryTrust");
    case "confirm_memory_trust":
      return catalogSource(
        data.memoryEnabled
          ? "onboarding.script.confirmMemoryTrustOn"
          : "onboarding.script.confirmMemoryTrustOff",
      );
    case "transition_setup":
      return catalogSource("onboarding.script.transitionSetup");
    case "import_offer":
      return importOfferSource([]);
    case "llm_setup":
      return catalogSource("onboarding.script.llmIntro");
    case "llm_api_key":
      return catalogSource("onboarding.script.llmNeedKey");
    case "llm_testing":
      return catalogSource("onboarding.script.llmTesting");
    case "llm_confirmed":
      return catalogSource("onboarding.script.llmSuccess");
    case "recap":
      return recapIntroSource(data.assistantName);
    case "final_try":
      return finalTryPromptSource(data.assistantName);
    case "completion":
      return completionSource(data.assistantName);
    default:
      return null;
  }
};

const getRequiredUiForState = (state: OnboardingState) => ({
  showInput: state === "ask_name" || state === "ask_work_style",
  showProviders: state === "llm_setup",
  showApiInput: state === "llm_api_key",
  showPersonaOptions: false,
  showVoiceOptions: state === "ask_voice",
});

/**
 * OpenAI-compatible routes onboarding can set up with only an API key. Endpoints are the
 * pay-as-you-go APIs; Z.ai's GLM Coding Plan uses a separate endpoint and is limited to
 * the coding tools Z.ai lists, so it is not preset here.
 */
export const ONBOARDING_CUSTOM_PROVIDERS: Partial<
  Record<LLMProviderType, { baseUrl: string; model: string }>
> = {
  "nano-gpt": { baseUrl: "https://nano-gpt.com/api/v1", model: "minimax/minimax-m2.7" },
  "opencode-go": { baseUrl: "https://opencode.ai/zen/go/v1", model: "qwen3.7-plus" },
  zai: { baseUrl: "https://api.z.ai/api/paas/v4", model: "glm-5.3" },
  minimax: { baseUrl: "https://api.minimax.io/v1", model: "MiniMax-M2.7" },
};

export type OnboardingAccountRoute = "openrouter" | "chatgpt" | "grok";

/** Account sign-ins offered in onboarding that need no key. */
export const ONBOARDING_ACCOUNT_ROUTES: Record<
  OnboardingAccountRoute,
  { label: string; provider: LLMProviderType }
> = {
  openrouter: { label: "OpenRouter", provider: "openrouter" },
  chatgpt: { label: "ChatGPT", provider: "openai" },
  grok: { label: "Grok", provider: "xai-oauth" },
};

export function getOnboardingDefaultModel(provider: LLMProviderType): string {
  const custom = ONBOARDING_CUSTOM_PROVIDERS[provider];
  if (custom) return custom.model;
  switch (provider) {
    case "anthropic":
      return "sonnet-4-6";
    case "openai":
      return "gpt-6-astra";
    case "gemini":
      return GEMINI_DEFAULT_MODEL;
    case "ollama":
      return "llama3.2";
    case "openrouter":
      return OPENROUTER_FREE_MODEL_ID;
    case "bedrock":
      return "sonnet-4-6";
    case "groq":
      return GROQ_DEFAULT_MODEL;
    case "xai":
      return "grok-4-fast-non-reasoning";
    case "deepseek":
      return "deepseek-chat";
    case "kimi":
      return KIMI_DEFAULT_MODEL;
    default:
      return "sonnet-4";
  }
}

export function buildOnboardingLLMTestConfig(
  provider: LLMProviderType,
  apiKey: string,
  ollamaUrl: string,
): Record<string, unknown> {
  const modelKey = getOnboardingDefaultModel(provider);
  const testConfig: Record<string, unknown> = {
    providerType: provider,
    modelKey,
  };

  if (provider === "anthropic") {
    testConfig.anthropic = { apiKey };
  } else if (provider === "openai") {
    testConfig.openai = { apiKey, authMethod: "api_key" };
  } else if (provider === "gemini") {
    testConfig.gemini = { apiKey };
  } else if (provider === "openrouter") {
    testConfig.openrouter = { apiKey, model: modelKey };
  } else if (provider === "ollama") {
    testConfig.ollama = { baseUrl: ollamaUrl };
  } else if (provider === "groq") {
    testConfig.groq = { apiKey };
  } else if (provider === "xai") {
    testConfig.xai = { apiKey };
  } else if (provider === "deepseek") {
    testConfig.deepseek = { apiKey, model: modelKey };
  } else if (provider === "kimi") {
    testConfig.kimi = { apiKey };
  } else if (ONBOARDING_CUSTOM_PROVIDERS[provider]) {
    testConfig.customProviders = {
      [provider]: {
        apiKey,
        baseUrl: ONBOARDING_CUSTOM_PROVIDERS[provider]?.baseUrl,
        model: modelKey,
      },
    };
  }

  return testConfig;
}

const clearResumeSnapshot = (): void => {
  if (typeof window === "undefined") return;

  try {
    localStorage.removeItem(ONBOARDING_RESUME_KEY);
  } catch {
    // Ignore cleanup failures
  }
};

export type OnboardingConnection =
  | { provider: LLMProviderType; key?: string; local?: undefined }
  | { provider: "ollama"; local: "ollama"; model: string; key?: undefined }
  | { provider: "openai-compatible"; local: "lmstudio"; model: string; key?: undefined };

/**
 * A visible line is stored as a catalog key + named params (or as a list position, a
 * provider-line lookup, or raw external text) and resolved against the current language
 * when it is displayed, so switching language re-renders the mounted flow in the new
 * language instead of keeping the line it was emitted with. Variant selection (which key)
 * happens when the line is emitted and depends only on stable data, never on the language;
 * only the text lookup is deferred, so a language change re-resolves the same key.
 */
type OnboardingTextSource =
  | { kind: "catalog"; key: CatalogKey; params?: Record<string, string | number> }
  | { kind: "list"; prefix: CatalogListPrefix; index: number }
  | { kind: "providerLine"; provider: string }
  | { kind: "raw"; text: string };

function resolveTextSource(source: OnboardingTextSource, language: SupportedLanguage): string {
  switch (source.kind) {
    case "raw":
      return source.text;
    case "providerLine":
      return llmSelectedLine(language, source.provider);
    case "list":
      return translateList(language, source.prefix)[source.index] ?? "";
    case "catalog": {
      const template = getCatalog(language)[source.key];
      if (template === undefined) return "";
      return source.params ? interpolate(template, source.params) : template;
    }
  }
}

// Flat-catalog sources for lines whose wording depends on stable data (variant keys).
// The variant selection itself lives in the catalog API (the *Ref builders) so it stays
// testable; here we only wrap the returned ref as a displayable source.
const catalogSource = (
  key: CatalogKey,
  params?: Record<string, string | number>,
): OnboardingTextSource => ({ kind: "catalog", key, params });

const refSource = (ref: CatalogRef): OnboardingTextSource => ({ kind: "catalog", ...ref });

const confirmNameSource = (name: string): OnboardingTextSource => refSource(confirmNameRef(name));

const recapIntroSource = (name: string): OnboardingTextSource => refSource(recapIntroRef(name));

const completionSource = (name: string): OnboardingTextSource => refSource(completionRef(name));

const finalTryPromptSource = (name: string): OnboardingTextSource =>
  refSource(finalTryPromptRef(name));

const importOfferSource = (names: readonly string[]): OnboardingTextSource =>
  refSource(importOfferRef(names));

// Both language variants of the save-error notice, so a notice emitted in one language
// can be re-resolved if the language changed before it was displayed.
const SAVE_ERROR_VALUES = new Set([
  translate("en", "onboarding.script.saveError"),
  translate("es-ES", "onboarding.script.saveError"),
]);

export function useOnboardingFlow({ onComplete, workspaceId }: UseOnboardingOptions) {
  const [state, setState] = useState<OnboardingState>("first_result");
  const [firstResultMode, setFirstResultMode] = useState(true);
  const [preparingFirstResult, setPreparingFirstResult] = useState(false);
  const preparingFirstResultRef = useRef(false);
  const firstResultModeRef = useRef(true);
  const [currentText, setCurrentText] = useState("");
  const language = useLanguage();
  const textSourceRef = useRef<OnboardingTextSource | null>(null);

  const saySource = useCallback((source: OnboardingTextSource) => {
    textSourceRef.current = source;
    setCurrentText(resolveTextSource(source, getLanguage()));
  }, []);

  // `say` keeps the typed catalog contract at the call site: plain keys take no params and
  // template keys require their named params, so an unknown key or wrong params fail to
  // compile. Variant selection goes through the source builders above via saySource.
  const say = useCallback(
    (key: CatalogKey, params?: Record<string, string | number>) =>
      saySource({ kind: "catalog", key, params }),
    [saySource],
  ) as {
    <K extends CatalogStringKey>(key: K): void;
    <K extends CatalogParamKey>(key: K, params: CatalogParams[K]): void;
  };

  const sayIndexed = useCallback(
    (prefix: CatalogListPrefix, index: number) => saySource({ kind: "list", prefix, index }),
    [saySource],
  );

  const sayProviderLine = useCallback(
    (provider: string) => saySource({ kind: "providerLine", provider }),
    [saySource],
  );

  const sayRaw = useCallback((text: string) => saySource({ kind: "raw", text }), [saySource]);

  // Known notices are re-resolved in the current language; anything else is external
  // text (main-process or system errors) and stays exactly as emitted.
  const sayNotice = useCallback(
    (text: string) => {
      const key = matchFirstTaskMessageKey(text);
      if (key) {
        say(key);
        return;
      }
      if (SAVE_ERROR_VALUES.has(text)) {
        say("onboarding.script.saveError");
        return;
      }
      sayRaw(text);
    },
    [say, sayRaw],
  );

  const sayError = useCallback(
    (error: unknown) => {
      if (error instanceof Error) {
        sayNotice(error.message);
        return;
      }
      say("onboarding.script.saveError");
    },
    [say, sayNotice],
  );

  // Re-resolve the visible line when the language changes while the flow is mounted.
  useEffect(() => {
    const source = textSourceRef.current;
    if (source) {
      setCurrentText(resolveTextSource(source, language));
    }
  }, [language]);
  const [greetingIndex, setGreetingIndex] = useState(0);
  const [showInput, setShowInput] = useState(false);
  const [showProviders, setShowProviders] = useState(false);
  const [showApiInput, setShowApiInput] = useState(false);
  const [showStyleImplications, setShowStyleImplications] = useState(false);
  const [showPersonaOptions, setShowPersonaOptions] = useState(false);
  const [showVoiceOptions, setShowVoiceOptions] = useState(false);
  const [showIntroContinue, setShowIntroContinue] = useState(false);
  const [styleCountdown, setStyleCountdown] = useState(0);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    error?: string;
  } | null>(null);
  const [accountSignInError, setAccountSignInError] = useState<string | null>(null);
  const [accountSignInLoading, setAccountSignInLoading] = useState<OnboardingAccountRoute | null>(
    null,
  );

  /** A provider is being tested and saved on the first screen. */
  const [connecting, setConnecting] = useState(false);

  // The person's own Claude Code runs their sessions, so no model provider is needed.
  const [usesClaudeCode, setUsesClaudeCode] = useState(false);

  const [data, setData] = useState<OnboardingData>(INITIAL_ONBOARDING_DATA);

  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const startedRef = useRef(false);
  // Hermes / OpenClaw homes found on this machine; offered once, before provider setup.
  const importSourcesRef = useRef<string[]>([]);
  const importOfferedRef = useRef(false);
  /** An account found on this computer was connected on the first screen. */
  const accessChosenRef = useRef(false);
  const canPersistRef = useRef(false);
  const styleCountdownIntervalRef = useRef<number | null>(null);
  const saveOnboardingSettingsRef = useRef<() => Promise<OnboardingSaveResult>>(async () => ({
    success: false,
    error: translate(getLanguage(), "onboarding.script.saveError"),
  }));
  const asyncMutationTokenRef = useRef(0);
  const pendingLlmSettingsRef = useRef<Record<string, unknown> | null>(null);

  // Look for agent and coding-tool setups once; the import step is offered only when one exists.
  useEffect(() => {
    let cancelled = false;
    const detect = window.electronAPI?.detectAgentImports;
    if (!detect) return;
    void detect()
      .then((found) => {
        if (cancelled) return;
        importSourcesRef.current = found
          .filter((entry) => entry.found)
          .map((entry) => AGENT_IMPORT_SOURCE_NAMES[entry.source]);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Clear timeout on unmount
  useEffect(() => {
    return () => {
      asyncMutationTokenRef.current += 1;
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      if (styleCountdownIntervalRef.current !== null) {
        window.clearInterval(styleCountdownIntervalRef.current);
      }
    };
  }, []);

  const clearPendingTransition = useCallback(() => {
    if (!timeoutRef.current) return;
    clearTimeout(timeoutRef.current);
    window.clearInterval(timeoutRef.current as unknown as number);
    timeoutRef.current = null;
  }, []);

  const clearStyleCountdownInterval = useCallback(() => {
    if (styleCountdownIntervalRef.current === null) return;
    window.clearInterval(styleCountdownIntervalRef.current);
    styleCountdownIntervalRef.current = null;
  }, []);

  const beginAsyncMutation = useCallback(() => {
    asyncMutationTokenRef.current += 1;
    return asyncMutationTokenRef.current;
  }, []);

  const invalidateAsyncMutations = useCallback(() => {
    asyncMutationTokenRef.current += 1;
    if (preparingFirstResultRef.current) {
      preparingFirstResultRef.current = false;
      setPreparingFirstResult(false);
    }
  }, []);

  const isActiveAsyncMutation = useCallback((token: number) => {
    return asyncMutationTokenRef.current === token;
  }, []);

  const resetViewState = useCallback(() => {
    clearStyleCountdownInterval();
    setShowInput(false);
    setShowProviders(false);
    setShowApiInput(false);
    setShowStyleImplications(false);
    setShowPersonaOptions(false);
    setShowVoiceOptions(false);
    setShowIntroContinue(false);
    setStyleCountdown(0);
    setTestResult(null);
    setAccountSignInError(null);
    setAccountSignInLoading(null);
    setConnecting(false);
  }, [clearStyleCountdownInterval]);

  const stageLlmSettings = useCallback((settings: Record<string, unknown>) => {
    pendingLlmSettingsRef.current = settings;
  }, []);

  // Start the onboarding
  const start = useCallback(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    clearPendingTransition();

    clearResumeSnapshot();

    resetViewState();
    pendingLlmSettingsRef.current = null;
    setData(INITIAL_ONBOARDING_DATA);
    sayRaw("");
    setGreetingIndex(0);
    setState("first_result");

    canPersistRef.current = true;
  }, [clearPendingTransition, resetViewState]);

  // Failsafe: never remain in dormant after onboarding has started.
  useEffect(() => {
    if (!startedRef.current || state !== "dormant") return;

    const timer = setTimeout(() => {
      setState((prev) => (prev === "dormant" ? "awakening" : prev));
    }, 1400);

    return () => clearTimeout(timer);
  }, [state]);

  // Handle awakening animation complete
  const onAwakeningComplete = useCallback(() => {
    setState("greeting");
    sayIndexed("onboarding.script.greeting", 0);
    setGreetingIndex(0);
  }, []);

  // Handle typewriter complete for each state
  const onTextComplete = useCallback(() => {
    switch (state) {
      case "greeting":
        if (greetingIndex < translateList(getLanguage(), "onboarding.script.greeting").length - 1) {
          // Show next greeting line
          timeoutRef.current = setTimeout(() => {
            setShowIntroContinue(false);
            setGreetingIndex((i) => i + 1);
            sayIndexed("onboarding.script.greeting", greetingIndex + 1);
          }, 800);
        } else {
          setShowIntroContinue(true);
        }
        break;

      case "confirm_name":
        timeoutRef.current = setTimeout(() => {
          setState("ask_user_profile");
          say("onboarding.script.askUserProfile");
        }, 1200);
        break;

      case "confirm_assistant_traits":
        timeoutRef.current = setTimeout(() => {
          setState("ask_user_profile");
          say("onboarding.script.askUserProfile");
        }, 1200);
        break;

      case "confirm_user_profile":
        timeoutRef.current = setTimeout(() => {
          setState("ask_taste");
          say("onboarding.script.askTaste");
        }, 1200);
        break;

      case "confirm_taste":
        timeoutRef.current = setTimeout(() => {
          setState("transition_setup");
          say("onboarding.script.transitionSetup");
        }, 1200);
        break;

      case "confirm_time_drains":
        timeoutRef.current = setTimeout(() => {
          setState("ask_priorities");
          say("onboarding.script.askPriorities");
        }, 1200);
        break;

      case "confirm_priorities":
        timeoutRef.current = setTimeout(() => {
          setState("ask_tools");
          say("onboarding.script.askTools");
        }, 1200);
        break;

      case "confirm_tools":
        timeoutRef.current = setTimeout(() => {
          setState("ask_response_style");
          say("onboarding.script.askResponseStyle");
        }, 1200);
        break;

      case "confirm_response_style":
        timeoutRef.current = setTimeout(() => {
          setState("ask_additional_guidance");
          say("onboarding.script.askAdditionalGuidance");
        }, 1200);
        break;

      case "confirm_additional_guidance":
        timeoutRef.current = setTimeout(() => {
          setState("ask_voice");
          say("onboarding.script.askVoice");
          setShowVoiceOptions(true);
        }, 1200);
        break;

      case "confirm_voice":
        timeoutRef.current = setTimeout(() => {
          setState("ask_work_style");
          say("onboarding.script.askWorkStyle");
          setShowInput(true);
        }, 1200);
        break;

      case "reflect_style":
        // Show implications after reflection text completes
        timeoutRef.current = setTimeout(() => {
          clearStyleCountdownInterval();
          setShowStyleImplications(true);
          setStyleCountdown(4);
        }, 800);
        break;

      case "confirm_memory_trust":
        timeoutRef.current = setTimeout(() => {
          setState("transition_setup");
          say("onboarding.script.transitionSetup");
        }, 1200);
        break;

      case "transition_setup":
        if (!importOfferedRef.current && importSourcesRef.current.length > 0) {
          importOfferedRef.current = true;
          const found = importSourcesRef.current;
          timeoutRef.current = setTimeout(() => {
            setState("import_offer");
            saySource(importOfferSource(found));
          }, 900);
          break;
        }
        if (accessChosenRef.current) {
          setState("llm_confirmed");
          say("onboarding.script.llmSuccess");
          break;
        }
        {
          const mutationToken = beginAsyncMutation();
          timeoutRef.current = setTimeout(() => {
            // Probe for local Ollama server before showing provider picker
            let settled = false;
            const settle = (
              models: Array<{ name: string; size: number; modified: string }> | null,
            ) => {
              if (settled) return;
              if (!isActiveAsyncMutation(mutationToken)) return;
              settled = true;
              if (models && models.length > 0) {
                // Pick most recently modified model (proxy for last used)
                const sorted = [...models].sort(
                  (a, b) => new Date(b.modified).getTime() - new Date(a.modified).getTime(),
                );
                const recommended = sorted[0].name;
                setData((d) => ({ ...d, detectedOllamaModel: recommended }));
              }
              // A detected local model is offered beside the other sign-ins, not as its own step.
              setState("llm_setup");
              say("onboarding.script.llmIntro");
              setShowProviders(true);
            };

            window.electronAPI
              .getOllamaModels()
              .then((m) => settle(m))
              .catch(() => settle(null));

            // LM Studio is probed on its own, so a slow port 1234 never holds up Ollama. A probe
            // must not replace the cached model list of a configured OpenAI-compatible endpoint.
            window.electronAPI
              .getOpenAICompatibleModels(LM_STUDIO_BASE_URL, undefined, { cacheModels: false })
              .then(pickLmStudioChatModel)
              .then((lmStudioModel) => {
                if (lmStudioModel && isActiveAsyncMutation(mutationToken)) {
                  setData((d) => ({ ...d, detectedLmStudioModel: lmStudioModel }));
                }
              })
              .catch(() => undefined);

            // 3-second timeout fallback
            setTimeout(() => settle(null), 3000);
          }, 1500);
        }
        break;

      case "llm_confirmed":
        if (!usesClaudeCode) {
          // If this isn't kept, the task would still go to Claude Code, so the choice is asked again.
          void leaveClaudeCode().catch((error) => {
            clearPendingTransition();
            setAccountSignInError(error instanceof Error ? error.message : String(error));
            setState("llm_setup");
            say("onboarding.script.llmIntro");
            setShowProviders(true);
          });
        }
        timeoutRef.current = setTimeout(() => {
          setState("recap");
          saySource(recapIntroSource(data.assistantName));
        }, 1000);
        break;

      case "completion":
        {
          const mutationToken = beginAsyncMutation();
          timeoutRef.current = setTimeout(
            () => {
              if (!isActiveAsyncMutation(mutationToken)) {
                return;
              }
              void (async () => {
                const result = await saveOnboardingSettingsRef.current();
                if (!isActiveAsyncMutation(mutationToken)) {
                  return;
                }
                if (!result.success) {
                  resetViewState();
                  setState(firstResultModeRef.current ? "first_result" : "recap");
                  if (result.error) {
                    sayNotice(result.error);
                  } else {
                    say("onboarding.script.saveError");
                  }
                  return;
                }
                setState("transitioning");
                clearResumeSnapshot();
                // Call onComplete after transition animation
                timeoutRef.current = setTimeout(
                  () => {
                    if (!isActiveAsyncMutation(mutationToken)) {
                      return;
                    }
                    void Promise.resolve(onComplete(true)).catch((error) => {
                      resetViewState();
                      setState(firstResultModeRef.current ? "first_result" : "recap");
                      sayError(error);
                    });
                  },
                  firstResultModeRef.current ? 0 : 800,
                );
              })();
            },
            firstResultModeRef.current ? 0 : 1200,
          );
        }
        break;
    }
  }, [
    beginAsyncMutation,
    clearPendingTransition,
    clearStyleCountdownInterval,
    data.assistantName,
    greetingIndex,
    isActiveAsyncMutation,
    onComplete,
    resetViewState,
    state,
    usesClaudeCode,
  ]);

  // The first screen has no line of text being typed out, so starting goes on at once.
  const onTextCompleteRef = useRef(onTextComplete);
  useEffect(() => {
    onTextCompleteRef.current = onTextComplete;
  });
  useEffect(() => {
    if (firstResultMode && state === "completion") onTextCompleteRef.current();
  }, [firstResultMode, state]);

  // Handle user name input
  const submitName = useCallback((name: string) => {
    setShowInput(false);
    const trimmedName = name.trim();
    setData((d) => ({
      ...d,
      assistantName: trimmedName || "CoWork",
    }));
    setState("confirm_name");
    saySource(confirmNameSource(trimmedName));
  }, []);

  const continueFromIntro = useCallback(() => {
    clearPendingTransition();
    setShowIntroContinue(false);
    setState("ask_name");
    say("onboarding.script.askName");
    setShowInput(true);
  }, [clearPendingTransition]);

  const submitAssistantTraits = useCallback(
    (traits: OnboardingAssistantTraitId[]) => {
      const normalizedTraits =
        traits.length > 0 ? Array.from(new Set(traits)) : INITIAL_ONBOARDING_DATA.assistantTraits;
      const nextPersona = deriveOnboardingPersona({
        ...INITIAL_ONBOARDING_DATA,
        ...data,
        assistantTraits: normalizedTraits,
      });

      setData((d) => ({
        ...d,
        assistantTraits: normalizedTraits,
        persona: nextPersona,
      }));
      setState("confirm_assistant_traits");
      say("onboarding.script.confirmAssistantTraits");
    },
    [data],
  );

  const submitUserProfile = useCallback((userName: string, userContext: string) => {
    setData((d) => ({
      ...d,
      userName: userName.trim(),
      userContext: userContext.trim(),
    }));
    setState("confirm_user_profile");
    say("onboarding.script.confirmUserProfile");
  }, []);

  /** The taste step saves as you go; this only moves on. */
  const submitTaste = useCallback((skipped: boolean) => {
    setState("confirm_taste");
    say(skipped ? "onboarding.script.confirmTasteSkipped" : "onboarding.script.confirmTasteSaved");
  }, []);

  const submitTimeDrains = useCallback((timeDrains: OnboardingTimeDrainId[], other: string) => {
    setData((d) => ({
      ...d,
      timeDrains: Array.from(new Set(timeDrains)),
      timeDrainsOther: other.trim(),
    }));
    setState("confirm_time_drains");
    say("onboarding.script.confirmTimeDrains");
  }, []);

  const submitPriorities = useCallback((priorities: OnboardingPriorityId[], other: string) => {
    setData((d) => ({
      ...d,
      priorities: Array.from(new Set(priorities)),
      prioritiesOther: other.trim(),
    }));
    setState("confirm_priorities");
    say("onboarding.script.confirmPriorities");
  }, []);

  const submitWorkflowTools = useCallback((workflowTools: string) => {
    setData((d) => ({
      ...d,
      workflowTools: workflowTools.trim(),
    }));
    setState("confirm_tools");
    say("onboarding.script.confirmTools");
  }, []);

  const submitResponseStyle = useCallback(
    (responseStyle: OnboardingResponseStyleId, customResponseStyle = "") => {
      setData((d) => ({
        ...d,
        responseStyle,
        responseStyleCustom: customResponseStyle.trim(),
      }));
      setState("confirm_response_style");
      say("onboarding.script.confirmResponseStyle");
    },
    [],
  );

  const submitAdditionalGuidance = useCallback((additionalGuidance: string) => {
    setData((d) => ({
      ...d,
      additionalGuidance: additionalGuidance.trim(),
    }));
    setState("confirm_additional_guidance");
    say("onboarding.script.confirmAdditionalGuidance");
  }, []);

  // Handle voice preference selection
  const submitVoicePreference = useCallback(async (enabled: boolean) => {
    setShowVoiceOptions(false);
    setData((d) => ({ ...d, voiceEnabled: enabled }));
    setState("confirm_voice");
    say(enabled ? "onboarding.script.confirmVoiceOn" : "onboarding.script.confirmVoiceOff");
  }, []);

  // Handle work style selection
  const submitWorkStyle = useCallback((style: "planner" | "flexible") => {
    setShowInput(false);
    setShowStyleImplications(false);
    setStyleCountdown(0);
    setData((d) => ({ ...d, workStyle: style }));
    setState("reflect_style");
    say(
      style === "planner"
        ? "onboarding.script.reflectStylePlanner"
        : "onboarding.script.reflectStyleFlexible",
    );
  }, []);

  // Allow user to change work style before timeout
  const changeWorkStyle = useCallback(() => {
    // Clear any running countdown/timeout
    clearPendingTransition();
    invalidateAsyncMutations();
    clearStyleCountdownInterval();
    setShowStyleImplications(false);
    setStyleCountdown(0);
    setData((d) => ({ ...d, workStyle: null }));
    setState("ask_work_style");
    say("onboarding.script.askWorkStyle");
    setShowInput(true);
  }, [clearPendingTransition, clearStyleCountdownInterval, invalidateAsyncMutations]);

  const setMemoryTrustChoice = useCallback((enabled: boolean) => {
    setData((d) => ({ ...d, memoryEnabled: enabled }));
  }, []);

  const submitMemoryTrust = useCallback((enabled: boolean) => {
    setData((d) => ({ ...d, memoryEnabled: enabled }));
    setState("confirm_memory_trust");
    say(
      enabled
        ? "onboarding.script.confirmMemoryTrustOn"
        : "onboarding.script.confirmMemoryTrustOff",
    );
  }, []);

  // After the import step: an import that set up a model skips the provider step.
  const finishImportOffer = useCallback(
    async (imported: boolean) => {
      clearPendingTransition();
      const token = beginAsyncMutation();
      let configured = false;
      if (imported) {
        try {
          const access = await readFirstTaskAccess();
          configured = access.ready;
          if (isActiveAsyncMutation(token)) setUsesClaudeCode("runtime" in access.route);
        } catch {
          configured = false;
        }
      }
      if (!isActiveAsyncMutation(token)) return;
      if (configured) {
        setState("llm_confirmed");
        say("onboarding.script.llmSuccess");
      } else {
        setState("transition_setup");
        say("onboarding.script.transitionSetup");
      }
    },
    [beginAsyncMutation, clearPendingTransition, isActiveAsyncMutation],
  );

  const continueFromRecap = useCallback(() => {
    setState("final_try");
    saySource(finalTryPromptSource(data.assistantName));
  }, [data.assistantName]);

  const completeOnboarding = useCallback(() => {
    setState("completion");
    saySource(completionSource(data.assistantName));
  }, [data.assistantName]);

  const startFirstResult = useCallback(async () => {
    if (preparingFirstResultRef.current) return;
    preparingFirstResultRef.current = true;
    setPreparingFirstResult(true);
    clearPendingTransition();
    const token = beginAsyncMutation();
    try {
      const access = await readFirstTaskAccess();
      if (!isActiveAsyncMutation(token)) return;
      if (access.ready) {
        setState("completion");
        say("onboarding.script.startingYourTask");
        return access.route;
      } else {
        say("onboarding.script.connectAiAccessToRunTask");
      }
    } catch {
      if (!isActiveAsyncMutation(token)) return;
      say("onboarding.script.chooseAiAccessForFirstTask");
    } finally {
      if (isActiveAsyncMutation(token)) {
        preparingFirstResultRef.current = false;
        setPreparingFirstResult(false);
      }
    }
  }, [clearPendingTransition, beginAsyncMutation, isActiveAsyncMutation]);

  const personalizeFirst = useCallback(() => {
    firstResultModeRef.current = false;
    setFirstResultMode(false);
    clearPendingTransition();
    invalidateAsyncMutations();
    resetViewState();
    setState("ask_name");
    say("onboarding.script.askName");
    setShowInput(true);
  }, [clearPendingTransition, invalidateAsyncMutations, resetViewState]);

  const exitOnboarding = useCallback(() => {
    clearPendingTransition();
    invalidateAsyncMutations();
    clearStyleCountdownInterval();
    resetViewState();
    clearResumeSnapshot();
    setState("transitioning");
    // Skip must invalidate a pending submit synchronously. An animation delay here lets
    // a slow settings save finish and dispatch the abandoned task before the exit.
    void Promise.resolve(onComplete(true)).catch((error) => {
      resetViewState();
      setState(firstResultModeRef.current ? "first_result" : "recap");
      sayError(error);
    });
  }, [
    clearPendingTransition,
    clearStyleCountdownInterval,
    invalidateAsyncMutations,
    onComplete,
    resetViewState,
  ]);

  const editRecapSection = useCallback(
    (target: RecapEditTarget) => {
      clearPendingTransition();
      invalidateAsyncMutations();
      resetViewState();

      switch (target) {
        case "name":
          setState("ask_name");
          say("onboarding.script.askName");
          setShowInput(true);
          return;

        case "assistant_traits":
          setState("ask_assistant_traits");
          say("onboarding.script.askAssistantTraits");
          return;

        case "user_profile":
          setState("ask_user_profile");
          say("onboarding.script.askUserProfile");
          return;

        case "time_drains":
          setState("ask_time_drains");
          say("onboarding.script.askTimeDrains");
          return;

        case "priorities":
          setState("ask_priorities");
          say("onboarding.script.askPriorities");
          return;

        case "tools":
          setState("ask_tools");
          say("onboarding.script.askTools");
          return;

        case "response_style":
          setState("ask_response_style");
          say("onboarding.script.askResponseStyle");
          return;

        case "guidance":
          setState("ask_additional_guidance");
          say("onboarding.script.askAdditionalGuidance");
          return;

        case "voice":
          setState("ask_voice");
          say("onboarding.script.askVoice");
          setShowVoiceOptions(true);
          return;

        case "style":
          setState("ask_work_style");
          say("onboarding.script.askWorkStyle");
          setShowInput(true);
          return;

        case "memory":
          setState("ask_memory_trust");
          say("onboarding.script.askMemoryTrust");
          return;

        case "model":
          setState("llm_setup");
          say("onboarding.script.llmIntro");
          setShowProviders(true);
          return;
      }
    },
    [clearPendingTransition, invalidateAsyncMutations, resetViewState],
  );

  const canGoBack = [
    "ask_name",
    "ask_assistant_traits",
    "ask_user_profile",
    "ask_taste",
    "ask_time_drains",
    "ask_priorities",
    "ask_tools",
    "ask_response_style",
    "ask_additional_guidance",
    "ask_voice",
    "ask_work_style",
    "reflect_style",
    "ask_memory_trust",
    "llm_setup",
    "llm_api_key",
    "recap",
    "final_try",
  ].includes(state);

  const goBack = useCallback(() => {
    clearPendingTransition();
    invalidateAsyncMutations();
    clearStyleCountdownInterval();

    if (firstResultModeRef.current) {
      resetViewState();
      setState("first_result");
      sayRaw("");
      return;
    }

    switch (state) {
      case "ask_name":
        // "Personalize first" on the task picker opens this step, so Back returns there. The
        // greeting it used to show had never been seen and had no Back of its own.
        firstResultModeRef.current = true;
        setFirstResultMode(true);
        resetViewState();
        setState("first_result");
        sayRaw("");
        return;

      case "ask_assistant_traits":
        setState("ask_name");
        say("onboarding.script.askName");
        setShowInput(true);
        return;

      case "ask_user_profile":
        setState("ask_name");
        say("onboarding.script.askName");
        setShowInput(true);
        return;

      case "ask_taste":
        setState("ask_user_profile");
        say("onboarding.script.askUserProfile");
        return;

      case "ask_time_drains":
        setState("ask_user_profile");
        say("onboarding.script.askUserProfile");
        return;

      case "ask_priorities":
        setState("ask_time_drains");
        say("onboarding.script.askTimeDrains");
        return;

      case "ask_tools":
        setState("ask_priorities");
        say("onboarding.script.askPriorities");
        return;

      case "ask_response_style":
        setState("ask_tools");
        say("onboarding.script.askTools");
        return;

      case "ask_additional_guidance":
        setState("ask_response_style");
        say("onboarding.script.askResponseStyle");
        return;

      case "ask_voice":
        setShowVoiceOptions(false);
        setShowInput(false);
        setState("ask_additional_guidance");
        say("onboarding.script.askAdditionalGuidance");
        return;

      case "ask_work_style":
        setShowInput(false);
        setShowVoiceOptions(true);
        setShowPersonaOptions(false);
        setState("ask_voice");
        say("onboarding.script.askVoice");
        return;

      case "reflect_style":
        setShowProviders(false);
        setShowApiInput(false);
        setShowStyleImplications(false);
        setStyleCountdown(0);
        setShowInput(true);
        setState("ask_work_style");
        say("onboarding.script.askWorkStyle");
        return;

      case "ask_memory_trust":
        setState("ask_work_style");
        say("onboarding.script.askWorkStyle");
        setShowInput(true);
        return;

      case "llm_setup":
        setShowProviders(false);
        if (data.workStyle) {
          setState("ask_memory_trust");
          say("onboarding.script.askMemoryTrust");
        } else {
          setState("ask_taste");
          say("onboarding.script.askTaste");
        }
        return;

      case "llm_api_key":
        setShowApiInput(false);
        setShowProviders(true);
        setTestResult(null);
        setState("llm_setup");
        say("onboarding.script.llmIntro");
        return;

      case "recap":
        setShowProviders(true);
        setShowApiInput(false);
        setState("llm_setup");
        say("onboarding.script.llmIntro");
        return;

      case "final_try":
        setState("recap");
        saySource(recapIntroSource(data.assistantName));
        return;
    }
  }, [
    clearPendingTransition,
    clearStyleCountdownInterval,
    data.assistantName,
    invalidateAsyncMutations,
    resetViewState,
    state,
  ]);

  const loadExistingLlmSettings = useCallback(async (): Promise<LLMSettingsData | null> => {
    try {
      return await window.electronAPI.getLLMSettings();
    } catch {
      return null;
    }
  }, []);

  const getConfiguredModelForProvider = useCallback(
    (provider: LLMProviderType, existingSettings?: LLMSettingsData | null): string => {
      if (!existingSettings) {
        if (provider === "ollama" && data.detectedOllamaModel) {
          return data.detectedOllamaModel;
        }
        return getOnboardingDefaultModel(provider);
      }

      let currentModel: string | undefined;
      switch (provider) {
        case "openai":
          currentModel = existingSettings.openai?.model;
          break;
        case "gemini":
          currentModel = existingSettings.gemini?.model;
          break;
        case "openrouter":
          currentModel = existingSettings.openrouter?.model;
          break;
        case "ollama":
          currentModel = existingSettings.ollama?.model;
          break;
        case "bedrock":
          currentModel = existingSettings.bedrock?.model;
          break;
        case "groq":
          currentModel = existingSettings.groq?.model;
          break;
        case "xai":
          currentModel = existingSettings.xai?.model;
          break;
        case "deepseek":
          currentModel = existingSettings.deepseek?.model;
          break;
        case "kimi":
          currentModel = existingSettings.kimi?.model;
          break;
        default:
          currentModel = ONBOARDING_CUSTOM_PROVIDERS[provider]
            ? existingSettings.customProviders?.[provider]?.model
            : undefined;
          break;
      }

      if (currentModel?.trim()) {
        return currentModel;
      }
      if (existingSettings.providerType === provider && existingSettings.modelKey?.trim()) {
        return existingSettings.modelKey;
      }
      if (provider === "openai" && existingSettings.openai?.authMethod === "oauth") {
        return recommendChatGPTModelForPlan(existingSettings.openai?.chatgptPlanType);
      }
      if (provider === "ollama" && data.detectedOllamaModel) {
        return data.detectedOllamaModel;
      }
      return getOnboardingDefaultModel(provider);
    },
    [data.detectedOllamaModel],
  );

  const providerHasSavedCredentials = useCallback(
    (provider: LLMProviderType, existingSettings?: LLMSettingsData | null): boolean => {
      if (!existingSettings) return false;

      switch (provider) {
        case "anthropic":
          return !!existingSettings.anthropic?.apiKey;
        case "openai":
          return !!(
            existingSettings.openai?.apiKey ||
            (existingSettings.openai?.authMethod === "oauth" &&
              existingSettings.openai?.accessToken &&
              existingSettings.openai?.refreshToken)
          );
        case "gemini":
          return !!existingSettings.gemini?.apiKey;
        case "openrouter":
          return !!existingSettings.openrouter?.apiKey;
        case "groq":
          return !!existingSettings.groq?.apiKey;
        case "xai":
          return !!existingSettings.xai?.apiKey;
        case "deepseek":
          return !!existingSettings.deepseek?.apiKey;
        case "kimi":
          return !!existingSettings.kimi?.apiKey;
        default:
          return ONBOARDING_CUSTOM_PROVIDERS[provider]
            ? !!existingSettings.customProviders?.[provider]?.apiKey
            : false;
      }
    },
    [],
  );

  const buildTestConfig = useCallback(
    (provider: LLMProviderType, apiKey: string) =>
      buildOnboardingLLMTestConfig(provider, apiKey, data.ollamaUrl),
    [data.ollamaUrl],
  );

  // Build save settings for a provider
  const buildSaveSettings = useCallback(
    (provider: LLMProviderType, apiKey: string, existingSettings?: LLMSettingsData | null) => {
      const trimmedApiKey = apiKey.trim();
      const modelKey = getConfiguredModelForProvider(provider, existingSettings);
      const settings: Record<string, unknown> = {
        providerType: provider,
        modelKey,
      };

      if (provider === "anthropic") {
        settings.anthropic = {
          ...existingSettings?.anthropic,
          ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
        };
      } else if (provider === "openai") {
        settings.openai = {
          ...existingSettings?.openai,
          ...(trimmedApiKey ? { apiKey: trimmedApiKey, authMethod: "api_key" } : {}),
          model: modelKey,
        };
      } else if (provider === "gemini") {
        settings.gemini = {
          ...existingSettings?.gemini,
          ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
          model: modelKey,
        };
      } else if (provider === "openrouter") {
        settings.openrouter = {
          ...existingSettings?.openrouter,
          ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
          model: modelKey,
        };
      } else if (provider === "ollama") {
        settings.ollama = {
          ...existingSettings?.ollama,
          baseUrl: existingSettings?.ollama?.baseUrl || data.ollamaUrl,
          model: modelKey,
        };
      } else if (provider === "bedrock") {
        settings.bedrock = {
          ...existingSettings?.bedrock,
          region: existingSettings?.bedrock?.region || "us-east-1",
          useDefaultCredentials: existingSettings?.bedrock?.useDefaultCredentials ?? true,
          model: modelKey,
        };
      } else if (provider === "groq") {
        settings.groq = {
          ...existingSettings?.groq,
          ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
          model: modelKey,
        };
      } else if (provider === "xai") {
        settings.xai = {
          ...existingSettings?.xai,
          ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
          model: modelKey,
        };
      } else if (provider === "deepseek") {
        settings.deepseek = {
          ...existingSettings?.deepseek,
          ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
          model: modelKey,
        };
      } else if (provider === "kimi") {
        settings.kimi = {
          ...existingSettings?.kimi,
          ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
          model: modelKey,
        };
      } else if (ONBOARDING_CUSTOM_PROVIDERS[provider]) {
        settings.customProviders = {
          ...existingSettings?.customProviders,
          [provider]: {
            ...existingSettings?.customProviders?.[provider],
            ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
            baseUrl:
              existingSettings?.customProviders?.[provider]?.baseUrl ||
              ONBOARDING_CUSTOM_PROVIDERS[provider]?.baseUrl,
            model: modelKey,
          },
        };
      }

      return settings;
    },
    [data.ollamaUrl, getConfiguredModelForProvider],
  );

  // Handle provider selection
  const selectProvider = useCallback(
    async (provider: LLMProviderType) => {
      clearPendingTransition();
      const mutationToken = beginAsyncMutation();
      setUsesClaudeCode(false);
      setData((d) => ({ ...d, selectedProvider: provider }));
      sayProviderLine(provider);
      setTestResult(null);

      // After showing the response, show API key input (except for Ollama/Bedrock)
      timeoutRef.current = setTimeout(async () => {
        if (!isActiveAsyncMutation(mutationToken)) {
          return;
        }
        const existingSettings = await loadExistingLlmSettings();
        if (!isActiveAsyncMutation(mutationToken)) {
          return;
        }
        const shouldSkipCredentialPrompt =
          provider === "ollama" ||
          provider === "bedrock" ||
          providerHasSavedCredentials(provider, existingSettings);

        if (shouldSkipCredentialPrompt) {
          // Picking Ollama manually: use a model that is actually installed.
          let ollamaModel: string | null = null;
          if (provider === "ollama") {
            const installed = await Promise.race([
              window.electronAPI.getOllamaModels().catch(() => null),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
            ]);
            if (!isActiveAsyncMutation(mutationToken)) {
              return;
            }
            const newest = [...(installed || [])].sort(
              (a, b) => new Date(b.modified).getTime() - new Date(a.modified).getTime(),
            )[0];
            if (!newest) {
              setTestResult({
                success: false,
                error: translate(getLanguage(), "onboarding.script.ollamaNotRunning"),
              });
              setState("llm_setup");
              say("onboarding.script.llmIntro");
              setShowProviders(true);
              return;
            }
            ollamaModel = newest.name;
            setData((d) => ({ ...d, detectedOllamaModel: newest.name }));
          }

          setShowProviders(false);
          setShowApiInput(false);
          setTestResult(null);

          const settings = buildSaveSettings(provider, "", existingSettings);
          if (!isActiveAsyncMutation(mutationToken)) {
            return;
          }
          if (ollamaModel && !existingSettings?.ollama?.model) {
            settings.modelKey = ollamaModel;
            settings.ollama = {
              ...(settings.ollama as Record<string, unknown>),
              model: ollamaModel,
            };
          }
          stageLlmSettings(settings);
          setState("llm_confirmed");
          say("onboarding.script.llmSuccess");
        } else {
          setState("llm_api_key");
          say("onboarding.script.llmNeedKey");
          setShowApiInput(true);
        }
      }, 1500);
    },
    [
      beginAsyncMutation,
      buildSaveSettings,
      clearPendingTransition,
      isActiveAsyncMutation,
      loadExistingLlmSettings,
      providerHasSavedCredentials,
      stageLlmSettings,
    ],
  );

  // Handle API key submission
  const submitApiKey = useCallback(
    async (key: string) => {
      clearPendingTransition();
      const mutationToken = beginAsyncMutation();
      setShowApiInput(false);
      setShowProviders(false);
      setData((d) => ({ ...d, apiKey: key }));
      setState("llm_testing");
      say("onboarding.script.llmTesting");

      // Test the connection
      try {
        const testConfig = buildTestConfig(data.selectedProvider!, key);
        const result = await window.electronAPI.testLLMProvider(testConfig);
        if (!isActiveAsyncMutation(mutationToken)) {
          return;
        }

        if (result.success) {
          // Save the LLM settings
          const existingSettings = await loadExistingLlmSettings();
          if (!isActiveAsyncMutation(mutationToken)) {
            return;
          }
          const saveSettings = buildSaveSettings(data.selectedProvider!, key, existingSettings);
          if (!isActiveAsyncMutation(mutationToken)) {
            return;
          }
          stageLlmSettings(saveSettings);

          setTestResult({ success: true });
          setState("llm_confirmed");
          say("onboarding.script.llmSuccess");
        } else {
          if (!isActiveAsyncMutation(mutationToken)) {
            return;
          }
          setTestResult({ success: false, error: result.error });
          say("onboarding.script.llmError");
          setShowApiInput(true);
        }
      } catch (error) {
        if (!isActiveAsyncMutation(mutationToken)) {
          return;
        }
        setTestResult({
          success: false,
          error:
            error instanceof Error
              ? error.message
              : translate(getLanguage(), "onboarding.script.connectionFailed"),
        });
        say("onboarding.script.llmError");
        setShowApiInput(true);
      }
    },
    [
      beginAsyncMutation,
      buildTestConfig,
      buildSaveSettings,
      clearPendingTransition,
      data.selectedProvider,
      isActiveAsyncMutation,
      loadExistingLlmSettings,
      stageLlmSettings,
    ],
  );

  /**
   * Browser sign-ins whose credential main stores itself (OpenRouter, ChatGPT, Grok). A completed
   * sign-in already proved the credential, so there is no separate connection test.
   */
  const signInWithAccount = useCallback(
    async (route: OnboardingAccountRoute, options: { stay?: boolean } = {}) => {
      const { label, provider } = ONBOARDING_ACCOUNT_ROUTES[route];
      // On the first screen the step doesn't change, so the request being written stays there.
      const stay = options.stay === true;
      clearPendingTransition();
      const mutationToken = beginAsyncMutation();
      // Cancelled or failed on the first screen, it leaves the choice made there as it was.
      if (!stay) setUsesClaudeCode(false);
      setShowProviders(false);
      setShowApiInput(false);
      setTestResult(null);
      setAccountSignInError(null);
      setAccountSignInLoading(route);
      if (!stay) {
        setState("llm_testing");
        if (route === "chatgpt") {
          say("onboarding.script.chatgptSignin");
        } else {
          say("onboarding.script.accountSignin", { label });
        }
      }

      const fail = (error: string) => {
        setAccountSignInError(error);
        if (stay) return;
        setState("llm_setup");
        say("onboarding.script.llmIntro");
        setShowProviders(true);
      };

      try {
        const result =
          route === "openrouter"
            ? await window.electronAPI.openrouterOAuthStart()
            : route === "chatgpt"
              ? await window.electronAPI.openaiSiwcStart()
              : await window.electronAPI.xaiOAuthStart();
        if (!isActiveAsyncMutation(mutationToken)) return;
        if (!result?.success) {
          fail(
            result?.error || translate(getLanguage(), "onboarding.script.signInFailed", { label }),
          );
          return;
        }
        pendingLlmSettingsRef.current = null;
        if (route === "chatgpt") {
          // Sign in with ChatGPT stores the session but leaves the active route alone.
          const existingSettings = await loadExistingLlmSettings();
          if (!isActiveAsyncMutation(mutationToken)) return;
          const recommendedModel =
            "recommendedModel" in result ? result.recommendedModel : undefined;
          const modelKey =
            existingSettings?.openai?.model ||
            recommendedModel ||
            getOnboardingDefaultModel("openai");
          stageLlmSettings(
            buildSaveSettings("openai", "", {
              ...existingSettings,
              providerType: "openai",
              modelKey,
              openai: { ...existingSettings?.openai, model: modelKey },
            } as LLMSettingsData),
          );
        }
        if (stay && pendingLlmSettingsRef.current) {
          await window.electronAPI.saveLLMSettings(pendingLlmSettingsRef.current);
          pendingLlmSettingsRef.current = null;
        }
        if (stay) await leaveClaudeCode();
        if (!isActiveAsyncMutation(mutationToken)) return;
        setData((d) => ({ ...d, apiKey: "", selectedProvider: provider }));
        if (stay) {
          setUsesClaudeCode(false);
          accessChosenRef.current = true;
          setCurrentText("");
          return;
        }
        setTestResult({ success: true });
        setState("llm_confirmed");
        say("onboarding.script.llmSuccess");
      } catch (error) {
        if (!isActiveAsyncMutation(mutationToken)) return;
        fail(
          error instanceof Error
            ? error.message
            : translate(getLanguage(), "onboarding.script.signInFailed", { label }),
        );
      } finally {
        if (isActiveAsyncMutation(mutationToken)) {
          setAccountSignInLoading(null);
        }
      }
    },
    [
      beginAsyncMutation,
      buildSaveSettings,
      clearPendingTransition,
      isActiveAsyncMutation,
      loadExistingLlmSettings,
      stageLlmSettings,
    ],
  );

  const cancelAccountSignIn = useCallback(() => {
    invalidateAsyncMutations();
    setAccountSignInLoading(null);
    setConnecting(false);
  }, [invalidateAsyncMutations]);

  // Claude Code was turned on and picked. In the provider step that finishes the step.
  const confirmClaudeCode = useCallback(() => {
    clearPendingTransition();
    invalidateAsyncMutations();
    setAccountSignInError(null);
    setAccountSignInLoading(null);
    setUsesClaudeCode(true);
    pendingLlmSettingsRef.current = null;
    setData((d) => ({ ...d, apiKey: "", selectedProvider: null }));
    if (state !== "llm_setup") {
      setCurrentText("");
      accessChosenRef.current = true;
      return;
    }
    setShowProviders(false);
    setState("llm_confirmed");
    say("onboarding.script.llmSuccess");
  }, [clearPendingTransition, invalidateAsyncMutations, state]);

  /** Goes on with the ChatGPT account that is already connected. */
  const confirmChatGPT = useCallback(() => {
    clearPendingTransition();
    invalidateAsyncMutations();
    setUsesClaudeCode(false);
    pendingLlmSettingsRef.current = null;
    setData((d) => ({ ...d, apiKey: "", selectedProvider: "openai" }));
    setShowProviders(false);
    setState("llm_confirmed");
    say("onboarding.script.llmSuccess");
  }, [clearPendingTransition, invalidateAsyncMutations]);

  const buildOllamaSettings = useCallback(
    (model: string, existingSettings: LLMSettingsData | null) =>
      buildSaveSettings("ollama", "", {
        ...existingSettings,
        providerType: "ollama",
        modelKey: model,
        ollama: { ...existingSettings?.ollama, model },
      }),
    [buildSaveSettings],
  );

  const buildLmStudioSettings = useCallback(
    (model: string, existingSettings: LLMSettingsData | null) => {
      const settings = buildSaveSettings("openai-compatible", "", {
        ...existingSettings,
        providerType: "openai-compatible",
        modelKey: model,
      });
      const existingCompatible = existingSettings?.openaiCompatible;
      settings.openaiCompatible =
        existingCompatible?.baseUrl === LM_STUDIO_BASE_URL
          ? { ...existingCompatible, model }
          : // Another endpoint's key must not follow to LM Studio; "" clears the saved one. Its
            // routing model names (saving merges into the old entry) name models LM Studio
            // doesn't have, so they point at the detected model or are cleared too.
            {
              baseUrl: LM_STUDIO_BASE_URL,
              model,
              apiKey: "",
              strongModelKey: model,
              cheapModelKey: model,
              automatedTaskModelKey: "",
            };
      return settings;
    },
    [buildSaveSettings],
  );

  /** Connects a provider on the first screen: tested if it takes a key, then saved at once. */
  const connectProvider = useCallback(
    async (choice: OnboardingConnection): Promise<boolean> => {
      clearPendingTransition();
      const token = beginAsyncMutation();
      const { provider } = choice;
      setAccountSignInError(null);
      setConnecting(true);
      try {
        if (choice.key) {
          const result = await window.electronAPI.testLLMProvider(
            buildTestConfig(provider, choice.key),
          );
          if (!isActiveAsyncMutation(token)) return false;
          if (!result.success) throw new Error(result.error || "Connection failed");
        }
        const existing = await loadExistingLlmSettings();
        if (!isActiveAsyncMutation(token)) return false;
        await window.electronAPI.saveLLMSettings(
          choice.local === "ollama"
            ? buildOllamaSettings(choice.model, existing)
            : choice.local === "lmstudio"
              ? buildLmStudioSettings(choice.model, existing)
              : buildSaveSettings(provider, choice.key ?? "", existing),
        );
        await leaveClaudeCode();
        if (!isActiveAsyncMutation(token)) return false;
        pendingLlmSettingsRef.current = null;
        setUsesClaudeCode(false);
        accessChosenRef.current = true;
        setData((d) => ({ ...d, apiKey: "", selectedProvider: provider }));
        setCurrentText("");
        return true;
      } catch (error) {
        if (isActiveAsyncMutation(token)) {
          setAccountSignInError(error instanceof Error ? error.message : "Connection failed");
        }
        return false;
      } finally {
        if (isActiveAsyncMutation(token)) setConnecting(false);
      }
    },
    [
      beginAsyncMutation,
      buildLmStudioSettings,
      buildOllamaSettings,
      buildSaveSettings,
      buildTestConfig,
      clearPendingTransition,
      isActiveAsyncMutation,
      loadExistingLlmSettings,
    ],
  );

  // Use the local Ollama model found by the provider-step probe
  const acceptOllamaDetection = useCallback(async () => {
    clearPendingTransition();
    const mutationToken = beginAsyncMutation();
    setShowProviders(false);
    setUsesClaudeCode(false);
    const modelName = data.detectedOllamaModel || "llama3.2";
    setData((d) => ({ ...d, selectedProvider: "ollama" }));
    sayProviderLine("ollama");

    timeoutRef.current = setTimeout(async () => {
      if (!isActiveAsyncMutation(mutationToken)) {
        return;
      }
      const existingSettings = await loadExistingLlmSettings();
      if (!isActiveAsyncMutation(mutationToken)) {
        return;
      }
      const settings = buildOllamaSettings(modelName, existingSettings);
      if (!isActiveAsyncMutation(mutationToken)) {
        return;
      }
      stageLlmSettings(settings);
      // The state stayed llm_setup until now, so the required-UI effect showed the picker again
      // after the click hid it; hide it as the step leaves llm_setup or it stays over the recap.
      setShowProviders(false);
      setState("llm_confirmed");
      say("onboarding.script.llmSuccess");
    }, 1500);
  }, [
    beginAsyncMutation,
    buildOllamaSettings,
    clearPendingTransition,
    data.detectedOllamaModel,
    isActiveAsyncMutation,
    loadExistingLlmSettings,
    stageLlmSettings,
  ]);

  // Use the LM Studio chat model found by the provider-step probe
  const acceptLmStudioDetection = useCallback(async () => {
    if (!data.detectedLmStudioModel) return;
    clearPendingTransition();
    const mutationToken = beginAsyncMutation();
    setShowProviders(false);
    setUsesClaudeCode(false);
    const modelName = data.detectedLmStudioModel;
    setData((d) => ({ ...d, selectedProvider: "openai-compatible" }));
    sayProviderLine("openai-compatible");

    timeoutRef.current = setTimeout(async () => {
      if (!isActiveAsyncMutation(mutationToken)) {
        return;
      }
      const existingSettings = await loadExistingLlmSettings();
      if (!isActiveAsyncMutation(mutationToken)) {
        return;
      }
      const settings = buildLmStudioSettings(modelName, existingSettings);
      stageLlmSettings(settings);
      // See acceptOllamaDetection: hide the picker again as the step leaves llm_setup.
      setShowProviders(false);
      setState("llm_confirmed");
      say("onboarding.script.llmSuccess");
    }, 1500);
  }, [
    beginAsyncMutation,
    buildLmStudioSettings,
    clearPendingTransition,
    data.detectedLmStudioModel,
    isActiveAsyncMutation,
    loadExistingLlmSettings,
    stageLlmSettings,
  ]);

  // Skip LLM setup means explore-only unless a previously configured provider exists.
  const skipLLMSetup = useCallback(async () => {
    clearPendingTransition();
    const mutationToken = beginAsyncMutation();
    setShowProviders(false);
    setShowApiInput(false);
    setTestResult(null);

    const existingSettings = await loadExistingLlmSettings();
    if (!isActiveAsyncMutation(mutationToken)) {
      return;
    }

    const fallbackProvider =
      existingSettings?.providerType &&
      providerHasSavedCredentials(existingSettings.providerType, existingSettings)
        ? existingSettings.providerType
        : null;
    if (!isActiveAsyncMutation(mutationToken)) {
      return;
    }
    pendingLlmSettingsRef.current = null;

    setData((d) => ({
      ...d,
      apiKey: "",
      selectedProvider: fallbackProvider,
    }));

    setState("recap");
    saySource(recapIntroSource(data.assistantName));
  }, [
    beginAsyncMutation,
    clearPendingTransition,
    data.assistantName,
    isActiveAsyncMutation,
    loadExistingLlmSettings,
    providerHasSavedCredentials,
  ]);

  // Save onboarding choices to settings
  const saveOnboardingSettings = useCallback(async (): Promise<OnboardingSaveResult> => {
    const name = data.assistantName || "CoWork";
    const responseStyle = deriveResponseStylePreferences(data);
    const activePersona = deriveOnboardingPersona(data);
    const activePersonality = deriveOnboardingPersonalityPreset(data);
    try {
      // Task-first setup must not reset existing identity, memory, or workspace preferences.
      if (firstResultModeRef.current) {
        if (pendingLlmSettingsRef.current) {
          await window.electronAPI.saveLLMSettings(pendingLlmSettingsRef.current);
          pendingLlmSettingsRef.current = null;
        }
        return { success: true };
      }
      // Save to AppearanceSettings (for backward compatibility)
      const currentAppearance = await window.electronAPI.getAppearanceSettings();
      await window.electronAPI.saveAppearanceSettings({
        ...currentAppearance,
        assistantName: name,
      });

      // Save to PersonalitySettings (primary location for agent identity)
      const currentPersonality = await window.electronAPI.getPersonalitySettings();
      await window.electronAPI.savePersonalitySettings({
        ...currentPersonality,
        activePersonality,
        agentName: name,
        workStyle: data.workStyle || undefined,
        activePersona,
        relationship: {
          ...currentPersonality.relationship,
          userName: data.userName.trim() || currentPersonality.relationship?.userName,
        },
        responseStyle,
      });

      if (window.electronAPI?.saveVoiceSettings && data.voiceEnabled !== null) {
        await window.electronAPI.saveVoiceSettings({
          enabled: data.voiceEnabled,
          responseMode: "auto",
        });
      }

      // Pulse consent is asked after the first successful task (PulseConsentPrompt), not
      // here. Only an explicit choice already made elsewhere is preserved; an untouched
      // default must not be recorded as "declined".

      const pendingLlmSettings = pendingLlmSettingsRef.current;
      if (pendingLlmSettings) {
        await window.electronAPI.saveLLMSettings(pendingLlmSettings);
        pendingLlmSettingsRef.current = null;
      }

      if (
        window.electronAPI?.getMemoryFeaturesSettings &&
        window.electronAPI?.saveMemoryFeaturesSettings
      ) {
        const currentMemoryFeatures = await window.electronAPI.getMemoryFeaturesSettings();
        await window.electronAPI.saveMemoryFeaturesSettings({
          ...currentMemoryFeatures,
          contextPackInjectionEnabled: data.memoryEnabled,
          heartbeatMaintenanceEnabled: data.memoryEnabled
            ? currentMemoryFeatures.heartbeatMaintenanceEnabled
            : false,
        });
      }

      if (
        window.electronAPI?.listWorkspaces &&
        window.electronAPI?.getTempWorkspace &&
        window.electronAPI?.getMemorySettings &&
        window.electronAPI?.saveMemorySettings
      ) {
        const [workspaces, tempWorkspace] = await Promise.all([
          window.electronAPI.listWorkspaces().catch(() => []),
          window.electronAPI.getTempWorkspace().catch(() => null),
        ]);

        const workspaceIds = new Set<string>();
        for (const workspace of workspaces || []) {
          if (workspace?.id) workspaceIds.add(workspace.id);
        }
        if (tempWorkspace?.id) workspaceIds.add(tempWorkspace.id);

        for (const targetWorkspaceId of Array.from(workspaceIds)) {
          const currentMemorySettings =
            await window.electronAPI.getMemorySettings(targetWorkspaceId);
          const nextPrivacyMode: typeof currentMemorySettings.privacyMode = data.memoryEnabled
            ? currentMemorySettings.privacyMode === "disabled"
              ? "normal"
              : currentMemorySettings.privacyMode
            : "disabled";
          const nextMemorySettings = {
            ...currentMemorySettings,
            enabled: data.memoryEnabled,
            autoCapture: data.memoryEnabled,
            privacyMode: nextPrivacyMode,
          };

          const isUnchanged =
            currentMemorySettings.enabled === nextMemorySettings.enabled &&
            currentMemorySettings.autoCapture === nextMemorySettings.autoCapture &&
            currentMemorySettings.privacyMode === nextMemorySettings.privacyMode;
          if (isUnchanged) continue;

          await window.electronAPI.saveMemorySettings({
            workspaceId: targetWorkspaceId,
            settings: nextMemorySettings,
          });
        }
      }

      if (
        workspaceId &&
        window.electronAPI?.initWorkspaceKit &&
        window.electronAPI?.applyOnboardingProfile
      ) {
        await window.electronAPI.initWorkspaceKit({
          workspaceId,
          mode: "missing",
        });
        await window.electronAPI.applyOnboardingProfile({
          workspaceId,
          data,
        });
      } else if (window.electronAPI?.applyOnboardingProfile) {
        await window.electronAPI.applyOnboardingProfile({
          workspaceId: null,
          data,
        });
      }
      // The model is connected now: write the taste summary from the references saved in
      // the taste step. It runs in the background; Settings > Personality > Taste shows it.
      void describeOnboardingTaste();
      return { success: true };
    } catch (error) {
      console.error("Failed to save onboarding settings:", error);
      return {
        success: false,
        error:
          error instanceof Error && error.message.trim()
            ? error.message
            : translate(getLanguage(), "onboarding.script.saveError"),
      };
    }
  }, [data, workspaceId]);

  useEffect(() => {
    saveOnboardingSettingsRef.current = saveOnboardingSettings;
  }, [saveOnboardingSettings]);

  // Onboarding answers stay in memory until final completion; clear older persisted drafts.
  useEffect(() => {
    if (!canPersistRef.current) return;

    if (state === "dormant" || state === "transitioning") {
      clearResumeSnapshot();
    }
  }, [state]);

  // Keep the style countdown moving while the implication panel is visible.
  useEffect(() => {
    if (state !== "reflect_style" || !showStyleImplications || styleCountdown <= 0) {
      clearStyleCountdownInterval();
      return;
    }

    if (styleCountdownIntervalRef.current !== null) {
      return;
    }

    styleCountdownIntervalRef.current = window.setInterval(() => {
      setStyleCountdown((prev) => {
        if (prev <= 1) {
          clearStyleCountdownInterval();
          setShowStyleImplications(false);
          setState("ask_memory_trust");
          say("onboarding.script.askMemoryTrust");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, [clearStyleCountdownInterval, showStyleImplications, state, styleCountdown]);

  // Ensure the current step always has its required text and input controls.
  useEffect(() => {
    if (state === "dormant" || state === "transitioning") return;

    const requiredUi = getRequiredUiForState(state);
    const fallbackSource = getFallbackSourceForState(state, data, greetingIndex);

    if (!currentText && fallbackSource) {
      saySource(fallbackSource);
    }
    if (requiredUi.showInput && !showInput) {
      setShowInput(true);
    }
    if (requiredUi.showProviders && !showProviders) {
      setShowProviders(true);
    }
    if (requiredUi.showApiInput && !showApiInput) {
      setShowApiInput(true);
    }
    if (requiredUi.showPersonaOptions && !showPersonaOptions) {
      setShowPersonaOptions(true);
    }
    if (requiredUi.showVoiceOptions && !showVoiceOptions) {
      setShowVoiceOptions(true);
    }
  }, [
    state,
    firstResultMode,
    data,
    greetingIndex,
    currentText,
    showInput,
    showProviders,
    showApiInput,
    showPersonaOptions,
    showVoiceOptions,
    saySource,
  ]);

  return {
    // State
    state,
    finishImportOffer,
    firstResultMode,
    preparingFirstResult,
    currentText,
    showInput,
    showProviders,
    showApiInput,
    showStyleImplications,
    showPersonaOptions,
    showVoiceOptions,
    showIntroContinue,
    styleCountdown,
    testResult,
    accountSignInError,
    accountSignInLoading,
    usesClaudeCode,
    data,

    // Actions
    start,
    startFirstResult,
    personalizeFirst,
    onAwakeningComplete,
    onTextComplete,
    continueFromIntro,
    submitName,
    submitAssistantTraits,
    submitUserProfile,
    submitTaste,
    submitTimeDrains,
    submitPriorities,
    submitWorkflowTools,
    submitResponseStyle,
    submitAdditionalGuidance,
    submitVoicePreference,
    submitWorkStyle,
    changeWorkStyle,
    setMemoryTrustChoice,
    submitMemoryTrust,
    continueFromRecap,
    completeOnboarding,
    exitOnboarding,
    editRecapSection,
    updateData: (updates: Partial<OnboardingData>) => setData((d) => ({ ...d, ...updates })),
    canGoBack,
    goBack,
    selectProvider,
    submitApiKey,
    signInWithAccount,
    connectProvider,
    connecting,
    cancelAccountSignIn,
    confirmClaudeCode,
    confirmChatGPT,
    skipLLMSetup,
    acceptOllamaDetection,
    acceptLmStudioDetection,

    // Update functions
    setApiKey: (key: string) => setData((d) => ({ ...d, apiKey: key })),
    setOllamaUrl: (url: string) => setData((d) => ({ ...d, ollamaUrl: url })),
  };
}

export default useOnboardingFlow;
