import type { CatalogStringKey, Translator } from "../../i18n/catalog";

/**
 * ID-based catalog lookups for the personality settings tabs.
 *
 * The identifiers in shared/types.ts stay the source of truth for stored values and for
 * matching; only the rendered text is localized. Each lookup checks own properties so an
 * unknown or legacy identifier falls back to its literal source text instead of throwing.
 */

type KeyMap = Record<string, CatalogStringKey>;

function labelFor(t: Translator, keys: KeyMap, id: string, fallback: string): string {
  return Object.hasOwn(keys, id) ? t(keys[id]) : fallback;
}

export const TRAIT_PRESET_NAME_KEYS: KeyMap = {
  professional: "settings.personality.traits.presets.professional.name",
  friendly: "settings.personality.traits.presets.friendly.name",
  concise: "settings.personality.traits.presets.concise.name",
  creative: "settings.personality.traits.presets.creative.name",
  technical: "settings.personality.traits.presets.technical.name",
  casual: "settings.personality.traits.presets.casual.name",
};

export const TRAIT_PRESET_DESCRIPTION_KEYS: KeyMap = {
  professional: "settings.personality.traits.presets.professional.description",
  friendly: "settings.personality.traits.presets.friendly.description",
  concise: "settings.personality.traits.presets.concise.description",
  creative: "settings.personality.traits.presets.creative.description",
  technical: "settings.personality.traits.presets.technical.description",
  casual: "settings.personality.traits.presets.casual.description",
};

export function traitPresetName(t: Translator, id: string, fallback: string): string {
  return labelFor(t, TRAIT_PRESET_NAME_KEYS, id, fallback);
}

export function traitPresetDescription(t: Translator, id: string, fallback: string): string {
  return labelFor(t, TRAIT_PRESET_DESCRIPTION_KEYS, id, fallback);
}

export const TRAIT_LABEL_KEYS: KeyMap = {
  warmth: "settings.personality.traits.items.warmth.label",
  directness: "settings.personality.traits.items.directness.label",
  formality: "settings.personality.traits.items.formality.label",
  humor: "settings.personality.traits.items.humor.label",
  curiosity: "settings.personality.traits.items.curiosity.label",
  verbosity: "settings.personality.traits.items.verbosity.label",
  empathy: "settings.personality.traits.items.empathy.label",
  confidence: "settings.personality.traits.items.confidence.label",
};

export const TRAIT_LOW_LABEL_KEYS: KeyMap = {
  warmth: "settings.personality.traits.items.warmth.low",
  directness: "settings.personality.traits.items.directness.low",
  formality: "settings.personality.traits.items.formality.low",
  humor: "settings.personality.traits.items.humor.low",
  curiosity: "settings.personality.traits.items.curiosity.low",
  verbosity: "settings.personality.traits.items.verbosity.low",
  empathy: "settings.personality.traits.items.empathy.low",
  confidence: "settings.personality.traits.items.confidence.low",
};

export const TRAIT_HIGH_LABEL_KEYS: KeyMap = {
  warmth: "settings.personality.traits.items.warmth.high",
  directness: "settings.personality.traits.items.directness.high",
  formality: "settings.personality.traits.items.formality.high",
  humor: "settings.personality.traits.items.humor.high",
  curiosity: "settings.personality.traits.items.curiosity.high",
  verbosity: "settings.personality.traits.items.verbosity.high",
  empathy: "settings.personality.traits.items.empathy.high",
  confidence: "settings.personality.traits.items.confidence.high",
};

export function traitLabel(t: Translator, id: string, fallback: string): string {
  return labelFor(t, TRAIT_LABEL_KEYS, id, fallback);
}

export function traitLowLabel(t: Translator, id: string, fallback: string): string {
  return labelFor(t, TRAIT_LOW_LABEL_KEYS, id, fallback);
}

export function traitHighLabel(t: Translator, id: string, fallback: string): string {
  return labelFor(t, TRAIT_HIGH_LABEL_KEYS, id, fallback);
}

export const PERSONA_NAME_KEYS: KeyMap = {
  none: "settings.personality.style.personas.none.name",
  companion: "settings.personality.style.personas.companion.name",
  jarvis: "settings.personality.style.personas.jarvis.name",
  friday: "settings.personality.style.personas.friday.name",
  hal: "settings.personality.style.personas.hal.name",
  computer: "settings.personality.style.personas.computer.name",
  alfred: "settings.personality.style.personas.alfred.name",
  intern: "settings.personality.style.personas.intern.name",
  sensei: "settings.personality.style.personas.sensei.name",
  pirate: "settings.personality.style.personas.pirate.name",
  noir: "settings.personality.style.personas.noir.name",
};

export const PERSONA_DESCRIPTION_KEYS: KeyMap = {
  none: "settings.personality.style.personas.none.description",
  companion: "settings.personality.style.personas.companion.description",
  jarvis: "settings.personality.style.personas.jarvis.description",
  friday: "settings.personality.style.personas.friday.description",
  hal: "settings.personality.style.personas.hal.description",
  computer: "settings.personality.style.personas.computer.description",
  alfred: "settings.personality.style.personas.alfred.description",
  intern: "settings.personality.style.personas.intern.description",
  sensei: "settings.personality.style.personas.sensei.description",
  pirate: "settings.personality.style.personas.pirate.description",
  noir: "settings.personality.style.personas.noir.description",
};

export function personaName(t: Translator, id: string, fallback: string): string {
  return labelFor(t, PERSONA_NAME_KEYS, id, fallback);
}

export function personaDescription(t: Translator, id: string, fallback: string): string {
  return labelFor(t, PERSONA_DESCRIPTION_KEYS, id, fallback);
}

export const ANALOGY_DOMAIN_NAME_KEYS: KeyMap = {
  none: "settings.personality.style.analogy.none",
  cooking: "settings.personality.style.analogy.cooking",
  sports: "settings.personality.style.analogy.sports",
  space: "settings.personality.style.analogy.space",
  music: "settings.personality.style.analogy.music",
  nature: "settings.personality.style.analogy.nature",
  gaming: "settings.personality.style.analogy.gaming",
  movies: "settings.personality.style.analogy.movies",
  construction: "settings.personality.style.analogy.construction",
};

export function analogyDomainName(t: Translator, id: string, fallback: string): string {
  return labelFor(t, ANALOGY_DOMAIN_NAME_KEYS, id, fallback);
}

export const RULE_TYPE_LABEL_KEYS: KeyMap = {
  always: "settings.personality.instructions.ruleType.always",
  never: "settings.personality.instructions.ruleType.never",
  prefer: "settings.personality.instructions.ruleType.prefer",
  avoid: "settings.personality.instructions.ruleType.avoid",
};

export function ruleTypeLabel(t: Translator, id: string, fallback: string): string {
  return labelFor(t, RULE_TYPE_LABEL_KEYS, id, fallback);
}

export const EXPERTISE_LEVEL_LABEL_KEYS: KeyMap = {
  familiar: "settings.personality.instructions.expertiseLevel.familiar",
  proficient: "settings.personality.instructions.expertiseLevel.proficient",
  expert: "settings.personality.instructions.expertiseLevel.expert",
};

export function expertiseLevelLabel(t: Translator, id: string, fallback: string): string {
  return labelFor(t, EXPERTISE_LEVEL_LABEL_KEYS, id, fallback);
}

export const CONTEXT_MODE_LABEL_KEYS: KeyMap = {
  all: "settings.personality.advanced.contextMode.all",
  coding: "settings.personality.advanced.contextMode.coding",
  chat: "settings.personality.advanced.contextMode.chat",
  planning: "settings.personality.advanced.contextMode.planning",
  writing: "settings.personality.advanced.contextMode.writing",
  research: "settings.personality.advanced.contextMode.research",
};

export function contextModeLabel(t: Translator, id: string, fallback: string): string {
  return labelFor(t, CONTEXT_MODE_LABEL_KEYS, id, fallback);
}

export const STYLE_OPTION_LABEL_KEYS: Record<string, KeyMap> = {
  emojiUsage: {
    none: "settings.personality.style.options.emojiUsage.none",
    minimal: "settings.personality.style.options.emojiUsage.minimal",
    moderate: "settings.personality.style.options.emojiUsage.moderate",
    expressive: "settings.personality.style.options.emojiUsage.expressive",
  },
  responseLength: {
    terse: "settings.personality.style.options.responseLength.terse",
    balanced: "settings.personality.style.options.responseLength.balanced",
    detailed: "settings.personality.style.options.responseLength.detailed",
  },
  codeComments: {
    minimal: "settings.personality.style.options.codeComments.minimal",
    moderate: "settings.personality.style.options.codeComments.moderate",
    verbose: "settings.personality.style.options.codeComments.verbose",
  },
  explanationDepth: {
    expert: "settings.personality.style.options.explanationDepth.expert",
    balanced: "settings.personality.style.options.explanationDepth.balanced",
    teaching: "settings.personality.style.options.explanationDepth.teaching",
  },
  formality: {
    casual: "settings.personality.style.options.formality.casual",
    balanced: "settings.personality.style.options.formality.balanced",
    formal: "settings.personality.style.options.formality.formal",
  },
  structure: {
    freeform: "settings.personality.style.options.structure.freeform",
    bullets: "settings.personality.style.options.structure.bullets",
    structured: "settings.personality.style.options.structure.structured",
    headers: "settings.personality.style.options.structure.headers",
  },
  proactivity: {
    reactive: "settings.personality.style.options.proactivity.reactive",
    balanced: "settings.personality.style.options.proactivity.balanced",
    proactive: "settings.personality.style.options.proactivity.proactive",
  },
  errorHandling: {
    gentle: "settings.personality.style.options.errorHandling.gentle",
    direct: "settings.personality.style.options.errorHandling.direct",
    detailed: "settings.personality.style.options.errorHandling.detailed",
  },
};

export function styleOptionLabel(
  t: Translator,
  group: string,
  id: string,
  fallback: string,
): string {
  if (!Object.hasOwn(STYLE_OPTION_LABEL_KEYS, group)) return fallback;
  return labelFor(t, STYLE_OPTION_LABEL_KEYS[group], id, fallback);
}
