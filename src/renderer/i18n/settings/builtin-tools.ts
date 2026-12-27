import { getCatalog, translate } from "../catalog";
import type { SupportedLanguage } from "../index";

// Adapter: reads from the central flat catalog. Single source of truth per language.
// Preserves the original API for consumers not yet migrated (e.g. Settings.tsx, lote 15).

const enCatalog = getCatalog("en");
const esCatalog = getCatalog("es-ES");

const en = {
  loadFailed: enCatalog["settings.ai.builtinTools.loadFailed"],
  heading: enCatalog["settings.ai.builtinTools.heading"],
  intro: enCatalog["settings.ai.builtinTools.intro"],
  categories: {
    code: {
      name: enCatalog["settings.ai.builtinTools.categories.code.name"],
      description: enCatalog["settings.ai.builtinTools.categories.code.description"],
    },
    webfetch: {
      name: enCatalog["settings.ai.builtinTools.categories.webfetch.name"],
      description: enCatalog["settings.ai.builtinTools.categories.webfetch.description"],
    },
    file: {
      name: enCatalog["settings.ai.builtinTools.categories.file.name"],
      description: enCatalog["settings.ai.builtinTools.categories.file.description"],
    },
    browser: {
      name: enCatalog["settings.ai.builtinTools.categories.browser.name"],
      description: enCatalog["settings.ai.builtinTools.categories.browser.description"],
    },
    search: {
      name: enCatalog["settings.ai.builtinTools.categories.search.name"],
      description: enCatalog["settings.ai.builtinTools.categories.search.description"],
    },
    system: {
      name: enCatalog["settings.ai.builtinTools.categories.system.name"],
      description: enCatalog["settings.ai.builtinTools.categories.system.description"],
    },
    skill: {
      name: enCatalog["settings.ai.builtinTools.categories.skill.name"],
      description: enCatalog["settings.ai.builtinTools.categories.skill.description"],
    },
    shell: {
      name: enCatalog["settings.ai.builtinTools.categories.shell.name"],
      description: enCatalog["settings.ai.builtinTools.categories.shell.description"],
    },
    image: {
      name: enCatalog["settings.ai.builtinTools.categories.image.name"],
      description: enCatalog["settings.ai.builtinTools.categories.image.description"],
    },
    chronicle: {
      name: enCatalog["settings.ai.builtinTools.categories.chronicle.name"],
      description: enCatalog["settings.ai.builtinTools.categories.chronicle.description"],
    },
    computer_use: {
      name: enCatalog["settings.ai.builtinTools.categories.computer_use.name"],
      description: enCatalog["settings.ai.builtinTools.categories.computer_use.description"],
    },
  },
  priority: {
    high: enCatalog["settings.ai.builtinTools.priority.high"],
    normal: enCatalog["settings.ai.builtinTools.priority.normal"],
    low: enCatalog["settings.ai.builtinTools.priority.low"],
  },
  toolPriority: enCatalog["settings.ai.builtinTools.toolPriority"],
  toolPriorityLabel: (name: string) =>
    translate("en", "settings.ai.builtinTools.toolPriorityLabel", { name }),
  enableTool: (name: string) => translate("en", "settings.ai.builtinTools.enableTool", { name }),
  showTools: (name: string) => translate("en", "settings.ai.builtinTools.showTools", { name }),
  hideTools: (name: string) => translate("en", "settings.ai.builtinTools.hideTools", { name }),
  showToolsTitle: enCatalog["settings.ai.builtinTools.showToolsTitle"],
  hideToolsTitle: enCatalog["settings.ai.builtinTools.hideToolsTitle"],
  approvalMode: enCatalog["settings.ai.builtinTools.approvalMode"],
  approvalModeHint: enCatalog["settings.ai.builtinTools.approvalModeHint"],
  shellApprovalModeLabel: enCatalog["settings.ai.builtinTools.shellApprovalModeLabel"],
  perCommand: enCatalog["settings.ai.builtinTools.perCommand"],
  singleBundle: enCatalog["settings.ai.builtinTools.singleBundle"],
  codexRuntime: enCatalog["settings.ai.builtinTools.codexRuntime"],
  codexRuntimeHint: enCatalog["settings.ai.builtinTools.codexRuntimeHint"],
  native: enCatalog["settings.ai.builtinTools.native"],
  acpViaAcpx: enCatalog["settings.ai.builtinTools.acpViaAcpx"],
  autoApproveSafeCommands: enCatalog["settings.ai.builtinTools.autoApproveSafeCommands"],
  autoApproveSafeCommandsHint: enCatalog["settings.ai.builtinTools.autoApproveSafeCommandsHint"],
  runCommandTimeout: enCatalog["settings.ai.builtinTools.runCommandTimeout"],
  runCommandTimeoutHint: enCatalog["settings.ai.builtinTools.runCommandTimeoutHint"],
  browserAutomation: enCatalog["settings.ai.builtinTools.browserAutomation"],
  browserAutomationHint: enCatalog["settings.ai.builtinTools.browserAutomationHint"],
  backgroundRecommended: enCatalog["settings.ai.builtinTools.backgroundRecommended"],
  visibleWorkbench: enCatalog["settings.ai.builtinTools.visibleWorkbench"],
  ask: enCatalog["settings.ai.builtinTools.ask"],
  nativeDesktopControl: enCatalog["settings.ai.builtinTools.nativeDesktopControl"],
  nativeDesktopControlHint: enCatalog["settings.ai.builtinTools.nativeDesktopControlHint"],
  backgroundOnlyRecommended: enCatalog["settings.ai.builtinTools.backgroundOnlyRecommended"],
  askBeforeVisible: enCatalog["settings.ai.builtinTools.askBeforeVisible"],
  visibleControl: enCatalog["settings.ai.builtinTools.visibleControl"],
  aboutToolPriority: enCatalog["settings.ai.builtinTools.aboutToolPriority"],
  aboutToolPriorityIntro: enCatalog["settings.ai.builtinTools.aboutToolPriorityIntro"],
  priorityHighDetail: enCatalog["settings.ai.builtinTools.priorityHighDetail"],
  priorityNormalDetail: enCatalog["settings.ai.builtinTools.priorityNormalDetail"],
  priorityLowDetail: enCatalog["settings.ai.builtinTools.priorityLowDetail"],
  aboutToolPriorityExample: enCatalog["settings.ai.builtinTools.aboutToolPriorityExample"],
};

export const settingsBuiltinToolsCopy: Record<SupportedLanguage, typeof en> = {
  en,
  "es-ES": {
    loadFailed: esCatalog["settings.ai.builtinTools.loadFailed"],
    heading: esCatalog["settings.ai.builtinTools.heading"],
    intro: esCatalog["settings.ai.builtinTools.intro"],
    categories: {
      code: {
        name: esCatalog["settings.ai.builtinTools.categories.code.name"],
        description: esCatalog["settings.ai.builtinTools.categories.code.description"],
      },
      webfetch: {
        name: esCatalog["settings.ai.builtinTools.categories.webfetch.name"],
        description: esCatalog["settings.ai.builtinTools.categories.webfetch.description"],
      },
      file: {
        name: esCatalog["settings.ai.builtinTools.categories.file.name"],
        description: esCatalog["settings.ai.builtinTools.categories.file.description"],
      },
      browser: {
        name: esCatalog["settings.ai.builtinTools.categories.browser.name"],
        description: esCatalog["settings.ai.builtinTools.categories.browser.description"],
      },
      search: {
        name: esCatalog["settings.ai.builtinTools.categories.search.name"],
        description: esCatalog["settings.ai.builtinTools.categories.search.description"],
      },
      system: {
        name: esCatalog["settings.ai.builtinTools.categories.system.name"],
        description: esCatalog["settings.ai.builtinTools.categories.system.description"],
      },
      skill: {
        name: esCatalog["settings.ai.builtinTools.categories.skill.name"],
        description: esCatalog["settings.ai.builtinTools.categories.skill.description"],
      },
      shell: {
        name: esCatalog["settings.ai.builtinTools.categories.shell.name"],
        description: esCatalog["settings.ai.builtinTools.categories.shell.description"],
      },
      image: {
        name: esCatalog["settings.ai.builtinTools.categories.image.name"],
        description: esCatalog["settings.ai.builtinTools.categories.image.description"],
      },
      chronicle: {
        name: esCatalog["settings.ai.builtinTools.categories.chronicle.name"],
        description: esCatalog["settings.ai.builtinTools.categories.chronicle.description"],
      },
      computer_use: {
        name: esCatalog["settings.ai.builtinTools.categories.computer_use.name"],
        description: esCatalog["settings.ai.builtinTools.categories.computer_use.description"],
      },
    },
    priority: {
      high: esCatalog["settings.ai.builtinTools.priority.high"],
      normal: esCatalog["settings.ai.builtinTools.priority.normal"],
      low: esCatalog["settings.ai.builtinTools.priority.low"],
    },
    toolPriority: esCatalog["settings.ai.builtinTools.toolPriority"],
    toolPriorityLabel: (name: string) =>
      translate("es-ES", "settings.ai.builtinTools.toolPriorityLabel", { name }),
    enableTool: (name: string) =>
      translate("es-ES", "settings.ai.builtinTools.enableTool", { name }),
    showTools: (name: string) => translate("es-ES", "settings.ai.builtinTools.showTools", { name }),
    hideTools: (name: string) => translate("es-ES", "settings.ai.builtinTools.hideTools", { name }),
    showToolsTitle: esCatalog["settings.ai.builtinTools.showToolsTitle"],
    hideToolsTitle: esCatalog["settings.ai.builtinTools.hideToolsTitle"],
    approvalMode: esCatalog["settings.ai.builtinTools.approvalMode"],
    approvalModeHint: esCatalog["settings.ai.builtinTools.approvalModeHint"],
    shellApprovalModeLabel: esCatalog["settings.ai.builtinTools.shellApprovalModeLabel"],
    perCommand: esCatalog["settings.ai.builtinTools.perCommand"],
    singleBundle: esCatalog["settings.ai.builtinTools.singleBundle"],
    codexRuntime: esCatalog["settings.ai.builtinTools.codexRuntime"],
    codexRuntimeHint: esCatalog["settings.ai.builtinTools.codexRuntimeHint"],
    native: esCatalog["settings.ai.builtinTools.native"],
    acpViaAcpx: esCatalog["settings.ai.builtinTools.acpViaAcpx"],
    autoApproveSafeCommands: esCatalog["settings.ai.builtinTools.autoApproveSafeCommands"],
    autoApproveSafeCommandsHint: esCatalog["settings.ai.builtinTools.autoApproveSafeCommandsHint"],
    runCommandTimeout: esCatalog["settings.ai.builtinTools.runCommandTimeout"],
    runCommandTimeoutHint: esCatalog["settings.ai.builtinTools.runCommandTimeoutHint"],
    browserAutomation: esCatalog["settings.ai.builtinTools.browserAutomation"],
    browserAutomationHint: esCatalog["settings.ai.builtinTools.browserAutomationHint"],
    backgroundRecommended: esCatalog["settings.ai.builtinTools.backgroundRecommended"],
    visibleWorkbench: esCatalog["settings.ai.builtinTools.visibleWorkbench"],
    ask: esCatalog["settings.ai.builtinTools.ask"],
    nativeDesktopControl: esCatalog["settings.ai.builtinTools.nativeDesktopControl"],
    nativeDesktopControlHint: esCatalog["settings.ai.builtinTools.nativeDesktopControlHint"],
    backgroundOnlyRecommended: esCatalog["settings.ai.builtinTools.backgroundOnlyRecommended"],
    askBeforeVisible: esCatalog["settings.ai.builtinTools.askBeforeVisible"],
    visibleControl: esCatalog["settings.ai.builtinTools.visibleControl"],
    aboutToolPriority: esCatalog["settings.ai.builtinTools.aboutToolPriority"],
    aboutToolPriorityIntro: esCatalog["settings.ai.builtinTools.aboutToolPriorityIntro"],
    priorityHighDetail: esCatalog["settings.ai.builtinTools.priorityHighDetail"],
    priorityNormalDetail: esCatalog["settings.ai.builtinTools.priorityNormalDetail"],
    priorityLowDetail: esCatalog["settings.ai.builtinTools.priorityLowDetail"],
    aboutToolPriorityExample: esCatalog["settings.ai.builtinTools.aboutToolPriorityExample"],
  },
};
