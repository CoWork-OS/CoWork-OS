import { getCatalog } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  presetsHeading: enCatalog["settings.models.moa.presetsHeading"],
  presetsDescription: enCatalog["settings.models.moa.presetsDescription"],
  addPreset: enCatalog["settings.models.moa.addPreset"],
  selectedPreset: enCatalog["settings.models.moa.selectedPreset"],
  presetDetails: enCatalog["settings.models.moa.presetDetails"],
  name: enCatalog["settings.models.moa.name"],
  description: enCatalog["settings.models.moa.description"],
  optional: enCatalog["settings.models.moa.optional"],
  aggregator: enCatalog["settings.models.moa.aggregator"],
  advisors: enCatalog["settings.models.moa.advisors"],
  advisor: enCatalog["settings.models.moa.advisor"],
  advisorTokens: enCatalog["settings.models.moa.advisorTokens"],
  advisorChars: enCatalog["settings.models.moa.advisorChars"],
  concurrency: enCatalog["settings.models.moa.concurrency"],
  roleInstruction: enCatalog["settings.models.moa.roleInstruction"],
  maxAdvisorTokens: enCatalog["settings.models.moa.maxAdvisorTokens"],
  roleInstructionPlaceholderAggregator:
    enCatalog["settings.models.moa.roleInstructionPlaceholderAggregator"],
  roleInstructionPlaceholderAdvisor:
    enCatalog["settings.models.moa.roleInstructionPlaceholderAdvisor"],
  presetDefault: enCatalog["settings.models.moa.presetDefault"],
  modelIdPlaceholder: enCatalog["settings.models.moa.modelIdPlaceholder"],
  selectModelPlaceholder: enCatalog["settings.models.moa.selectModelPlaceholder"],
  provider: enCatalog["settings.models.moa.provider"],
  model: enCatalog["settings.models.moa.model"],
  deletePreset: enCatalog["settings.models.moa.deletePreset"],
};

export const settingsMoaCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    presetsHeading: esCatalog["settings.models.moa.presetsHeading"],
    presetsDescription: esCatalog["settings.models.moa.presetsDescription"],
    addPreset: esCatalog["settings.models.moa.addPreset"],
    selectedPreset: esCatalog["settings.models.moa.selectedPreset"],
    presetDetails: esCatalog["settings.models.moa.presetDetails"],
    name: esCatalog["settings.models.moa.name"],
    description: esCatalog["settings.models.moa.description"],
    optional: esCatalog["settings.models.moa.optional"],
    aggregator: esCatalog["settings.models.moa.aggregator"],
    advisors: esCatalog["settings.models.moa.advisors"],
    advisor: esCatalog["settings.models.moa.advisor"],
    advisorTokens: esCatalog["settings.models.moa.advisorTokens"],
    advisorChars: esCatalog["settings.models.moa.advisorChars"],
    concurrency: esCatalog["settings.models.moa.concurrency"],
    roleInstruction: esCatalog["settings.models.moa.roleInstruction"],
    maxAdvisorTokens: esCatalog["settings.models.moa.maxAdvisorTokens"],
    roleInstructionPlaceholderAggregator:
      esCatalog["settings.models.moa.roleInstructionPlaceholderAggregator"],
    roleInstructionPlaceholderAdvisor:
      esCatalog["settings.models.moa.roleInstructionPlaceholderAdvisor"],
    presetDefault: esCatalog["settings.models.moa.presetDefault"],
    modelIdPlaceholder: esCatalog["settings.models.moa.modelIdPlaceholder"],
    selectModelPlaceholder: esCatalog["settings.models.moa.selectModelPlaceholder"],
    provider: esCatalog["settings.models.moa.provider"],
    model: esCatalog["settings.models.moa.model"],
    deletePreset: esCatalog["settings.models.moa.deletePreset"],
  },
};
