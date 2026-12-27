import { getCatalog } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  jev: {
    heading: enCatalog["settings.ai.jev.heading"],
    description: enCatalog["settings.ai.jev.description"],
    decisionSupportHeading: enCatalog["settings.ai.jev.decisionSupportHeading"],
    decisionSupportDescription: enCatalog["settings.ai.jev.decisionSupportDescription"],
    useCasesLabel: enCatalog["settings.ai.jev.useCasesLabel"],
    availableToday: enCatalog["settings.ai.jev.availableToday"],
    teamComposition: {
      title: enCatalog["settings.ai.jev.teamComposition.title"],
      description: enCatalog["settings.ai.jev.teamComposition.description"],
    },
    typedChoices: {
      title: enCatalog["settings.ai.jev.typedChoices.title"],
      description: enCatalog["settings.ai.jev.typedChoices.description"],
    },
    separateFromChat: {
      title: enCatalog["settings.ai.jev.separateFromChat.title"],
      description: enCatalog["settings.ai.jev.separateFromChat.description"],
    },
    enableDecisionSupport: enCatalog["settings.ai.jev.enableDecisionSupport"],
    providerRoute: enCatalog["settings.ai.jev.providerRoute"],
    teamSelection: enCatalog["settings.ai.jev.teamSelection"],
    automaticTeamSelection: enCatalog["settings.ai.jev.automaticTeamSelection"],
    teamSelectionHintActive: enCatalog["settings.ai.jev.teamSelectionHintActive"],
    teamSelectionHintEnabled: enCatalog["settings.ai.jev.teamSelectionHintEnabled"],
    teamSelectionHintDisabled: enCatalog["settings.ai.jev.teamSelectionHintDisabled"],
    enableHarness: enCatalog["settings.ai.jev.enableHarness"],
    contextualToolReview: enCatalog["settings.ai.jev.contextualToolReview"],
    reviewModes: {
      off: enCatalog["settings.ai.jev.reviewModes.off"],
      observe: enCatalog["settings.ai.jev.reviewModes.observe"],
      active: enCatalog["settings.ai.jev.reviewModes.active"],
    },
    reviewHintActive: enCatalog["settings.ai.jev.reviewHintActive"],
    reviewHintObserve: enCatalog["settings.ai.jev.reviewHintObserve"],
    harnessDecisions: enCatalog["settings.ai.jev.harnessDecisions"],
    adaptiveModelRouting: enCatalog["settings.ai.jev.adaptiveModelRouting"],
    adaptiveTaskStrategy: enCatalog["settings.ai.jev.adaptiveTaskStrategy"],
    snapshotBrowserAction: enCatalog["settings.ai.jev.snapshotBrowserAction"],
    goalLoopChecks: enCatalog["settings.ai.jev.goalLoopChecks"],
    contextCompaction: enCatalog["settings.ai.jev.contextCompaction"],
    skillToolReranking: enCatalog["settings.ai.jev.skillToolReranking"],
    outputGuardrails: enCatalog["settings.ai.jev.outputGuardrails"],
    recommendationsHint: enCatalog["settings.ai.jev.recommendationsHint"],
    typesafeApiKey: enCatalog["settings.ai.jev.typesafeApiKey"],
    storedTypesafeKeyPlaceholder: enCatalog["settings.ai.jev.storedTypesafeKeyPlaceholder"],
    clearSavedTypesafeKey: enCatalog["settings.ai.jev.clearSavedTypesafeKey"],
    typesafeBaseUrl: enCatalog["settings.ai.jev.typesafeBaseUrl"],
    modelLabel: enCatalog["settings.ai.jev.modelLabel"],
    typesafeDocsLead: enCatalog["settings.ai.jev.typesafeDocsLead"],
    typesafeDocsLink: enCatalog["settings.ai.jev.typesafeDocsLink"],
    openRouterDescription: enCatalog["settings.ai.jev.openRouterDescription"],
    reuseOpenRouterKey: enCatalog["settings.ai.jev.reuseOpenRouterKey"],
    reuseOpenRouterKeyHint: enCatalog["settings.ai.jev.reuseOpenRouterKeyHint"],
    openRouterBaseUrl: enCatalog["settings.ai.jev.openRouterBaseUrl"],
    recommendedModel: enCatalog["settings.ai.jev.recommendedModel"],
    recommendedLead: enCatalog["settings.ai.jev.recommendedLead"],
    openRouterEndpointLead: enCatalog["settings.ai.jev.openRouterEndpointLead"],
    testing: enCatalog["settings.ai.jev.testing"],
    testConnection: enCatalog["settings.ai.jev.testConnection"],
    connectionSucceeded: enCatalog["settings.ai.jev.connectionSucceeded"],
  },
  aiModels: {
    heading: enCatalog["settings.ai.aiModels.heading"],
    description: enCatalog["settings.ai.aiModels.description"],
    subTabs: {
      llm: enCatalog["settings.ai.aiModels.subTabs.llm"],
      image: enCatalog["settings.ai.aiModels.subTabs.image"],
      video: enCatalog["settings.ai.aiModels.subTabs.video"],
      search: enCatalog["settings.ai.aiModels.subTabs.search"],
    },
    unavailableImage: enCatalog["settings.ai.aiModels.unavailableImage"],
    image: {
      heading: enCatalog["settings.ai.aiModels.image.heading"],
      description: enCatalog["settings.ai.aiModels.image.description"],
      providers: {
        automatic: enCatalog["settings.ai.aiModels.image.providers.automatic"],
        openai: enCatalog["settings.ai.aiModels.image.providers.openai"],
        azure: enCatalog["settings.ai.aiModels.image.providers.azure"],
        gemini: enCatalog["settings.ai.aiModels.image.providers.gemini"],
        openrouter: enCatalog["settings.ai.aiModels.image.providers.openrouter"],
        chatgptSubscription: enCatalog["settings.ai.aiModels.image.providers.chatgptSubscription"],
      },
      automaticRouting: {
        heading: enCatalog["settings.ai.aiModels.image.automaticRouting.heading"],
        descriptionWithChatgpt:
          enCatalog["settings.ai.aiModels.image.automaticRouting.descriptionWithChatgpt"],
        descriptionDefault:
          enCatalog["settings.ai.aiModels.image.automaticRouting.descriptionDefault"],
        currentRoute: enCatalog["settings.ai.aiModels.image.automaticRouting.currentRoute"],
        specificProviderHint:
          enCatalog["settings.ai.aiModels.image.automaticRouting.specificProviderHint"],
      },
      shared: {
        apiKeyOptionalLabel: enCatalog["settings.ai.aiModels.image.shared.apiKeyOptionalLabel"],
        timeoutLabel: enCatalog["settings.ai.aiModels.image.shared.timeoutLabel"],
        timeoutHint: enCatalog["settings.ai.aiModels.image.shared.timeoutHint"],
      },
      openai: {
        heading: enCatalog["settings.ai.aiModels.image.openai.heading"],
        hint: enCatalog["settings.ai.aiModels.image.openai.hint"],
        apiKeyPlaceholder: enCatalog["settings.ai.aiModels.image.openai.apiKeyPlaceholder"],
      },
      azure: {
        heading: enCatalog["settings.ai.aiModels.image.azure.heading"],
        hint: enCatalog["settings.ai.aiModels.image.azure.hint"],
        apiKeyPlaceholder: enCatalog["settings.ai.aiModels.image.azure.apiKeyPlaceholder"],
        endpointLabel: enCatalog["settings.ai.aiModels.image.azure.endpointLabel"],
        endpointPlaceholder: enCatalog["settings.ai.aiModels.image.azure.endpointPlaceholder"],
        deploymentLabel: enCatalog["settings.ai.aiModels.image.azure.deploymentLabel"],
        deploymentPlaceholder: enCatalog["settings.ai.aiModels.image.azure.deploymentPlaceholder"],
        apiVersionLabel: enCatalog["settings.ai.aiModels.image.azure.apiVersionLabel"],
      },
      gemini: {
        heading: enCatalog["settings.ai.aiModels.image.gemini.heading"],
        hint: enCatalog["settings.ai.aiModels.image.gemini.hint"],
        apiKeyPlaceholder: enCatalog["settings.ai.aiModels.image.gemini.apiKeyPlaceholder"],
      },
      openrouter: {
        heading: enCatalog["settings.ai.aiModels.image.openrouter.heading"],
        hint: enCatalog["settings.ai.aiModels.image.openrouter.hint"],
        apiKeyPlaceholder: enCatalog["settings.ai.aiModels.image.openrouter.apiKeyPlaceholder"],
        loading: enCatalog["settings.ai.aiModels.image.openrouter.loading"],
        refreshModels: enCatalog["settings.ai.aiModels.image.openrouter.refreshModels"],
        selectModelPlaceholder:
          enCatalog["settings.ai.aiModels.image.openrouter.selectModelPlaceholder"],
        refreshHint: enCatalog["settings.ai.aiModels.image.openrouter.refreshHint"],
      },
      chatgpt: {
        heading: enCatalog["settings.ai.aiModels.image.chatgpt.heading"],
        hint: enCatalog["settings.ai.aiModels.image.chatgpt.hint"],
      },
    },
  },
};

export const settingsAiCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    jev: {
      heading: esCatalog["settings.ai.jev.heading"],
      description: esCatalog["settings.ai.jev.description"],
      decisionSupportHeading: esCatalog["settings.ai.jev.decisionSupportHeading"],
      decisionSupportDescription: esCatalog["settings.ai.jev.decisionSupportDescription"],
      useCasesLabel: esCatalog["settings.ai.jev.useCasesLabel"],
      availableToday: esCatalog["settings.ai.jev.availableToday"],
      teamComposition: {
        title: esCatalog["settings.ai.jev.teamComposition.title"],
        description: esCatalog["settings.ai.jev.teamComposition.description"],
      },
      typedChoices: {
        title: esCatalog["settings.ai.jev.typedChoices.title"],
        description: esCatalog["settings.ai.jev.typedChoices.description"],
      },
      separateFromChat: {
        title: esCatalog["settings.ai.jev.separateFromChat.title"],
        description: esCatalog["settings.ai.jev.separateFromChat.description"],
      },
      enableDecisionSupport: esCatalog["settings.ai.jev.enableDecisionSupport"],
      providerRoute: esCatalog["settings.ai.jev.providerRoute"],
      teamSelection: esCatalog["settings.ai.jev.teamSelection"],
      automaticTeamSelection: esCatalog["settings.ai.jev.automaticTeamSelection"],
      teamSelectionHintActive: esCatalog["settings.ai.jev.teamSelectionHintActive"],
      teamSelectionHintEnabled: esCatalog["settings.ai.jev.teamSelectionHintEnabled"],
      teamSelectionHintDisabled: esCatalog["settings.ai.jev.teamSelectionHintDisabled"],
      enableHarness: esCatalog["settings.ai.jev.enableHarness"],
      contextualToolReview: esCatalog["settings.ai.jev.contextualToolReview"],
      reviewModes: {
        off: esCatalog["settings.ai.jev.reviewModes.off"],
        observe: esCatalog["settings.ai.jev.reviewModes.observe"],
        active: esCatalog["settings.ai.jev.reviewModes.active"],
      },
      reviewHintActive: esCatalog["settings.ai.jev.reviewHintActive"],
      reviewHintObserve: esCatalog["settings.ai.jev.reviewHintObserve"],
      harnessDecisions: esCatalog["settings.ai.jev.harnessDecisions"],
      adaptiveModelRouting: esCatalog["settings.ai.jev.adaptiveModelRouting"],
      adaptiveTaskStrategy: esCatalog["settings.ai.jev.adaptiveTaskStrategy"],
      snapshotBrowserAction: esCatalog["settings.ai.jev.snapshotBrowserAction"],
      goalLoopChecks: esCatalog["settings.ai.jev.goalLoopChecks"],
      contextCompaction: esCatalog["settings.ai.jev.contextCompaction"],
      skillToolReranking: esCatalog["settings.ai.jev.skillToolReranking"],
      outputGuardrails: esCatalog["settings.ai.jev.outputGuardrails"],
      recommendationsHint: esCatalog["settings.ai.jev.recommendationsHint"],
      typesafeApiKey: esCatalog["settings.ai.jev.typesafeApiKey"],
      storedTypesafeKeyPlaceholder: esCatalog["settings.ai.jev.storedTypesafeKeyPlaceholder"],
      clearSavedTypesafeKey: esCatalog["settings.ai.jev.clearSavedTypesafeKey"],
      typesafeBaseUrl: esCatalog["settings.ai.jev.typesafeBaseUrl"],
      modelLabel: esCatalog["settings.ai.jev.modelLabel"],
      typesafeDocsLead: esCatalog["settings.ai.jev.typesafeDocsLead"],
      typesafeDocsLink: esCatalog["settings.ai.jev.typesafeDocsLink"],
      openRouterDescription: esCatalog["settings.ai.jev.openRouterDescription"],
      reuseOpenRouterKey: esCatalog["settings.ai.jev.reuseOpenRouterKey"],
      reuseOpenRouterKeyHint: esCatalog["settings.ai.jev.reuseOpenRouterKeyHint"],
      openRouterBaseUrl: esCatalog["settings.ai.jev.openRouterBaseUrl"],
      recommendedModel: esCatalog["settings.ai.jev.recommendedModel"],
      recommendedLead: esCatalog["settings.ai.jev.recommendedLead"],
      openRouterEndpointLead: esCatalog["settings.ai.jev.openRouterEndpointLead"],
      testing: esCatalog["settings.ai.jev.testing"],
      testConnection: esCatalog["settings.ai.jev.testConnection"],
      connectionSucceeded: esCatalog["settings.ai.jev.connectionSucceeded"],
    },
    aiModels: {
      heading: esCatalog["settings.ai.aiModels.heading"],
      description: esCatalog["settings.ai.aiModels.description"],
      subTabs: {
        llm: esCatalog["settings.ai.aiModels.subTabs.llm"],
        image: esCatalog["settings.ai.aiModels.subTabs.image"],
        video: esCatalog["settings.ai.aiModels.subTabs.video"],
        search: esCatalog["settings.ai.aiModels.subTabs.search"],
      },
      unavailableImage: esCatalog["settings.ai.aiModels.unavailableImage"],
      image: {
        heading: esCatalog["settings.ai.aiModels.image.heading"],
        description: esCatalog["settings.ai.aiModels.image.description"],
        providers: {
          automatic: esCatalog["settings.ai.aiModels.image.providers.automatic"],
          openai: esCatalog["settings.ai.aiModels.image.providers.openai"],
          azure: esCatalog["settings.ai.aiModels.image.providers.azure"],
          gemini: esCatalog["settings.ai.aiModels.image.providers.gemini"],
          openrouter: esCatalog["settings.ai.aiModels.image.providers.openrouter"],
          chatgptSubscription:
            esCatalog["settings.ai.aiModels.image.providers.chatgptSubscription"],
        },
        automaticRouting: {
          heading: esCatalog["settings.ai.aiModels.image.automaticRouting.heading"],
          descriptionWithChatgpt:
            esCatalog["settings.ai.aiModels.image.automaticRouting.descriptionWithChatgpt"],
          descriptionDefault:
            esCatalog["settings.ai.aiModels.image.automaticRouting.descriptionDefault"],
          currentRoute: esCatalog["settings.ai.aiModels.image.automaticRouting.currentRoute"],
          specificProviderHint:
            esCatalog["settings.ai.aiModels.image.automaticRouting.specificProviderHint"],
        },
        shared: {
          apiKeyOptionalLabel: esCatalog["settings.ai.aiModels.image.shared.apiKeyOptionalLabel"],
          timeoutLabel: esCatalog["settings.ai.aiModels.image.shared.timeoutLabel"],
          timeoutHint: esCatalog["settings.ai.aiModels.image.shared.timeoutHint"],
        },
        openai: {
          heading: esCatalog["settings.ai.aiModels.image.openai.heading"],
          hint: esCatalog["settings.ai.aiModels.image.openai.hint"],
          apiKeyPlaceholder: esCatalog["settings.ai.aiModels.image.openai.apiKeyPlaceholder"],
        },
        azure: {
          heading: esCatalog["settings.ai.aiModels.image.azure.heading"],
          hint: esCatalog["settings.ai.aiModels.image.azure.hint"],
          apiKeyPlaceholder: esCatalog["settings.ai.aiModels.image.azure.apiKeyPlaceholder"],
          endpointLabel: esCatalog["settings.ai.aiModels.image.azure.endpointLabel"],
          endpointPlaceholder: esCatalog["settings.ai.aiModels.image.azure.endpointPlaceholder"],
          deploymentLabel: esCatalog["settings.ai.aiModels.image.azure.deploymentLabel"],
          deploymentPlaceholder:
            esCatalog["settings.ai.aiModels.image.azure.deploymentPlaceholder"],
          apiVersionLabel: esCatalog["settings.ai.aiModels.image.azure.apiVersionLabel"],
        },
        gemini: {
          heading: esCatalog["settings.ai.aiModels.image.gemini.heading"],
          hint: esCatalog["settings.ai.aiModels.image.gemini.hint"],
          apiKeyPlaceholder: esCatalog["settings.ai.aiModels.image.gemini.apiKeyPlaceholder"],
        },
        openrouter: {
          heading: esCatalog["settings.ai.aiModels.image.openrouter.heading"],
          hint: esCatalog["settings.ai.aiModels.image.openrouter.hint"],
          apiKeyPlaceholder: esCatalog["settings.ai.aiModels.image.openrouter.apiKeyPlaceholder"],
          loading: esCatalog["settings.ai.aiModels.image.openrouter.loading"],
          refreshModels: esCatalog["settings.ai.aiModels.image.openrouter.refreshModels"],
          selectModelPlaceholder:
            esCatalog["settings.ai.aiModels.image.openrouter.selectModelPlaceholder"],
          refreshHint: esCatalog["settings.ai.aiModels.image.openrouter.refreshHint"],
        },
        chatgpt: {
          heading: esCatalog["settings.ai.aiModels.image.chatgpt.heading"],
          hint: esCatalog["settings.ai.aiModels.image.chatgpt.hint"],
        },
      },
    },
  },
};
