/**
 * The realtime model and quick-check choices the settings screen offers, built from the
 * adapter and decider registries in the main process (the renderer never imports them).
 * Each choice says in one plain sentence what leaves this Mac with it.
 */
import type { LiveDeciderChoice, LiveRealtimeProvider } from "../../../shared/live-session";
import type {
  LiveDeciderOption,
  LiveRealtimeOption,
  LiveSessionOptions,
  LiveWindowSight,
} from "../../../shared/live-session-ipc";
import { LIVE_DECIDER_IDS, LIVE_REALTIME_PROVIDER_IDS } from "./live-session-settings-manager";

/** The parts of LIVE_PROVIDERS read here. */
export interface RealtimeProviderMeta {
  displayName: string;
  defaultModel: string | null;
  capabilities: { imageInput: "stream" | "items" | "none" };
  billing: "tokens" | "minutes" | "pipeline";
}

/** The parts of DECIDERS read here. */
export interface DeciderMeta {
  displayName: string;
  description: string;
  defaultModel: string | null;
  defaultModelByCredential?: Partial<Record<string, string>>;
  network: boolean;
}

const REALTIME_LABELS: Partial<Record<LiveRealtimeProvider, string>> = {
  "voice-pipeline": "Any CoWork OS model (voice pipeline)",
};

const REALTIME_SENDS: Partial<Record<LiveRealtimeProvider, string>> = {
  openai: "Your voice and pictures of the app's window go to OpenAI.",
  "azure-openai": "Your voice and pictures of the app's window go to your Azure OpenAI resource.",
  xai: "Your voice goes to xAI. It gets no pictures of the window; it asks for a description when it needs one.",
  gemini: "Your voice and a low-rate video of the app's window go to Google.",
  "voice-pipeline":
    "Your voice goes to the speech-to-text provider in Settings > Voice, pictures of the window go to the model you pick, and replies are spoken by your text-to-speech provider. With local models, nothing leaves this Mac.",
};

const DECIDER_LABELS: Record<LiveDeciderChoice, string> = {
  local: "Local rules (default)",
  "openai-decisions": "OpenAI Decisions",
  "typesafe-jev": "TypeSafe Jev",
  gemini: "Gemini",
  structured: "Any CoWork OS model",
};

const DECIDER_SENDS: Record<LiveDeciderChoice, string> = {
  local: "Nothing leaves this Mac.",
  "openai-decisions": "Each question, your recent words and a picture of the window go to OpenAI.",
  "typesafe-jev":
    "Each question, your recent words and a picture of the window go to TypeSafe, or to OpenRouter on that route.",
  gemini: "Each question, your recent words and a picture of the window go to Google.",
  structured:
    "Each question, your recent words and a picture of the window go to the model you pick. With a local model, nothing leaves this Mac.",
};

function sightOf(imageInput: RealtimeProviderMeta["capabilities"]["imageInput"]): LiveWindowSight {
  if (imageInput === "stream") return "video";
  if (imageInput === "items") return "pictures";
  return "on_request";
}

export function buildLiveSessionOptions(
  providers: Readonly<Partial<Record<LiveRealtimeProvider, RealtimeProviderMeta>>>,
  deciders: Readonly<Partial<Record<LiveDeciderChoice, DeciderMeta>>>,
  platform: NodeJS.Platform,
): LiveSessionOptions {
  const realtime: LiveRealtimeOption[] = [];
  for (const id of LIVE_REALTIME_PROVIDER_IDS) {
    const meta = providers[id];
    if (!meta) continue;
    const sight = sightOf(meta.capabilities.imageInput);
    realtime.push({
      id,
      label: REALTIME_LABELS[id] ?? meta.displayName,
      defaultModel: meta.defaultModel,
      sight,
      billing: meta.billing,
      sends:
        REALTIME_SENDS[id] ??
        `Your voice${sight === "on_request" ? "" : " and pictures of the app's window"} go to ${meta.displayName}.`,
    });
  }
  const deciderOptions: LiveDeciderOption[] = [];
  for (const id of LIVE_DECIDER_IDS) {
    const meta = deciders[id];
    if (!meta) continue;
    const byRoute = meta.defaultModelByCredential;
    deciderOptions.push({
      id,
      label: DECIDER_LABELS[id],
      description: meta.description,
      defaultModel: meta.defaultModel,
      ...(byRoute && (byRoute.typesafe || byRoute.openrouter)
        ? {
            defaultModelByRoute: {
              ...(byRoute.typesafe ? { typesafe: byRoute.typesafe } : {}),
              ...(byRoute.openrouter ? { openrouter: byRoute.openrouter } : {}),
            },
          }
        : {}),
      network: meta.network,
      sends: DECIDER_SENDS[id],
    });
  }
  return { platformSupported: platform === "darwin", realtime, deciders: deciderOptions };
}

/** The choices from the real registries, loaded on first use rather than at startup. */
export async function loadLiveSessionOptions(): Promise<LiveSessionOptions> {
  const [{ LIVE_PROVIDERS }, { DECIDERS }] = await Promise.all([
    import("../adapters"),
    import("../deciders"),
  ]);
  return buildLiveSessionOptions(LIVE_PROVIDERS, DECIDERS, process.platform);
}
