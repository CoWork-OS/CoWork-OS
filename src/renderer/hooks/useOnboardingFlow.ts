import { useState, useCallback, useEffect, useRef } from "react";
import {
  AGENT_IMPORT_SOURCE_NAMES,
  type LLMProviderType,
  type LLMSettingsData,
  type PersonaId,
} from "../../shared/types";
import { leaveOwnAgents, readFirstTaskAccess } from "../components/Onboarding/first-task-access";
import { ipcErrorMessage } from "../utils/ipc-error-message";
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

// Conversation script - cinematic tone with clear product positioning
const SCRIPT = {
  greeting: [
    "Initializing...",
    "Systems online.",
    "I'm your open-source AI super app: one workspace for tools, files, memory, agents, and automation.",
  ],
  ask_name: "Before we start, what should I call myself?",
  confirm_name: (name: string) =>
    name
      ? `${name}. Great choice. I'll carry that into every conversation.`
      : "I'll go by CoWork OS. Ready when you are.",
  ask_assistant_traits: "What kind of assistant do you want me to be? Pick what fits.",
  confirm_assistant_traits:
    "Good. I have the shape of the role now. Let me understand who I'm working with.",
  ask_user_profile: "And what should I call you?",
  confirm_user_profile: "Got it. I'll use that so this feels personal from the start.",
  ask_taste: "Show me what you like: pick what you make and save three references.",
  confirm_taste_saved: "Noted. Your designs will start from that taste.",
  confirm_taste_skipped: "No problem. You can add your taste later in Settings.",
  ask_time_drains:
    "Where does your time disappear most often? Pick the things that actually drag on your day.",
  confirm_time_drains:
    "Good. Those are exactly the kinds of bottlenecks I should be paying attention to.",
  ask_priorities:
    "Given what you told me, what do you want the most help with first? Pick your top priorities.",
  confirm_priorities: "Perfect. That's concrete enough to optimize around from the start.",
  ask_tools:
    "What apps or tools are central to your workflow? Include anything I should treat like home base.",
  confirm_tools:
    "Good. I'll treat that stack as your working surface instead of starting from scratch each time.",
  ask_response_style: "How do you like your responses?",
  confirm_response_style:
    "Understood. I'll keep that response shape consistent unless the task clearly needs otherwise.",
  ask_additional_guidance:
    "One last thing before setup: is there anything you'd always want me to keep in mind?",
  confirm_additional_guidance: "Good. I'll carry that forward as part of how I operate with you.",
  ask_voice: "Would you like spoken responses when they help?",
  confirm_voice_on: "Great. I'll speak when it adds clarity.",
  confirm_voice_off: "No problem. We'll stay text-first for now.",
  ask_work_style: "I want to match your pace. Do you prefer clear plans, or flexible execution?",
  reflect_style_planner: "Perfect. I'll structure the work and keep progress visible.",
  reflect_style_flexible: "Great. I'll move quickly and adapt as context changes.",
  // Implications shown after work style selection
  style_implications_planner: [
    "• I'll map work into clear step-by-step plans",
    "• You'll get steady updates with explicit next actions",
    "• I'll remember repeat patterns so future tasks start faster",
  ],
  style_implications_flexible: [
    "• I'll start fast and adjust in real time",
    "• We'll iterate quickly instead of over-planning upfront",
    "• I'll carry forward context from our conversations",
  ],
  ask_memory_trust:
    "One trust setting before we continue: decide whether I should remember helpful context across conversations.",
  confirm_memory_trust_on:
    "Great. I'll keep useful preferences and context, and you can edit or delete memory anytime.",
  confirm_memory_trust_off:
    "Understood. I'll keep memory fully off with no memory storage for now. You can enable it later in Settings > Memory.",
  transition_setup: "Now connect the AI access you want to use.",
  import_offer: (names: string) =>
    `I found ${names} on this computer. Want to bring your instructions, memory and skills along?`,
  llm_intro: "Connect AI access to run your task.",
  llm_selected: (provider: string) => {
    const responses: Record<string, string> = {
      anthropic: "Claude. That's a good match for us.",
      openai: "OpenAI. Classic and reliable.",
      gemini: "Gemini. Let's see what we can do together.",
      ollama: "Local with Ollama. I like the privacy.",
      "openai-compatible": "Local with LM Studio. I like the privacy.",
      openrouter: "OpenRouter. Lots of options to explore.",
      bedrock: "AWS Bedrock. Enterprise-ready.",
      groq: "Groq. Speedy and efficient.",
      xai: "Grok. Let's put xAI to work.",
      deepseek: "DeepSeek. Practical and cost-efficient.",
      kimi: "Kimi. Solid choice.",
      "nano-gpt": "NanoGPT. Flexible model routing.",
      "opencode-go": "OpenCode Go. Lots of open models for one flat price.",
      zai: "Z.ai GLM. Strong open models at a low price.",
      minimax: "MiniMax. Fast and affordable.",
    };
    return responses[provider] || "Good choice.";
  },
  llm_need_key: "Enter the credential required by this model route.",
  chatgpt_signin: "Opening ChatGPT sign-in...",
  account_signin: (label: string) => `Finish signing in to ${label} in your browser...`,
  llm_testing: "Connecting...",
  llm_success: "Connection confirmed. Your workspace is ready with this model route.",
  llm_error: "That didn't connect. Want to try another key?",
  recap_intro: (name: string) => `Quick recap${name ? `, ${name}` : ""}, before we begin.`,
  final_try_prompt: (name: string) =>
    `${name || "CoWork OS"} is ready. Give me one quick prompt by voice or text.`,
  completion: (name: string) =>
    `All set${name ? `, ${name}` : ""}. Tell me what you want done, or just talk with me.`,
  save_error:
    "I couldn't save your onboarding setup cleanly. Review the recap and try entering CoWork OS again.",
};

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

const getFallbackTextForState = (
  state: OnboardingState,
  data: OnboardingData,
  greetingIndex: number,
): string => {
  switch (state) {
    case "greeting": {
      const index = Math.min(Math.max(greetingIndex, 0), SCRIPT.greeting.length - 1);
      return SCRIPT.greeting[index];
    }
    case "ask_name":
      return SCRIPT.ask_name;
    case "confirm_name":
      return SCRIPT.confirm_name(data.assistantName);
    case "ask_assistant_traits":
      return SCRIPT.ask_assistant_traits;
    case "confirm_assistant_traits":
      return SCRIPT.confirm_assistant_traits;
    case "ask_user_profile":
      return SCRIPT.ask_user_profile;
    case "confirm_user_profile":
      return SCRIPT.confirm_user_profile;
    case "ask_taste":
      return SCRIPT.ask_taste;
    case "confirm_taste":
      return SCRIPT.confirm_taste_saved;
    case "ask_time_drains":
      return SCRIPT.ask_time_drains;
    case "confirm_time_drains":
      return SCRIPT.confirm_time_drains;
    case "ask_priorities":
      return SCRIPT.ask_priorities;
    case "confirm_priorities":
      return SCRIPT.confirm_priorities;
    case "ask_tools":
      return SCRIPT.ask_tools;
    case "confirm_tools":
      return SCRIPT.confirm_tools;
    case "ask_response_style":
      return SCRIPT.ask_response_style;
    case "confirm_response_style":
      return SCRIPT.confirm_response_style;
    case "ask_additional_guidance":
      return SCRIPT.ask_additional_guidance;
    case "confirm_additional_guidance":
      return SCRIPT.confirm_additional_guidance;
    case "ask_voice":
      return SCRIPT.ask_voice;
    case "confirm_voice":
      return data.voiceEnabled ? SCRIPT.confirm_voice_on : SCRIPT.confirm_voice_off;
    case "ask_work_style":
      return SCRIPT.ask_work_style;
    case "reflect_style":
      return data.workStyle === "planner"
        ? SCRIPT.reflect_style_planner
        : SCRIPT.reflect_style_flexible;
    case "ask_memory_trust":
      return SCRIPT.ask_memory_trust;
    case "confirm_memory_trust":
      return data.memoryEnabled ? SCRIPT.confirm_memory_trust_on : SCRIPT.confirm_memory_trust_off;
    case "transition_setup":
      return SCRIPT.transition_setup;
    case "import_offer":
      return SCRIPT.import_offer("another agent");
    case "llm_setup":
      return SCRIPT.llm_intro;
    case "llm_api_key":
      return SCRIPT.llm_need_key;
    case "llm_testing":
      return SCRIPT.llm_testing;
    case "llm_confirmed":
      return SCRIPT.llm_success;
    case "recap":
      return SCRIPT.recap_intro(data.assistantName);
    case "final_try":
      return SCRIPT.final_try_prompt(data.assistantName);
    case "completion":
      return SCRIPT.completion(data.assistantName);
    default:
      return "";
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

export function useOnboardingFlow({ onComplete, workspaceId }: UseOnboardingOptions) {
  const [state, setState] = useState<OnboardingState>("first_result");
  const [firstResultMode, setFirstResultMode] = useState(true);
  const [preparingFirstResult, setPreparingFirstResult] = useState(false);
  const preparingFirstResultRef = useRef(false);
  const firstResultModeRef = useRef(true);
  const [currentText, setCurrentText] = useState("");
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

  // The person's own Claude Code or other agent runs their sessions, so no provider is needed.
  const [ownAgent, setOwnAgent] = useState<string | null>(null);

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
    error: SCRIPT.save_error,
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
    setCurrentText("");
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
    setCurrentText(SCRIPT.greeting[0]);
    setGreetingIndex(0);
  }, []);

  // Handle typewriter complete for each state
  const onTextComplete = useCallback(() => {
    switch (state) {
      case "greeting":
        if (greetingIndex < SCRIPT.greeting.length - 1) {
          // Show next greeting line
          timeoutRef.current = setTimeout(() => {
            setShowIntroContinue(false);
            setGreetingIndex((i) => i + 1);
            setCurrentText(SCRIPT.greeting[greetingIndex + 1]);
          }, 800);
        } else {
          setShowIntroContinue(true);
        }
        break;

      case "confirm_name":
        timeoutRef.current = setTimeout(() => {
          setState("ask_user_profile");
          setCurrentText(SCRIPT.ask_user_profile);
        }, 1200);
        break;

      case "confirm_assistant_traits":
        timeoutRef.current = setTimeout(() => {
          setState("ask_user_profile");
          setCurrentText(SCRIPT.ask_user_profile);
        }, 1200);
        break;

      case "confirm_user_profile":
        timeoutRef.current = setTimeout(() => {
          setState("ask_taste");
          setCurrentText(SCRIPT.ask_taste);
        }, 1200);
        break;

      case "confirm_taste":
        timeoutRef.current = setTimeout(() => {
          setState("transition_setup");
          setCurrentText(SCRIPT.transition_setup);
        }, 1200);
        break;

      case "confirm_time_drains":
        timeoutRef.current = setTimeout(() => {
          setState("ask_priorities");
          setCurrentText(SCRIPT.ask_priorities);
        }, 1200);
        break;

      case "confirm_priorities":
        timeoutRef.current = setTimeout(() => {
          setState("ask_tools");
          setCurrentText(SCRIPT.ask_tools);
        }, 1200);
        break;

      case "confirm_tools":
        timeoutRef.current = setTimeout(() => {
          setState("ask_response_style");
          setCurrentText(SCRIPT.ask_response_style);
        }, 1200);
        break;

      case "confirm_response_style":
        timeoutRef.current = setTimeout(() => {
          setState("ask_additional_guidance");
          setCurrentText(SCRIPT.ask_additional_guidance);
        }, 1200);
        break;

      case "confirm_additional_guidance":
        timeoutRef.current = setTimeout(() => {
          setState("ask_voice");
          setCurrentText(SCRIPT.ask_voice);
          setShowVoiceOptions(true);
        }, 1200);
        break;

      case "confirm_voice":
        timeoutRef.current = setTimeout(() => {
          setState("ask_work_style");
          setCurrentText(SCRIPT.ask_work_style);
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
          setCurrentText(SCRIPT.transition_setup);
        }, 1200);
        break;

      case "transition_setup":
        if (!importOfferedRef.current && importSourcesRef.current.length > 0) {
          importOfferedRef.current = true;
          const found = importSourcesRef.current;
          const names =
            found.length > 1 ? `${found.slice(0, -1).join(", ")} and ${found.at(-1)}` : found[0];
          timeoutRef.current = setTimeout(() => {
            setState("import_offer");
            setCurrentText(SCRIPT.import_offer(names));
          }, 900);
          break;
        }
        if (accessChosenRef.current) {
          setState("llm_confirmed");
          setCurrentText(SCRIPT.llm_success);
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
              setCurrentText(SCRIPT.llm_intro);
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
        if (!ownAgent) {
          // If this isn't kept, the task would still go to that agent, so the choice is asked again.
          void leaveOwnAgents().catch((error) => {
            clearPendingTransition();
            setAccountSignInError(error instanceof Error ? error.message : String(error));
            setState("llm_setup");
            setCurrentText(SCRIPT.llm_intro);
            setShowProviders(true);
          });
        }
        timeoutRef.current = setTimeout(() => {
          setState("recap");
          setCurrentText(SCRIPT.recap_intro(data.assistantName));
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
                  setCurrentText(result.error || SCRIPT.save_error);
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
                      setCurrentText(error instanceof Error ? error.message : SCRIPT.save_error);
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
    ownAgent,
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
      assistantName: trimmedName || "CoWork OS",
    }));
    setState("confirm_name");
    setCurrentText(SCRIPT.confirm_name(trimmedName));
  }, []);

  const continueFromIntro = useCallback(() => {
    clearPendingTransition();
    setShowIntroContinue(false);
    setState("ask_name");
    setCurrentText(SCRIPT.ask_name);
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
      setCurrentText(SCRIPT.confirm_assistant_traits);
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
    setCurrentText(SCRIPT.confirm_user_profile);
  }, []);

  /** The taste step saves as you go; this only moves on. */
  const submitTaste = useCallback((skipped: boolean) => {
    setState("confirm_taste");
    setCurrentText(skipped ? SCRIPT.confirm_taste_skipped : SCRIPT.confirm_taste_saved);
  }, []);

  const submitTimeDrains = useCallback((timeDrains: OnboardingTimeDrainId[], other: string) => {
    setData((d) => ({
      ...d,
      timeDrains: Array.from(new Set(timeDrains)),
      timeDrainsOther: other.trim(),
    }));
    setState("confirm_time_drains");
    setCurrentText(SCRIPT.confirm_time_drains);
  }, []);

  const submitPriorities = useCallback((priorities: OnboardingPriorityId[], other: string) => {
    setData((d) => ({
      ...d,
      priorities: Array.from(new Set(priorities)),
      prioritiesOther: other.trim(),
    }));
    setState("confirm_priorities");
    setCurrentText(SCRIPT.confirm_priorities);
  }, []);

  const submitWorkflowTools = useCallback((workflowTools: string) => {
    setData((d) => ({
      ...d,
      workflowTools: workflowTools.trim(),
    }));
    setState("confirm_tools");
    setCurrentText(SCRIPT.confirm_tools);
  }, []);

  const submitResponseStyle = useCallback(
    (responseStyle: OnboardingResponseStyleId, customResponseStyle = "") => {
      setData((d) => ({
        ...d,
        responseStyle,
        responseStyleCustom: customResponseStyle.trim(),
      }));
      setState("confirm_response_style");
      setCurrentText(SCRIPT.confirm_response_style);
    },
    [],
  );

  const submitAdditionalGuidance = useCallback((additionalGuidance: string) => {
    setData((d) => ({
      ...d,
      additionalGuidance: additionalGuidance.trim(),
    }));
    setState("confirm_additional_guidance");
    setCurrentText(SCRIPT.confirm_additional_guidance);
  }, []);

  // Handle voice preference selection
  const submitVoicePreference = useCallback(async (enabled: boolean) => {
    setShowVoiceOptions(false);
    setData((d) => ({ ...d, voiceEnabled: enabled }));
    setState("confirm_voice");
    setCurrentText(enabled ? SCRIPT.confirm_voice_on : SCRIPT.confirm_voice_off);
  }, []);

  // Handle work style selection
  const submitWorkStyle = useCallback((style: "planner" | "flexible") => {
    setShowInput(false);
    setShowStyleImplications(false);
    setStyleCountdown(0);
    setData((d) => ({ ...d, workStyle: style }));
    setState("reflect_style");
    setCurrentText(
      style === "planner" ? SCRIPT.reflect_style_planner : SCRIPT.reflect_style_flexible,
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
    setCurrentText(SCRIPT.ask_work_style);
    setShowInput(true);
  }, [clearPendingTransition, clearStyleCountdownInterval, invalidateAsyncMutations]);

  const setMemoryTrustChoice = useCallback((enabled: boolean) => {
    setData((d) => ({ ...d, memoryEnabled: enabled }));
  }, []);

  const submitMemoryTrust = useCallback((enabled: boolean) => {
    setData((d) => ({ ...d, memoryEnabled: enabled }));
    setState("confirm_memory_trust");
    setCurrentText(enabled ? SCRIPT.confirm_memory_trust_on : SCRIPT.confirm_memory_trust_off);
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
          if (isActiveAsyncMutation(token)) setOwnAgent(access.agent ?? null);
        } catch {
          configured = false;
        }
      }
      if (!isActiveAsyncMutation(token)) return;
      if (configured) {
        setState("llm_confirmed");
        setCurrentText(SCRIPT.llm_success);
      } else {
        setState("transition_setup");
        setCurrentText(SCRIPT.transition_setup);
      }
    },
    [beginAsyncMutation, clearPendingTransition, isActiveAsyncMutation],
  );

  const continueFromRecap = useCallback(() => {
    setState("final_try");
    setCurrentText(SCRIPT.final_try_prompt(data.assistantName));
  }, [data.assistantName]);

  const completeOnboarding = useCallback(() => {
    setState("completion");
    setCurrentText(SCRIPT.completion(data.assistantName));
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
        setCurrentText("Starting your task…");
        return access.route;
      } else {
        setCurrentText(
          access.problem ?? "Connect AI access to run your task, then start it again.",
        );
      }
    } catch {
      if (!isActiveAsyncMutation(token)) return;
      setCurrentText("Choose AI access for your task, then start it again.");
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
    setCurrentText(SCRIPT.ask_name);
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
      setCurrentText(error instanceof Error ? error.message : SCRIPT.save_error);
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
          setCurrentText(SCRIPT.ask_name);
          setShowInput(true);
          return;

        case "assistant_traits":
          setState("ask_assistant_traits");
          setCurrentText(SCRIPT.ask_assistant_traits);
          return;

        case "user_profile":
          setState("ask_user_profile");
          setCurrentText(SCRIPT.ask_user_profile);
          return;

        case "time_drains":
          setState("ask_time_drains");
          setCurrentText(SCRIPT.ask_time_drains);
          return;

        case "priorities":
          setState("ask_priorities");
          setCurrentText(SCRIPT.ask_priorities);
          return;

        case "tools":
          setState("ask_tools");
          setCurrentText(SCRIPT.ask_tools);
          return;

        case "response_style":
          setState("ask_response_style");
          setCurrentText(SCRIPT.ask_response_style);
          return;

        case "guidance":
          setState("ask_additional_guidance");
          setCurrentText(SCRIPT.ask_additional_guidance);
          return;

        case "voice":
          setState("ask_voice");
          setCurrentText(SCRIPT.ask_voice);
          setShowVoiceOptions(true);
          return;

        case "style":
          setState("ask_work_style");
          setCurrentText(SCRIPT.ask_work_style);
          setShowInput(true);
          return;

        case "memory":
          setState("ask_memory_trust");
          setCurrentText(SCRIPT.ask_memory_trust);
          return;

        case "model":
          setState("llm_setup");
          setCurrentText(SCRIPT.llm_intro);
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
      setCurrentText("");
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
        setCurrentText("");
        return;

      case "ask_assistant_traits":
        setState("ask_name");
        setCurrentText(SCRIPT.ask_name);
        setShowInput(true);
        return;

      case "ask_user_profile":
        setState("ask_name");
        setCurrentText(SCRIPT.ask_name);
        setShowInput(true);
        return;

      case "ask_taste":
        setState("ask_user_profile");
        setCurrentText(SCRIPT.ask_user_profile);
        return;

      case "ask_time_drains":
        setState("ask_user_profile");
        setCurrentText(SCRIPT.ask_user_profile);
        return;

      case "ask_priorities":
        setState("ask_time_drains");
        setCurrentText(SCRIPT.ask_time_drains);
        return;

      case "ask_tools":
        setState("ask_priorities");
        setCurrentText(SCRIPT.ask_priorities);
        return;

      case "ask_response_style":
        setState("ask_tools");
        setCurrentText(SCRIPT.ask_tools);
        return;

      case "ask_additional_guidance":
        setState("ask_response_style");
        setCurrentText(SCRIPT.ask_response_style);
        return;

      case "ask_voice":
        setShowVoiceOptions(false);
        setShowInput(false);
        setState("ask_additional_guidance");
        setCurrentText(SCRIPT.ask_additional_guidance);
        return;

      case "ask_work_style":
        setShowInput(false);
        setShowVoiceOptions(true);
        setShowPersonaOptions(false);
        setState("ask_voice");
        setCurrentText(SCRIPT.ask_voice);
        return;

      case "reflect_style":
        setShowProviders(false);
        setShowApiInput(false);
        setShowStyleImplications(false);
        setStyleCountdown(0);
        setShowInput(true);
        setState("ask_work_style");
        setCurrentText(SCRIPT.ask_work_style);
        return;

      case "ask_memory_trust":
        setState("ask_work_style");
        setCurrentText(SCRIPT.ask_work_style);
        setShowInput(true);
        return;

      case "llm_setup":
        setShowProviders(false);
        if (data.workStyle) {
          setState("ask_memory_trust");
          setCurrentText(SCRIPT.ask_memory_trust);
        } else {
          setState("ask_taste");
          setCurrentText(SCRIPT.ask_taste);
        }
        return;

      case "llm_api_key":
        setShowApiInput(false);
        setShowProviders(true);
        setTestResult(null);
        setState("llm_setup");
        setCurrentText(SCRIPT.llm_intro);
        return;

      case "recap":
        setShowProviders(true);
        setShowApiInput(false);
        setState("llm_setup");
        setCurrentText(SCRIPT.llm_intro);
        return;

      case "final_try":
        setState("recap");
        setCurrentText(SCRIPT.recap_intro(data.assistantName));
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
      setOwnAgent(null);
      setData((d) => ({ ...d, selectedProvider: provider }));
      setCurrentText(SCRIPT.llm_selected(provider));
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
                error:
                  "Ollama isn't running or has no models. Start Ollama and run `ollama pull qwen3`, then pick it again.",
              });
              setState("llm_setup");
              setCurrentText(SCRIPT.llm_intro);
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
          setCurrentText(SCRIPT.llm_success);
        } else {
          setState("llm_api_key");
          setCurrentText(SCRIPT.llm_need_key);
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
      setCurrentText(SCRIPT.llm_testing);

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
          setCurrentText(SCRIPT.llm_success);
        } else {
          if (!isActiveAsyncMutation(mutationToken)) {
            return;
          }
          setTestResult({ success: false, error: result.error });
          setCurrentText(SCRIPT.llm_error);
          setShowApiInput(true);
        }
      } catch (error) {
        if (!isActiveAsyncMutation(mutationToken)) {
          return;
        }
        setTestResult({
          success: false,
          error: error instanceof Error ? error.message : "Connection failed",
        });
        setCurrentText(SCRIPT.llm_error);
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
      if (!stay) setOwnAgent(null);
      setShowProviders(false);
      setShowApiInput(false);
      setTestResult(null);
      setAccountSignInError(null);
      setAccountSignInLoading(route);
      if (!stay) {
        setState("llm_testing");
        setCurrentText(route === "chatgpt" ? SCRIPT.chatgpt_signin : SCRIPT.account_signin(label));
      }

      const fail = (error: string) => {
        setAccountSignInError(error);
        if (stay) return;
        setState("llm_setup");
        setCurrentText(SCRIPT.llm_intro);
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
          fail(result?.error || `${label} sign-in failed`);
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
        if (stay) await leaveOwnAgents();
        if (!isActiveAsyncMutation(mutationToken)) return;
        setData((d) => ({ ...d, apiKey: "", selectedProvider: provider }));
        if (stay) {
          setOwnAgent(null);
          accessChosenRef.current = true;
          setCurrentText("");
          return;
        }
        setTestResult({ success: true });
        setState("llm_confirmed");
        setCurrentText(SCRIPT.llm_success);
      } catch (error) {
        if (!isActiveAsyncMutation(mutationToken)) return;
        fail(error instanceof Error ? error.message : `${label} sign-in failed`);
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

  // Claude Code or another agent was picked. In the provider step that finishes the step.
  const confirmOwnAgent = useCallback(
    (name: string) => {
      clearPendingTransition();
      invalidateAsyncMutations();
      setAccountSignInError(null);
      setAccountSignInLoading(null);
      setOwnAgent(name);
      pendingLlmSettingsRef.current = null;
      setData((d) => ({ ...d, apiKey: "", selectedProvider: null }));
      if (state !== "llm_setup") {
        setCurrentText("");
        accessChosenRef.current = true;
        return;
      }
      setShowProviders(false);
      setState("llm_confirmed");
      setCurrentText(SCRIPT.llm_success);
    },
    [clearPendingTransition, invalidateAsyncMutations, state],
  );

  /** On the first screen: goes back to the provider that is already connected. */
  const returnToProvider = useCallback(async (provider: LLMProviderType) => {
    setAccountSignInError(null);
    try {
      await leaveOwnAgents();
      setOwnAgent(null);
      accessChosenRef.current = true;
      setData((d) => ({ ...d, apiKey: "", selectedProvider: provider }));
      setCurrentText("");
    } catch (error) {
      setAccountSignInError(ipcErrorMessage(error));
    }
  }, []);

  /** A model finished its download on the first screen and is selected; the main process saved it. */
  const confirmLocalModel = useCallback(() => {
    pendingLlmSettingsRef.current = null;
    setAccountSignInError(null);
    setOwnAgent(null);
    accessChosenRef.current = true;
    setData((d) => ({ ...d, apiKey: "", selectedProvider: "this-computer" }));
    setCurrentText("");
  }, []);

  /** Goes on with the ChatGPT account that is already connected. */
  const confirmChatGPT = useCallback(() => {
    clearPendingTransition();
    invalidateAsyncMutations();
    setOwnAgent(null);
    pendingLlmSettingsRef.current = null;
    setData((d) => ({ ...d, apiKey: "", selectedProvider: "openai" }));
    setShowProviders(false);
    setState("llm_confirmed");
    setCurrentText(SCRIPT.llm_success);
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
        await leaveOwnAgents();
        if (!isActiveAsyncMutation(token)) return false;
        pendingLlmSettingsRef.current = null;
        setOwnAgent(null);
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
    setOwnAgent(null);
    const modelName = data.detectedOllamaModel || "llama3.2";
    setData((d) => ({ ...d, selectedProvider: "ollama" }));
    setCurrentText(SCRIPT.llm_selected("ollama"));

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
      setCurrentText(SCRIPT.llm_success);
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
    setOwnAgent(null);
    const modelName = data.detectedLmStudioModel;
    setData((d) => ({ ...d, selectedProvider: "openai-compatible" }));
    setCurrentText(SCRIPT.llm_selected("openai-compatible"));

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
      setCurrentText(SCRIPT.llm_success);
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
    setCurrentText(SCRIPT.recap_intro(data.assistantName));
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
    const name = data.assistantName || "CoWork OS";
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
        error: error instanceof Error && error.message.trim() ? error.message : SCRIPT.save_error,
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
          setCurrentText(SCRIPT.ask_memory_trust);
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
    const fallbackText = getFallbackTextForState(state, data, greetingIndex);

    if (!currentText && fallbackText) {
      setCurrentText(fallbackText);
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
    ownAgent,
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
    confirmOwnAgent,
    returnToProvider,
    confirmChatGPT,
    confirmLocalModel,
    skipLLMSetup,
    acceptOllamaDetection,
    acceptLmStudioDetection,

    // Update functions
    setApiKey: (key: string) => setData((d) => ({ ...d, apiKey: key })),
    setOllamaUrl: (url: string) => setData((d) => ({ ...d, ollamaUrl: url })),
  };
}

export { SCRIPT };
export default useOnboardingFlow;
