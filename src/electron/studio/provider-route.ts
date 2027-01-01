/** The same check at admission and when a queued Studio message reaches its executor. */
import type { AgentConfig } from "../../shared/types";
import type { LLMProviderFactory } from "../agent/llm/provider-factory";
import type { LocalRuntime } from "./contracts";

type Providers = Pick<
  typeof LLMProviderFactory,
  "loadSettings" | "isSubscriptionBilledRoute" | "resolveTaskModelSelection"
>;

export interface StudioRoutes {
  onPlan(providerType: string): boolean;
  pinnedProvider(config: AgentConfig): string | undefined;
}

export function studioRoutes(providers: Providers): StudioRoutes {
  return {
    onPlan(providerType) {
      // Any slot or fallback of a Mixture of Agents preset can use a plan.
      if (providerType === "moa") return true;
      const settings = providers.loadSettings();
      return (
        providers.isSubscriptionBilledRoute(providerType, settings) ||
        (providerType === "xai" && settings.xai?.authMethod === "oauth")
      );
    },
    pinnedProvider(config) {
      const selection = providers.resolveTaskModelSelection(config);
      if (selection.modelSource !== "explicit_override") return undefined;
      // ChatGPT can silently substitute the plan default for an API-only OpenAI model.
      // Other providers legitimately translate menu keys into different deployment IDs.
      if (selection.providerType === "openai" && selection.modelId !== selection.modelKey) {
        return undefined;
      }
      return selection.providerType;
    },
  };
}

export const ONLY_THE_PERSON =
  "Only you can start this agent. Open its session and send the request again, or hand over waiting messages in Studio.";

/** An ordinary session can fall back to the global provider. Film messages stay with the
 * provider the person chose, even on a manual handover. */
export function studioModel(
  config: AgentConfig | undefined,
  routes: StudioRoutes,
): Extract<LocalRuntime, { kind: "provider" }> | null {
  if (!config?.modelPinned || !config.providerType || !config.modelKey || config.externalRuntime) {
    return null;
  }
  if (routes.pinnedProvider(config) !== config.providerType) return null;
  return { kind: "provider", providerType: config.providerType, modelKey: config.modelKey };
}

/** `automatic`: nobody's yes stands behind this turn, neither a click nor the project's switch. */
export function assertStudioDelivery(
  config: AgentConfig | undefined,
  routes: StudioRoutes,
  automatic: boolean,
): void {
  if (config?.externalRuntime) {
    if (automatic) throw new Error(ONLY_THE_PERSON);
    return;
  }
  const model = studioModel(config, routes);
  if (!model) {
    throw new Error(
      "This agent's model is unavailable. Reconnect its provider or choose a model in its session.",
    );
  }
  if (automatic && routes.onPlan(model.providerType)) throw new Error(ONLY_THE_PERSON);
}
