import {
  GeminiLiveAdapter,
  GEMINI_INPUT_SAMPLE_RATE,
  GEMINI_OUTPUT_SAMPLE_RATE,
} from "./gemini-live";
import { OpenAIRealtimeAdapter, REALTIME_SAMPLE_RATE } from "./openai-realtime";
import { LiveAdapterError } from "./shared";
import {
  PIPELINE_INPUT_SAMPLE_RATE,
  PIPELINE_OUTPUT_SAMPLE_RATE,
  VoicePipelineAdapter,
} from "./voice-pipeline";
import type {
  LiveAdapterCapabilities,
  LiveModelAdapter,
  LiveProviderId,
  LiveRealtimeAdapterDeps,
  LiveVoicePipelineDeps,
} from "./types";

export type * from "./types";
export { LiveAdapterError } from "./shared";
export { OpenAIRealtimeAdapter, REALTIME_IMAGE_MODELS, mapRealtimeUsage } from "./openai-realtime";
export { GeminiLiveAdapter, mapGeminiUsage } from "./gemini-live";
export { VoicePipelineAdapter, MAX_TOOL_ROUNDS } from "./voice-pipeline";
export { EnergyVad } from "./energy-vad";

export interface LiveProviderInfo {
  id: LiveProviderId;
  displayName: string;
  /** Model used when the user picked none; null = the app's configured LLM. */
  defaultModel: string | null;
  /** Capabilities of the default model with holdResponses off. */
  capabilities: LiveAdapterCapabilities;
  /** LLM settings field holding the API key (stored with safeStorage); null = none needed. */
  apiKeySetting: "openai.apiKey" | "azure.apiKey" | "xai.apiKey" | "gemini.apiKey" | null;
  /** LLM settings field holding the endpoint, when the provider needs one. */
  endpointSetting?: "azure.endpoint";
  /** How the Live budget charges this provider (see live-budget.ts). */
  billing: "tokens" | "minutes" | "pipeline";
}

const realtimeCaps = (
  imageInput: LiveAdapterCapabilities["imageInput"],
  userTranscriptBeforeRelease: boolean,
  preloadContext: boolean,
): LiveAdapterCapabilities => ({
  imageInput,
  inputSampleRate: REALTIME_SAMPLE_RATE,
  outputSampleRate: REALTIME_SAMPLE_RATE,
  asyncTools: false,
  serverVad: true,
  canHoldResponses: true,
  userTranscriptBeforeRelease,
  preloadContext,
});

export const LIVE_PROVIDERS: Readonly<Record<LiveProviderId, LiveProviderInfo>> = Object.freeze({
  openai: {
    id: "openai",
    displayName: "OpenAI Realtime",
    defaultModel: "gpt-realtime-2.1",
    capabilities: realtimeCaps("items", true, true),
    apiKeySetting: "openai.apiKey",
    billing: "tokens",
  },
  "azure-openai": {
    id: "azure-openai",
    displayName: "Azure OpenAI Realtime",
    // A deployment name; the default assumes the deployment is named after the model.
    defaultModel: "gpt-realtime-2.1",
    // Input transcription needs a transcription deployment, so it is off by default.
    capabilities: realtimeCaps("items", false, true),
    apiKeySetting: "azure.apiKey",
    endpointSetting: "azure.endpoint",
    billing: "tokens",
  },
  xai: {
    id: "xai",
    displayName: "xAI Grok Voice",
    defaultModel: "grok-voice-3.0",
    capabilities: realtimeCaps("none", false, false),
    apiKeySetting: "xai.apiKey",
    billing: "minutes",
  },
  gemini: {
    id: "gemini",
    displayName: "Gemini Live",
    defaultModel: "gemini-4-live",
    capabilities: {
      imageInput: "stream",
      inputSampleRate: GEMINI_INPUT_SAMPLE_RATE,
      outputSampleRate: GEMINI_OUTPUT_SAMPLE_RATE,
      asyncTools: false,
      serverVad: true,
      canHoldResponses: true,
      userTranscriptBeforeRelease: false,
      preloadContext: false,
    },
    apiKeySetting: "gemini.apiKey",
    billing: "tokens",
  },
  "voice-pipeline": {
    id: "voice-pipeline",
    displayName: "Voice pipeline (any model)",
    defaultModel: null,
    capabilities: {
      imageInput: "items",
      inputSampleRate: PIPELINE_INPUT_SAMPLE_RATE,
      outputSampleRate: PIPELINE_OUTPUT_SAMPLE_RATE,
      asyncTools: false,
      serverVad: false,
      canHoldResponses: true,
      userTranscriptBeforeRelease: true,
      preloadContext: true,
    },
    apiKeySetting: null,
    billing: "pipeline",
  },
});

export function createLiveModelAdapter(
  provider: "voice-pipeline",
  deps: LiveVoicePipelineDeps,
): LiveModelAdapter;
export function createLiveModelAdapter(
  provider: Exclude<LiveProviderId, "voice-pipeline">,
  deps: LiveRealtimeAdapterDeps,
): LiveModelAdapter;
export function createLiveModelAdapter(
  provider: LiveProviderId,
  deps: LiveRealtimeAdapterDeps | LiveVoicePipelineDeps,
): LiveModelAdapter;
export function createLiveModelAdapter(
  provider: LiveProviderId,
  deps: LiveRealtimeAdapterDeps | LiveVoicePipelineDeps,
): LiveModelAdapter {
  switch (provider) {
    case "openai":
    case "azure-openai":
    case "xai":
      return new OpenAIRealtimeAdapter(provider, deps as LiveRealtimeAdapterDeps);
    case "gemini":
      return new GeminiLiveAdapter(deps as LiveRealtimeAdapterDeps);
    case "voice-pipeline":
      return new VoicePipelineAdapter(deps as LiveVoicePipelineDeps);
    default:
      throw new LiveAdapterError("unknown_provider", "Unknown Live provider");
  }
}
