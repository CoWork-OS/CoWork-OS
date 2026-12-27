import { DEFAULT_LANGUAGE, type SupportedLanguage } from "./index";
import enAutomation from "./locales/en/automation";
import enConversation from "./locales/en/conversation";
import enCore from "./locales/en/core";
import enSettingsCore from "./locales/en/settings-core";
import enSettingsIntegrations from "./locales/en/settings-integrations";
import esESAutomation from "./locales/es-ES/automation";
import esESConversation from "./locales/es-ES/conversation";
import esESCore from "./locales/es-ES/core";
import esESSettingsCore from "./locales/es-ES/settings-core";
import esESSettingsIntegrations from "./locales/es-ES/settings-integrations";

/**
 * Typed catalog API for renderer localization.
 *
 * - Each language is split into flat domain shards under `./locales/<lang>/<shard>.ts`
 *   (see `CATALOG_SHARDS` and `catalogShardForKey`). Every shard's default export is one
 *   object literal of string values with `as const`, mapping a dot-notation key to a
 *   string. Dots are part of the literal key; there are no nested objects, arrays,
 *   functions or non-string values, and no imports or logic in any shard.
 * - `en` shards are the source of truth: `CatalogKey` is the union of every English shard's
 *   keys, so the closed key union and the per-key parameter contract come from English.
 * - Every shard is emitted as its own ESM chunk (`i18n-<lang>-<shard>`) by Vite/Rolldown
 *   so the full 1-17 catalog stays well below the 500 kB per-chunk budget while keeping
 *   the synchronous runtime API intact.
 * - Dynamic text is stored as a template with named parameters (`"Hello, {name}"`). Both
 *   languages use the same parameter names and may place them in any order. The API
 *   inserts values literally (braces, `$` and other special characters are preserved).
 * - Conditional copy (singular/plural/empty variants) lives under separate flat keys; the
 *   API or the consumer picks the key. Ordered lists store one key per line under a
 *   numeric suffix (`"…greeting.0"`, `"…greeting.1"`, …) and are read back in order
 *   through the list overload / `translateList`.
 * - React components read strings through `useTranslation()` (./useTranslation), which
 *   rebuilds `t` whenever the language changes. Code outside React passes the language
 *   explicitly: `translate(language, key, params?)`. Resolve the language when emitting an
 *   async notice, not at module load.
 * - Rich-text templates retain their markers for React consumers to render as elements
 *   (see RICH_TEXT_KEYS). The catalog never interprets HTML.
 */

/**
 * Deterministic flat-catalog shards in merge order.
 * Keep in sync with `I18N_CATALOG_SHARDS` in `scripts/build/renderer-bundle-config.mjs`.
 */
export const CATALOG_SHARDS = [
  "core",
  "conversation",
  "automation",
  "settings-core",
  "settings-integrations",
] as const;

export type CatalogShard = (typeof CATALOG_SHARDS)[number];

/**
 * Assigns a flat catalog key to its owning shard (first matching rule wins):
 * 1. `conversation`: `conversation.*`, `conversationCard.*`, `conversationFlow.*`,
 *    `conversationPanel.*`, `conversationPicker.*`, `composer.*`, `taskStart.*`,
 *    `sessionEntry.*`.
 * 2. `automation`: `bots.*`, `team.*`, `devices.*`, `missionControl.*`, `automation.*`,
 *    `scheduling.*`, `routines.*`, `settings.automationStudio.*`,
 *    `settings.scheduledTasks.*`, `settings.routines.*`, `settings.eventTriggers.*`,
 *    `settings.lifecycleHooks.*`.
 * 3. `settings-integrations`: `settings.channels.*`, `settings.connectors.*`,
 *    `settings.mcp.*`, `settings.storage.*`, `settings.pulse.*`, `settings.extensions.*`.
 * 4. `settings-core`: all remaining `settings.*` keys.
 * 5. `core`: all other keys (shell, onboarding, sidebar, search/command menu, shortcuts,
 *    today/home, work/library, inbox, browser, personal apps, right panel, notifications,
 *    git, file hub, editors and previews).
 */
export function catalogShardForKey(key: string): CatalogShard {
  if (
    key.startsWith("conversation.") ||
    key.startsWith("conversationCard.") ||
    key.startsWith("conversationFlow.") ||
    key.startsWith("conversationPanel.") ||
    key.startsWith("conversationPicker.") ||
    key.startsWith("composer.") ||
    key.startsWith("taskStart.") ||
    key.startsWith("sessionEntry.")
  ) {
    return "conversation";
  }
  if (
    key.startsWith("bots.") ||
    key.startsWith("team.") ||
    key.startsWith("devices.") ||
    key.startsWith("missionControl.") ||
    key.startsWith("automation.") ||
    key.startsWith("scheduling.") ||
    key.startsWith("routines.") ||
    key.startsWith("settings.automationStudio.") ||
    key.startsWith("settings.scheduledTasks.") ||
    key.startsWith("settings.routines.") ||
    key.startsWith("settings.eventTriggers.") ||
    key.startsWith("settings.lifecycleHooks.")
  ) {
    return "automation";
  }
  if (
    key.startsWith("settings.channels.") ||
    key.startsWith("settings.connectors.") ||
    key.startsWith("settings.mcp.") ||
    key.startsWith("settings.storage.") ||
    key.startsWith("settings.pulse.") ||
    key.startsWith("settings.extensions.")
  ) {
    return "settings-integrations";
  }
  if (key.startsWith("settings.")) {
    return "settings-core";
  }
  return "core";
}

/** Flat catalog: a dot-notation key maps directly to a string value. */
export type FlatCatalog = Record<string, string>;

const en: FlatCatalog = Object.assign(
  {},
  enCore,
  enConversation,
  enAutomation,
  enSettingsCore,
  enSettingsIntegrations,
);

const esES: FlatCatalog = Object.assign(
  {},
  esESCore,
  esESConversation,
  esESAutomation,
  esESSettingsCore,
  esESSettingsIntegrations,
);

export const catalogs: Record<SupportedLanguage, FlatCatalog> = {
  en,
  "es-ES": esES,
};

export function getCatalog(language: SupportedLanguage): FlatCatalog {
  return catalogs[language] ?? catalogs[DEFAULT_LANGUAGE];
}

/** Union of every flat key across the English (source) catalog shards. */
export type CatalogKey =
  | (keyof typeof enCore & string)
  | (keyof typeof enConversation & string)
  | (keyof typeof enAutomation & string)
  | (keyof typeof enSettingsCore & string)
  | (keyof typeof enSettingsIntegrations & string);

/** Ordered-list prefixes. Each reads back the `"<prefix>.<n>"` keys in numeric order. */
export const CATALOG_LIST_PREFIXES = [
  "onboarding.script.greeting",
  "onboarding.script.styleImplicationsPlanner",
  "onboarding.script.styleImplicationsFlexible",
  "onboarding.steps.capabilities.pillars",
  "onboarding.voice.microphonePermissionHelp",
  "onboarding.voice.speechServiceHelp",
  "settings.navigation.searchTerms.appearance",
  "commandMenu.actions.openSettingsKeywords",
  "commandMenu.actions.openAppKeywords",
  "commandMenu.actions.goToKeywords",
  "commandMenu.actions.nextAttentionKeywords",
  "commandMenu.actions.markAllReadKeywords",
  "commandMenu.actions.recordMeetingKeywords",
  "commandMenu.actions.stopRecordingKeywords",
  "commandMenu.actions.keyboardShortcutsKeywords",
  "disclaimer.safetyItems",
  "disclaimer.capabilitiesItems",
  "disclaimer.recommendedItems",
  "keyboardShortcut.command-menu.keywords",
  "keyboardShortcut.shortcut-list.keywords",
  "keyboardShortcut.next-attention.keywords",
  "keyboardShortcut.session-position.keywords",
  "keyboardShortcut.rail-position.keywords",
  "keyboardShortcut.session-tab-next.keywords",
  "keyboardShortcut.session-tab-number.keywords",
  "keyboardShortcut.session-tab-close.keywords",
  "keyboardShortcut.new-session.keywords",
  "keyboardShortcut.settings.keywords",
  "keyboardShortcut.quick-task.keywords",
  "keyboardShortcut.window-capture.keywords",
  "keyboardShortcut.dictation.keywords",
  "keyboardShortcut.voice-task.keywords",
  "keyboardShortcut.rail-reorder.keywords",
  "keyboardShortcut.toggle-browser.keywords",
  "keyboardShortcut.find-in-session.keywords",
  "keyboardShortcut.newline.keywords",
  "keyboardShortcut.send-other-way.keywords",
  "keyboardShortcut.send-in-background.keywords",
  "keyboardShortcut.accept-suggestion.keywords",
  "keyboardShortcut.dismiss-suggestion.keywords",
  "keyboardShortcut.question-option.keywords",
  "keyboardShortcut.browser-address.keywords",
  "keyboardShortcut.browser-reload.keywords",
  "keyboardShortcut.browser-history.keywords",
  "keyboardShortcut.browser-find.keywords",
  "keyboardShortcut.inbox-move.keywords",
  "sessionEntry.searchKeywords",
] as const;

export type CatalogListPrefix = (typeof CATALOG_LIST_PREFIXES)[number];

const LIST_PREFIX_SET: ReadonlySet<string> = new Set(CATALOG_LIST_PREFIXES);

function isListPrefix(key: string): key is CatalogListPrefix {
  return LIST_PREFIX_SET.has(key);
}

/**
 * Named-parameter contract for template keys. The declaration describes the call contract
 * and its types; the text and the parameter order in the sentence live in the catalog.
 * Keys listed here require the `params` argument; every other string key takes none.
 */
export interface CatalogParams {
  "onboarding.controls.saveMoreReferences": { count: number };
  "onboarding.script.confirmName": { name: string };
  "onboarding.script.importOfferOne": { name: string };
  "onboarding.script.importOfferMany": { allButLast: string; last: string };
  "onboarding.script.accountSignin": { label: string };
  "onboarding.script.recapIntro": { name: string };
  "onboarding.script.finalTryPrompt": { name: string };
  "onboarding.script.completion": { name: string };
  "onboarding.script.signInFailed": { label: string };
  "onboarding.steps.styleImplications.continuingIn": { seconds: number };
  "onboarding.providers.useModelOnThisComputer": { model: string };
  "onboarding.recap.providerBadgeAriaLabel": { name: string; access: string };
  "onboarding.recap.modelAccessDescription": { access: string };
  "onboarding.recap.timeDrainsSummary": { drains: string };
  "onboarding.recap.workStyleSummary": { label: string };
  "onboarding.recap.voiceSummary": { label: string };
  "onboarding.recap.assistantTraitsSummaryOne": { label: string };
  "onboarding.recap.assistantTraitsSummaryTwo": { first: string; second: string };
  "onboarding.recap.assistantTraitsSummaryMany": { allButLast: string; last: string };
  "settings.appearance.setupWizardCompletedOn": { date: string };
  "settings.appearance.composerOtherShortcut": { shortcut: string };
  "appShell.titleBar.newOutputs.one": { count: number };
  "appShell.titleBar.newOutputs.many": { count: number };
  "appShell.tabs.closeTabFor": { title: string };
  "commandMenu.matches.one": { count: number };
  "commandMenu.matches.many": { count: number };
  "commandMenu.empty.minCharsFiles": { min: number };
  "commandMenu.empty.minCharsMessages": { min: number };
  "commandMenu.actions.openApp": { appName: string };
  "commandMenu.actions.goTo": { destinationName: string };
  "sidebar.search.clearFilter": { label: string };
  "sidebar.search.filterNeedsYou.one": { count: number };
  "sidebar.search.filterNeedsYou.many": { count: number };
  "sidebar.search.matchesTitle": { label: string; query: string };
  "sidebar.search.showingMatches": { query: string };
  "sidebar.sessionMenu.actionsFor": { sessionTitle: string };
  "sidebar.sessionRow.multiAgent.one": { count: number };
  "sidebar.sessionRow.multiAgent.many": { count: number };
  "sidebar.sessionRow.toggleSubagents.expand": { label: string };
  "sidebar.sessionRow.toggleSubagents.collapse": { label: string };
  "sidebar.sessionRow.toggleSubagentsTitle.expand": { label: string };
  "sidebar.sessionRow.toggleSubagentsTitle.collapse": { label: string };
  "sidebar.workspaceMenu.actionsLabel": { label: string };
  "sidebar.workspaceMenu.archiveSkipped.one": { count: number };
  "sidebar.workspaceMenu.archiveSkipped.many": { count: number };
  "sidebar.workspaceRow.actionsFor": { label: string };
  "sidebar.workspaceRow.showMoreCount": { count: number };
  "sidebar.workspaceRow.sessionsAria": { label: string };
  "sidebar.workLink.moreSessions.one": { count: number };
  "sidebar.workLink.moreSessions.many": { count: string };
  "sidebar.workLink.ariaLabel.withMore.needsAttention": { more: string };
  "sidebar.workLink.ariaLabel.withMore.noAttention": { more: string };
  "sidebar.automated.runningCount": { count: number };
  "sidebar.automated.needsYouCount.one": { count: number };
  "sidebar.automated.needsYouCount.many": { count: number };
  "sidebar.automated.sessionCount.one": { count: number };
  "sidebar.automated.sessionCount.many": { count: number };
  "sidebar.dateHeader.sessionsAria": { label: string };
  "sidebar.dateHeader.toggleTitle.collapse": { label: string };
  "sidebar.dateHeader.toggleTitle.expand": { label: string };
  "sidebar.misc.hostServiceNotice": { label: string };
  "sidebar.misc.destinationUnavailable": { label: string };
  "sidebar.devices.attention.withCount": { count: number };
  "sidebar.devices.remoteRunsInView.one": { count: number };
  "sidebar.devices.remoteRunsInView.many": { count: number };
  "sidebar.devices.remotesPairedOrActive.one": { count: number };
  "sidebar.devices.remotesPairedOrActive.many": { count: number };
  "sidebar.devices.issuesWaiting.one": { count: number };
  "sidebar.devices.issuesWaiting.many": { count: number };
  "sidebar.notices.dismissAria": { label: string };
  "sidebar.notices.showDot": { index: number; label: string; total: number };
  "sidebar.notices.status": { index: number; label: string; total: number };
  "sidebar.sections.actionsFor": { name: string };
  "sidebar.sections.menuLabel": { name: string };
  "sidebar.archived.restoredMessage": { title: string };
  "sidebar.archived.unarchiveErrorWithMessage": { message: string };
  "sidebar.archived.unarchiveLabel": { title: string };
  "sidebar.archived.archivedAtTitle": { when: string };
  "sidebar.archived.minAgo": { count: number };
  "sidebar.archived.hourAgo": { count: number };
  "sidebarRail.pinToSidebar": { label: string };
  "sidebarRail.unread.one": { count: number };
  "sidebarRail.unread.many": { count: number };
  "taskStart.createFlow.attachmentsPartial": { names: string };
  "conversation.attachments.maxFiles": { max: number };
  "conversation.attachments.couldNotSaveForLater": { name: string };
  "conversation.attachments.reattachBeforeSending": { name: string };
  "conversation.attachments.extractionTrouble": { files: string };
  "conversation.sendErrors.addTaskAfter": { command: string };
  "conversation.skills.noMatch": { query: string };
  "conversation.actions.pin": { noun: string };
  "conversation.actions.unpin": { noun: string };
  "conversation.actions.rename": { noun: string };
  "conversation.actions.archive": { noun: string };
  "conversation.actions.copyId": { noun: string };
  "conversation.actions.editBotNamed": { name: string };
  "conversation.actions.openBrowserUnavailable": { reason: string };
  "conversation.actions.jumpTo": { label: string };
  "conversation.actions.openSideChatUnavailable": { reason: string };
  "conversation.actions.unavailableSuffix": { action: string; reason: string };
  "conversation.actions.createRoutineUnavailable": { reason: string };
  "conversation.composer.useMode": { label: string };
  "conversation.banners.automationSavedWith": { name: string; trigger: string };
  "conversation.banners.remoteSessionDetail": { deviceName: string };
  "conversation.headerErrors.couldNotArchiveWithReason": { reason: string };
  "conversation.sessionHeader.agentCount.one": { total: number };
  "conversation.sessionHeader.agentCount.many": { total: number };
  "conversation.sessionHeader.agentsDescription.one.withRunning": {
    running: number;
    total: number;
  };
  "conversation.sessionHeader.agentsDescription.one.noneRunning": { total: number };
  "conversation.sessionHeader.agentsDescription.many.withRunning": {
    running: number;
    total: number;
  };
  "conversation.sessionHeader.agentsDescription.many.noneRunning": { total: number };
  "conversation.find.countOf.capped": { count: number; position: number };
  "conversation.find.countOf.uncapped": { count: number; position: number };
  "conversation.welcome.snoozeAria": { title: string };
  "conversation.welcome.dismissAria": { title: string };
  "conversation.welcome.signals": { count: number };
  "conversationCard.inputPrompt.previewNote": { formattedCount: string };
  "conversationCard.inputPrompt.questionOf": { count: number; index: number };
  "conversationCard.credentialCard.hint.singleSite": { name: string };
  "conversationCard.credentialCard.hint.multipleSites": { name: string };
  "conversationCard.credentialCard.inputAria": { name: string };
  "conversationCard.connectorCard.questionFallback": { serverName: string };
  "conversationCard.connectorCard.hintSignInHere": { serverName: string };
  "conversationCard.connectorCard.hintNative": { serverName: string };
  "conversationCard.connectorCard.hintMcp": { serverName: string };
  "conversationCard.approvalCard.attendeesAria.one": { count: number };
  "conversationCard.approvalCard.attendeesAria.many": { count: number };
  "conversationCard.approvalCard.moreAttendees": { count: number };
  "conversationCard.draftReview.fileVersion": { sha: string };
  "conversationCard.draftReview.mayOnlyWrite": { targets: string };
  "conversationFlow.newActivity.one": { count: number };
  "conversationFlow.newActivity.many": { count: number };
  "conversationFlow.messageFrom": { senderLabel: string };
  "conversationFlow.messageIdTitle": { id: string };
  "conversationFlow.exitCode": { code: number };
  "conversationFlow.searchingFor.running": { label: string };
  "conversationFlow.searchingFor.finished": { label: string };
  "conversationFlow.findingFiles.running": { label: string };
  "conversationFlow.findingFiles.finished": { label: string };
  "conversationFlow.turnOutputs.updatedFiles.one": { count: number };
  "conversationFlow.turnOutputs.updatedFiles.many": { count: number };
  "conversationFlow.turnOutputs.changedFiles.one": { count: number };
  "conversationFlow.turnOutputs.changedFiles.many": { count: number };
  "conversationFlow.turnOutputs.createdFiles.one": { count: number };
  "conversationFlow.turnOutputs.createdFiles.many": { count: number };
  "conversationFlow.turnOutputs.cantUndo": { blockText: string; fileName: string; more: string };
  "conversationFlow.turnOutputs.andMore": { count: number };
  "conversationFlow.turnOutputs.undoConfirmTitleMany": { count: number };
  "conversationFlow.turnOutputs.checksAvailable": { shown: number; total: number };
  "conversationFlow.turnOutputs.shaTitle": { sha: string };
  "conversationFlow.turnOutputs.atDelivery": { short: string };
  "conversationFlow.turnOutputs.keptCurrent": { every: string };
  "conversationFlow.turnOutputs.keepEveryDaily": { time: string };
  "conversationFlow.turnOutputs.keepEveryWeekdays": { time: string };
  "conversationFlow.turnOutputs.keepEveryWeekly": { time: string };
  "conversationFlow.turnOutputs.moreCount": { count: number };
  "conversationFlow.outputStrip.openLabel": { label: string };
  "conversationFlow.outputStrip.generatedAria.one": { count: number };
  "conversationFlow.outputStrip.generatedAria.many": { count: number };
  "conversationFlow.outputStrip.showMoreAria.one": { count: number };
  "conversationFlow.outputStrip.showMoreAria.many": { count: number };
  "conversationFlow.timeline.contextRange": { after: string; before: string };
  "conversationFlow.timeline.contextBefore": { count: string };
  "conversationFlow.timeline.contextAfter": { count: string };
  "conversationFlow.timeline.messagesSummarized": { count: number };
  "conversationFlow.timeline.messagesRange": { input: string; replacement: string };
  "conversationFlow.timeline.contextUsage": { ratio: string };
  "conversationFlow.timeline.automaticThreshold": { ratio: string };
  "conversationFlow.timeline.compactionTarget": { ratio: string };
  "conversationFlow.timeline.durationColon": { text: string };
  "conversationFlow.timeline.groupComplete": { label: string };
  "conversationFlow.timeline.startingGroup": { label: string };
  "conversationFlow.timeline.completedGroup": { label: string };
  "conversationFlow.timeline.parallelSuffix": { count: number };
  "conversationFlow.timeline.tasksInParallel": { count: number };
  "conversationFlow.timeline.attachedEvidenceCount.one": { count: number };
  "conversationFlow.timeline.attachedEvidenceCount.many": { count: number };
  "conversationFlow.timeline.removedColon": { path: string };
  "conversationFlow.timeline.stoppedNInFlight": { count: number };
  "conversationFlow.timeline.followUpTerminalOutput.quoted": { command: string };
  "conversationFlow.timeline.followUpTerminalOutput.unquoted": { command: string };
  "conversationFlow.timeline.followUpColon": { text: string };
  "conversationFlow.timeline.scheduleEveryDays.many": { count: number };
  "conversationFlow.timeline.scheduleEveryHours.many": { count: number };
  "conversationFlow.timeline.scheduleEveryMinutes.many": { count: number };
  "conversationFlow.timeline.scheduleEverySeconds.many": { count: number };
  "conversationFlow.timeline.scheduleEveryMs": { seconds: number };
  "conversationFlow.timeline.onceAt": { date: string };
  "conversationFlow.timeline.scheduleTaskIssue": { clipped: string };
  "conversationFlow.timeline.nextColon": { date: string };
  "conversationFlow.timeline.scheduleTaskCount.one": { count: number; status: string };
  "conversationFlow.timeline.scheduleTaskCount.many": { count: number; status: string };
  "conversationFlow.timeline.stepFailedColon": { text: string };
  "conversationFlow.timeline.businessActions": { list: string };
  "conversationFlow.timeline.permissionsUsed": { list: string };
  "conversationFlow.timeline.noteColon": { text: string };
  "conversationFlow.timeline.foundBusinessAgent.unsupported": { name: string };
  "conversationFlow.timeline.foundBusinessAgent.supported": { name: string };
  "conversationFlow.timeline.waitingForSignIn": { business: string };
  "conversationFlow.timeline.businessSignInState": { state: string };
  "conversationFlow.timeline.businessRequestNotSent": { reason: string };
  "conversationFlow.timeline.businessEvidenceNeedsReview": { issue: string };
  "conversationFlow.timeline.attemptSuffix": { attempt: number };
  "conversationFlow.timeline.attemptOfSuffix": { attempt: number; max: number };
  "conversationFlow.timeline.couldNotCreateLabel": { label: string };
  "conversationFlow.timeline.labelFailed": { label: string };
  "conversationFlow.timeline.labelFinished": { label: string };
  "conversationFlow.timeline.couldntMessageRecipient": { recipient: string };
  "conversationFlow.timeline.messagedRecipient": { recipient: string };
  "conversationFlow.timeline.startedFollowUpFor": { recipient: string };
  "conversationFlow.timeline.queuedFollowUpFor": { recipient: string };
  "conversationFlow.timeline.linesAndSizeSuffix": { lines: number; size: string };
  "conversationFlow.timeline.netLinesPositive": { count: number };
  "conversationFlow.timeline.netLinesNegative": { count: number };
  "conversationFlow.timeline.editsSuffix.one": { net: string; replacements: number };
  "conversationFlow.timeline.editsSuffix.many": { net: string; replacements: number };
  "conversationFlow.timeline.editsSuffix.other": { net: string; replacements: number };
  "conversationFlow.timeline.fileFilesCount.one": { count: number };
  "conversationFlow.timeline.fileFilesCount.many": { count: number };
  "conversationFlow.timeline.createdArtifact": { type: string };
  "conversationFlow.timeline.messageToBusiness": { outcome: string };
  "conversationFlow.toolLabels.skillLabel": { name: string };
  "conversationFlow.toolLabels.readingSkillLabel": { skillLabel: string };
  "conversationFlow.toolLabels.readSkillLabel": { skillLabel: string };
  "conversationFlow.toolLabels.listMore": { extra: number; joined: string };
  "conversationFlow.toolLabels.browserNavigateDetail": { detail: string };
  "conversationFlow.toolLabels.browserNavigateResultDetail": { detail: string };
  "conversationFlow.toolLabels.browserGetTextDetail": { detail: string };
  "conversationFlow.toolLabels.browserClickDetail": { detail: string };
  "conversationFlow.toolLabels.browserTypeDetail": { detail: string };
  "conversationFlow.toolLabels.fetchingUrl": { host: string };
  "conversationFlow.toolLabels.usingTool": { name: string };
  "conversationFlow.toolLabels.webSearchVia": { provider: string };
  "conversationFlow.toolLabels.webSearchQuery": { query: string; via: string };
  "conversationFlow.toolLabels.webSearchNoQuery": { via: string };
  "conversationFlow.toolLabels.readFileBase": { base: string };
  "conversationFlow.toolLabels.readFileBasePast": { base: string };
  "conversationFlow.toolLabels.readFilesColon": { detail: string };
  "conversationFlow.toolLabels.readFilesColonPast": { detail: string };
  "conversationFlow.toolLabels.readFilesIn": { path: string };
  "conversationFlow.toolLabels.readNSkills": { count: number };
  "conversationFlow.toolLabels.searchInFilesColon": { pattern: string };
  "conversationFlow.toolLabels.searchedInFilesColon": { pattern: string };
  "conversationFlow.toolLabels.searchFilesColon": { query: string };
  "conversationFlow.toolLabels.searchedFilesColon": { query: string };
  "conversationFlow.toolLabels.runColon": { command: string };
  "conversationFlow.toolLabels.writeBase": { base: string };
  "conversationFlow.toolLabels.editBase": { base: string };
  "conversationFlow.toolLabels.findFilesColon": { pattern: string };
  "conversationFlow.toolLabels.fetchedBit": { bit: string };
  "conversationFlow.toolLabels.searchedWebQuery": { query: string; via: string };
  "conversationFlow.toolLabels.searchCompleteVia": { via: string };
  "conversationFlow.toolLabels.runningFailed": { label: string };
  "conversationFlow.toolLabels.toolDone": { name: string };
  "conversationFlow.toolLabels.matchesSuffix.one": { count: number };
  "conversationFlow.toolLabels.matchesSuffix.many": { count: number };
  "conversationFlow.toolLabels.filesSuffix.one": { count: number };
  "conversationFlow.toolLabels.filesSuffix.many": { count: number };
  "conversationFlow.toolLabels.linesSuffix": { lines: number };
  "conversationFlow.toolLabels.exitSuffix": { code: number };
  "conversationFlow.toolLabels.outcomeUnknown": { label: string };
  "conversationFlow.activityLabels.stepOrdinal": { index: number; total: number };
  "conversationFlow.activityLabels.retryingAttempt": {
    attempt: number;
    max: number;
    problem: string;
  };
  "conversationFlow.activityLabels.retrying": { problem: string };
  "conversationFlow.activityLabels.providerErrorRetry": {
    attempt: string;
    max: string;
    seconds: string;
  };
  "conversationFlow.actionBlock.approvedRequests.one": { count: number };
  "conversationFlow.actionBlock.approvedRequests.many": { count: number };
  "conversationFlow.actionBlock.createdEditedFiles.createdOne.editedOne": {
    created: number;
    edited: number;
  };
  "conversationFlow.actionBlock.createdEditedFiles.createdOne.editedMany": {
    created: number;
    edited: number;
  };
  "conversationFlow.actionBlock.createdEditedFiles.createdMany.editedOne": {
    created: number;
    edited: number;
  };
  "conversationFlow.actionBlock.createdEditedFiles.createdMany.editedMany": {
    created: number;
    edited: number;
  };
  "conversationFlow.actionBlock.createdFilesCount.one": { count: number };
  "conversationFlow.actionBlock.createdFilesCount.many": { count: number };
  "conversationFlow.actionBlock.editedFilesCount.one": { count: number };
  "conversationFlow.actionBlock.editedFilesCount.many": { count: number };
  "conversationFlow.actionBlock.exploredFilesSearches.filesOne.searchesOne": {
    files: number;
    searches: number;
  };
  "conversationFlow.actionBlock.exploredFilesSearches.filesOne.searchesMany": {
    files: number;
    searches: number;
  };
  "conversationFlow.actionBlock.exploredFilesSearches.filesMany.searchesOne": {
    files: number;
    searches: number;
  };
  "conversationFlow.actionBlock.exploredFilesSearches.filesMany.searchesMany": {
    files: number;
    searches: number;
  };
  "conversationFlow.actionBlock.exploredFiles.one": { count: number };
  "conversationFlow.actionBlock.exploredFiles.many": { count: number };
  "conversationFlow.actionBlock.searchedTimes.one": { count: number };
  "conversationFlow.actionBlock.searchedTimes.many": { count: number };
  "conversationFlow.actionBlock.webLookups.one": { count: number };
  "conversationFlow.actionBlock.webLookups.many": { count: number };
  "conversationFlow.actionBlock.ranCommandsCount.capitalized.one": { count: number };
  "conversationFlow.actionBlock.ranCommandsCount.capitalized.many": { count: number };
  "conversationFlow.actionBlock.ranCommandsCount.lowercase.one": { count: number };
  "conversationFlow.actionBlock.ranCommandsCount.lowercase.many": { count: number };
  "conversationFlow.actionBlock.stepsCount.one": { count: number };
  "conversationFlow.actionBlock.stepsCount.many": { count: number };
  "conversationFlow.actionBlock.actionsCount.one": { count: number };
  "conversationFlow.actionBlock.actionsCount.many": { count: number };
  "conversationPanel.attachmentTile.removeNamed": { name: string };
  "conversationPanel.attachmentTile.previewNamed": { name: string };
  "conversationPanel.catchUp.text.many": { count: number };
  "conversationPanel.selectionReply.dialogLabel": { agentName: string };
  "conversationPanel.selectionReply.replyTo": { agentName: string };
  "conversationPanel.contextMeter.label": {
    percent: number;
    promptTokens: string;
    windowTokens: string;
  };
  "conversationPanel.botEarlier.earlierMessages": { botName: string };
  "conversationPanel.replyVersions.retried": { label: string };
  "conversationPanel.goalEvidence.checksPassed": { passed: number; total: number };
  "conversationPanel.saveSkill.versionHistory": { version: number };
  "conversationPanel.saveSkill.restored": { version: number };
  "conversationPanel.saveSkill.versionPreview": { version: number };
  "conversationPanel.saveSkill.approveRestoring": { version: number };
  "conversationPanel.messageUi.attachedImages.one": { count: number };
  "conversationPanel.messageUi.attachedImages.many": { count: number };
  "conversationPanel.messageUi.imageFallback": { index: number };
  "conversationPicker.reasoningEffort.controlsAria": { accessLabel: string; providerLabel: string };
  "conversationPicker.reasoningEffort.ownProgramTitle": { program: string; modelSuffix: string };
  "conversationPicker.reasoningEffort.ownProgramAria": { program: string };
  "conversationPicker.reasoningEffort.changeModelAria": {
    modelLabel: string;
    providerLabel: string;
  };
  "conversationPicker.modelSource.searchModels": { browsingLabel: string };
  "conversationPicker.modelSource.modelsAria": { browsingLabel: string };
  "conversationPicker.modelSource.noMatch": { query: string };
  "conversationPicker.workspaceMenu.filterPlaceholder": { count: number };
  "conversationPicker.workspaceMenu.noMatch": { query: string };
  "conversationPicker.workspaceMenu.removeConfirmTitle": { name: string };
  "conversationPicker.workspaceMenu.removeAria": { name: string };
  "work.group.showAll": { count: number };
  "work.group.showFewerAria": { label: string };
  "work.group.showAllAria": { count: number; label: string };
  "work.groupSummary.needsYou.one": { count: number };
  "work.groupSummary.needsYou.many": { count: number };
  "work.groupSummary.running": { count: number };
  "work.groupSummary.sessions.one": { count: number };
  "work.groupSummary.sessions.many": { count: number };
  "work.decisionStates.questions": { count: number };
  "work.runs.count": { count: number };
  "work.detail.more": { count: number };
  "work.filters.builtInOwner": { name: string };
  "work.archive.action.one": { count: number };
  "work.archive.action.many": { count: number };
  "work.archive.confirm.one": { count: number };
  "work.archive.confirm.many": { count: number };
  "library.row.workspace": { name: string };
  "library.row.task": { title: string };
  "library.previewAria": { name: string; task: string; workspace: string };
  "library.actionsFor": { name: string };
  "library.useAria": { name: string; dest: string };
  "library.prepareTitle": { dest: string };
  "fileHub.backTo": { name: string };
  "fileHub.upFrom": { name: string };
  "fileHub.openFolder": { name: string };
  "fileHub.openFile": { name: string };
  "fileHub.time.minAgo": { count: number };
  "fileHub.time.hourAgo": { count: number };
  "fileHub.menu.actionsFor": { name: string };
  "fileHub.browser.downloadAria": { name: string };
  "fileHub.browser.pdfPreviewTitle": { name: string };
  "fileHub.previewAria": { name: string };
  "fileHub.viewer.jsonParseFailed": { error: string };
  "fileHub.viewer.pageCount.one": { count: number };
  "fileHub.viewer.pageCount.many": { count: number };
  "fileHub.viewer.slideCount.one": { count: number };
  "fileHub.viewer.slideCount.many": { count: number };
  "fileHub.viewer.rowCount.one": { count: number };
  "fileHub.viewer.rowCount.many": { count: number };
  "fileHub.viewer.pdf.firstPage": { name: string };
  "inbox.filter.titleWith": { labels: string };
  "inbox.filter.layoutTodayHint": { needsAction: string; goodToKnow: string };
  "inbox.task.openTitle": { title: string };
  "inbox.list.unreadCountTitle": { count: number };
  "inbox.list.rowAria": { sender: string; subject: string };
  "inbox.list.rowAriaUnread": { sender: string; subject: string };
  "inbox.list.untilTag": { when: string };
  "inbox.notice.queuedCount": { count: number };
  "inbox.bulk.selectedCount": { count: number };
  "inbox.status.actionsNeedAttentionOne": { count: number };
  "inbox.status.actionsNeedAttentionMany": { count: number };
  "inbox.status.queuedFailed": { queued: number; failed: number };
  "inbox.status.capSupported": { label: string };
  "inbox.status.capUnavailable": { label: string };
  "inbox.status.outcomeUnknown": { type: string };
  "inbox.status.actionFailed": { type: string };
  "inbox.confirm.targetMany": { count: number };
  "inbox.confirm.serverAction": { action: string; target: string; cleanup: string };
  "inbox.draft.noReplyConfirm": { email: string };
  "inbox.ask.searchedOne": { count: number };
  "inbox.ask.searchedMany": { count: number };
  "inbox.reader.conversationCountOne": { count: number };
  "inbox.reader.conversationCountMany": { count: number };
  "inbox.reader.openCommitmentOne": { count: number };
  "inbox.reader.openCommitmentMany": { count: number };
  "inbox.reader.messageCountOne": { count: number };
  "inbox.reader.messageCountMany": { count: number };
  "inbox.groups.threadCountOne": { count: number };
  "inbox.groups.threadCountMany": { count: number };
  "inbox.rail.senderRowSub": { threads: number; cleanups: number };
  "inbox.rail.weeklyReduction": { amount: number };
  "inbox.rail.draftColon": { subject: string };
  "inbox.rail.suggestedActionColon": { action: string };
  "inbox.rail.dueColon": { when: string };
  "inbox.rail.lastActive": { when: string };
  "inbox.rail.replyViaChannel": { channel: string };
  "inbox.rail.replyViaChannelPlaceholder": { channel: string };
  "inbox.contact.avgResponse": { hours: string };
  "inbox.contact.recentColon": { subjects: string };
  "inbox.research.identityConfidence": { percent: number };
  "inbox.automations.nextRunSuffix": { when: string };
  "inbox.automations.firedSuffix": { when: string };
  "inbox.savedView.linkedCountOne": { count: number };
  "inbox.savedView.linkedCountMany": { count: number };
  "inbox.savedView.previewHint": { action: string };
  "browserWorkbench.workbench.notice.copiedRef": { ref: string };
  "browserWorkbench.workbench.notice.unsupportedScheme": { scheme: string };
  "browserWorkbench.workbench.viewport.chipTitle": { label: string };
  "browserWorkbench.workbench.viewport.agentDesktop": { width: number; height: number };
  "browserWorkbench.workbench.viewport.agentMobile": { width: number; height: number };
  "browserWorkbench.workbench.annotation.areaElements": { count: number };
  "browserWorkbench.workbench.annotation.pinAria": { index: number; body: string };
  "browserWorkbench.find.count": { position: number; count: number };
  "browserWorkbench.omnibox.copyTitleWithLabel": { label: string };
  "browserWorkbench.omnibox.copyAria": { label: string };
  "browserWorkbench.omnibox.placeholder": { engine: string };
  "browserWorkbench.omnibox.searchSuggestion": { engine: string; query: string };
  "browserWorkbench.newTab.sentWithLabel": { label: string };
  "browserWorkbench.downloads.progressOf": { received: string; total: string };
  "browserWorkbench.profileMenu.notificationsFrom": { host: string };
  "browserWorkbench.savedLogins.verificationCodeFor": { name: string; source: string };
  "browserWorkbench.savedLogins.cliStatus": { manager: string; message: string };
  "browserWorkbench.permission.request": { permission: string };
  "browserWorkbench.permission.listAnd": { allButLast: string; last: string };
  "browserWorkbench.pageDialog.says": { origin: string };
  "browserWorkbench.screenShare.request": { origin: string };
  "browserWorkbench.tabNotice.schemeBody": { scheme: string };
  "browserWorkbench.tabNotice.crashedBody": { reason: string };
  "browserWorkbench.agentSites.permissionAria": { capability: string; site: string };
  "browserWorkbench.agentSites.removeSite": { site: string };
  "browserWorkbench.import.savedLoginsCount": { count: number };
  "browserWorkbench.import.cookiesCount": { count: number };
  "browserWorkbench.import.joinTwo": { first: string; second: string };
  "browserWorkbench.import.including": { sites: string; more: string };
  "browserWorkbench.import.noticeSavedCookies": { count: number };
  "browserWorkbench.import.noticeAddedCookies": { count: number };
  "browserWorkbench.import.noticeImported": { items: string };
  "browserWorkbench.import.savedPasswordsHeading": { count: number };
  "browserWorkbench.import.removeSaved": { kind: string; origin: string };
  "browserWorkbench.import.savedCookiesCamofox": { count: number };
  "browserWorkbench.import.cookieCountOne": { count: number };
  "browserWorkbench.import.cookieCountMany": { count: number };
  "browserWorkbench.import.jarMeta": {
    counts: string;
    sites: string;
    more: string;
    date: string;
  };
  "browserWorkbench.import.removeJar": { label: string };
  "browserWorkbench.vault.titleUnlock": { manager: string };
  "browserWorkbench.vault.titleVerification": { host: string };
  "browserWorkbench.vault.titleCardCode": { host: string };
  "browserWorkbench.vault.titleSignIn": { host: string };
  "browserWorkbench.vault.titlePayment": { host: string };
  "browserWorkbench.vault.titleAddress": { host: string };
  "browserWorkbench.snapshot.stale": { reason: string };
  "browserWorkbench.snapshot.nodes": { count: number };
  "browserWorkbench.snapshot.nodeTitle": { role: string; name: string; ref: string };
  "team.model.todayAt": { time: string };
  "team.model.schedule.once": { date: string };
  "team.model.schedule.everyDays.many": { count: number };
  "team.model.schedule.everyHours.many": { count: number };
  "team.model.schedule.everyMinutes.many": { count: number };
  "team.model.schedule.everySeconds": { count: number };
  "team.model.schedule.cron": { expr: string };
  "team.model.schedule.cronWithZone": { expr: string; tz: string };
  "team.model.status.lastActive": { when: string };
  "team.model.status.lastCheckedIn": { when: string };
  "team.model.status.waitingOnYou.one": { count: number };
  "team.model.status.waitingOnYou.many": { count: number };
  "team.model.status.running": { title: string };
  "team.model.everyMinutes.one": { count: number };
  "team.model.everyMinutes.many": { count: number };
  "team.model.status.nextRun": { when: string };
  "team.model.status.runsWhen": { when: string };
  "team.view.openIn": { destination: string };
  "team.view.waitingAria.one": { count: number };
  "team.view.waitingAria.many": { count: number };
  "team.view.changeWhereSet": { where: string };
  "team.deviceCard.running.one": { count: number };
  "team.deviceCard.running.many": { count: number };
  "team.deviceCard.waiting.one": { count: number };
  "team.deviceCard.waiting.many": { count: number };
  "team.panel.event.teamCreated": { name: string };
  "team.panel.event.teamUpdated": { name: string };
  "team.panel.event.teamDeleted": { name: string };
  "team.panel.event.memberAdded": { name: string };
  "team.panel.event.memberUpdated": { name: string };
  "team.panel.event.memberRemoved": { name: string };
  "team.panel.event.runCreated": { id: string };
  "team.panel.event.runUpdated": { id: string; status: string };
  "team.panel.event.itemCreated": { title: string };
  "team.panel.event.itemUpdated": { status: string; title: string };
  "team.panel.event.itemMoved": { title: string };
  "team.panel.event.itemSpawned": { title: string };
  "team.panel.confirm.deleteTeam": { name: string };
  "team.panel.confirm.removeMember": { name: string };
  "team.panel.confirm.deleteItem": { title: string };
  "team.panel.teamMeta": { count: number; lead: string };
  "team.panel.ownerLine": { owner: string };
  "team.panel.linkedTask": { title: string };
  "bots.common.editNamed": { name: string };
  "bots.roleEditor.iconAria": { label: string };
  "bots.examples.keptFirst": { max: string };
  "bots.examples.hint": { count: number };
  "bots.examples.titleAria": { index: number };
  "bots.examples.placeholder": { index: number };
  "bots.examples.removeAria": { index: number };
  "bots.examples.textAria": { index: number };
  "bots.examples.noteAria": { index: number };
  "bots.examples.from": { name: string };
  "bots.examples.limit": { count: number };
  "bots.model.defaultWithCurrent": { model: string };
  "bots.model.notConnected": { provider: string };
  "bots.pane.viewWorkAria": { name: string };
  "bots.pane.editAria": { name: string };
  "bots.pane.reopenAria": { name: string };
  "bots.pane.rowAria": { name: string; preview: string; readiness: string };
  "bots.pane.failedPreview": { preview: string };
  "bots.pane.waitingForReply": { name: string };
  "bots.pane.relative.minutes": { count: number };
  "bots.pane.relative.hours": { count: number };
  "bots.pane.relative.days": { count: number };
  "bots.pane.relative.weeks": { count: number };
  "bots.pane.relative.months": { count: number };
  "bots.pane.relative.years": { count: number };
  "bots.home.status.needsYou": { count: number };
  "bots.home.meta.nextRun": { when: string };
  "bots.home.responsibilities.many": { count: number };
  "bots.home.showAll": { count: number };
  "bots.profile.confirm.deleteTitle": { name: string };
  "bots.profile.confirm.memoryLabel": { facts: string; name: string };
  "bots.profile.savedFact.many": { count: number };
  "bots.profile.error.memoryDeleteFailed": { error: string };
  "bots.nextRun.overdueSince": { time: string };
  "bots.nextRun.overdueSinceDate": { date: string };
  "bots.nextRun.today": { time: string };
  "bots.nextRun.tomorrow": { time: string };
  "bots.attention.hasState": { state: string };
  "bots.details.usageLine": { days: number; usage: string };
  "bots.computer.worksOn": { label: string };
  "bots.computer.sharedSuffix": { group: string };
  "bots.computer.hostSuffix": { host: string };
  "bots.computer.needsYou": { name: string };
  "bots.computer.heldNote": { name: string };
  "bots.computer.recordingHint": { name: string };
  "bots.history.numbered": { index: number };
  "bots.history.titleAria": { botName: string };
  "bots.collab.openConversation": { label: string };
  "bots.collab.handoff.one": { count: number };
  "bots.collab.handoff.many": { count: number };
  "bots.collab.replyState": { state: string };
  "bots.memory.until": { date: string };
  "bots.memory.forgetAria": { text: string };
  "bots.memory.showAll": { count: number };
  "bots.memory.change.restored": { text: string };
  "bots.memory.change.undid": { text: string };
  "bots.memory.change.saved": { text: string };
  "bots.memory.change.removed": { text: string };
  "bots.memory.change.changed": { text: string };
  "bots.memory.undoAria": { label: string };
  "bots.usage.tokens": { count: string };
  "bots.usage.noCost": { tokens: string };
  "bots.usage.calls.many": { count: number };
  "bots.usage.fromCache": { percent: number };
  "bots.fileSize.bytes.many": { count: number };
  "bots.notifications.recentWithCount": { count: number };
  "bots.notifications.error.retrySameRequest": { message: string };
  "bots.responsibility.notice.routineCheckList": { message: string };
  "bots.responsibility.notice.savedPaused": { revision: number };
  "bots.responsibility.notice.futurePaused.many": { count: number };
  "bots.responsibility.notice.futureResumed.many": { count: number };
  "bots.responsibility.notice.run": { status: string };
  "bots.responsibility.notice.responsibilityActive": { revision: number };
  "bots.responsibility.notice.responsibilityPaused": { revision: number };
  "bots.responsibility.removeOperationAria": { index: number; title: string };
  "bots.responsibility.revision": { revision: number };
  "bots.responsibility.editAria": { objective: string };
  "bots.responsibility.form.editRevision": { revision: number };
  "bots.responsibility.dailyTimingsHint": { tz: string };
  "bots.responsibility.preview.nextScheduled": { date: string };
  "bots.responsibility.preview.objective": { objective: string };
  "bots.responsibility.preview.destination": { channel: string; id: string };
  "bots.responsibility.preview.budget": { cost: string; tokens: string };
  "bots.responsibility.preview.review": { review: string };
  "bots.operation.choice.channelHistory": { channel: string };
  "bots.operation.savedUnavailable": { noun: string };
  "bots.operation.unsupported": { noun: string };
  "bots.operation.mailboxAria": { index: number; noun: string };
  "bots.operation.savedAccountUnavailable": { id: string };
  "bots.work.ago.minutes": { count: number };
  "bots.work.ago.hours": { count: number };
  "bots.work.ago.days": { count: number };
  "bots.work.notice.pausedMany": { count: number };
  "bots.work.notice.notStoppedMany": { count: number };
  "bots.work.notice.stoppedOne": { suffix: string };
  "bots.work.notice.stoppedMany": { count: number; suffix: string };
  "bots.work.notice.nothingRunning": { suffix: string };
  "bots.work.details.notConfirmed": { error: string };
  "bots.work.details.isStopped": { title: string };
  "bots.work.schedulerState": { state: string };
  "bots.work.nextRun": { when: string };
  "bots.result.savedContractRevision": { status: string; version: number };
  "bots.result.requirementEvidence": { evidence: string; required: string; status: string };
  "bots.result.revisionLine": { check: string; revision: number };
  "bots.result.checksMadeAt": { date: string };
  "bots.result.captured": { age: string };
  "bots.result.dataUpdated": { age: string };
  "bots.capabilities.where.ownDesktop": { location: string };
  "bots.capabilities.where.ownDesktopOnHost": { host: string };
  "bots.capabilities.canUse": { reachable: string };
  "bots.capabilities.sharesDesktop": { group: string };
  "bots.capabilities.commandsRunIn": { lifetime: string; where: string };
  "bots.capabilities.files.otherSummary": { folder: string };
  "bots.capabilities.files.otherDetails": { folder: string };
  "bots.capabilities.service.detail": {
    label: string;
    limited: string;
    state: string;
    use: string;
  };
  "bots.capabilities.services.chatOnlySuffix": { count: number };
  "bots.capabilities.services.messageGoes": { label: string };
  "bots.capabilities.services.messageHandoff": { label: string };
  "bots.capabilities.schedules.responsibilities.many": { count: number };
  "bots.capabilities.schedules.scheduled": { count: number };
  "bots.capabilities.schedules.checkIns": { minutes: number };
  "bots.capabilities.schedules.nextRun": { time: string };
  "bots.capabilities.schedules.paused.many": { count: number };
  "bots.capabilities.schedules.nextCheckIn": { time: string };
  "bots.capabilities.memory.saved.many": { count: number };
  "bots.capabilities.memory.summary": { recall: string; saved: string };
  "bots.capabilities.ok.asksBefore": { reasons: string };
  "bots.capabilities.ok.mayDoAloneDetail": { limit: string };
  "bots.capabilities.ok.desktopLimits": { cpus: number; memory: number };
  "bots.capabilities.ok.toolsOff": { tools: string };
  "bots.capabilities.ok.summary": { head: string; limit: string };
  "devices.time.minutesAgo": { count: number };
  "devices.time.hoursAgo": { count: number };
  "devices.time.daysAgo": { count: number };
  "devices.panel.removeAttachment": { name: string };
  "devices.panel.input.startOn": { name: string };
  "devices.panel.access": { label: string };
  "devices.panel.domain": { domain: string };
  "devices.panel.showing": { label: string };
  "devices.dispatch.title": { app: string };
  "devices.dispatch.subtitle": { app: string };
  "devices.dispatch.feature.walkie": { app: string };
  "devices.dispatch.feature.send": { app: string };
  "devices.dispatch.feature.schedule": { app: string };
  "devices.dispatch.feature.awake": { app: string };
  "devices.dispatch.connectedTo": { label: string };
  "devices.dispatch.connectTo": { label: string };
  "devices.dispatch.sendTasksFrom": { label: string };
  "devices.dispatch.linkAccount": { label: string };
  "devices.dispatch.disclaimer": { app: string };
  "devices.dispatch.outputsHint": { app: string };
  "devices.remote.test.successLatency": { latency: number };
  "devices.details.aria": { name: string };
  "devices.apps.title": { name: string };
  "devices.storage.title": { name: string };
  "devices.observer.title": { name: string };
  "devices.pairing.expiresIn": { time: string };
  "devices.filePicker.title": { name: string };
  "devices.filePicker.selectedOne": { count: number };
  "devices.filePicker.selectedMany": { count: number };
  "bots.hub.time.minutesAgo": { count: number };
  "bots.hub.time.hoursAgo": { count: number };
  "bots.hub.time.daysAgo": { count: number };
  "bots.hub.runCount.many": { count: number };
  "bots.hub.attachedFile": { id: string };
  "bots.hub.routine.manualRunName": { name: string };
  "bots.hub.error.connectRequirement": { label: string };
  "bots.hub.studio.slackTargets.many": { count: number };
  "bots.hub.studio.toolFamilies.many": { count: number };
  "bots.hub.studio.skills.many": { count: number };
  "bots.hub.studio.memorySummary.one": { count: number; mode: string };
  "bots.hub.studio.memorySummary.many": { count: number; mode: string };
  "bots.hub.studio.approvals.many": { count: number };
  "bots.hub.studio.artifacts.many": { count: number };
  "bots.hub.studio.addTrigger": { label: string };
  "bots.hub.studio.slackHealth": { connected: number; misconfigured: number };
  "bots.hub.create.connected": { id: string };
  "bots.hub.detail.updated": { when: string };
  "bots.hub.detail.memory": { mode: string };
  "bots.hub.detail.auditUpdates": { count: number };
  "bots.hub.library.connectors.many": { count: number };
  "bots.hub.library.missingSetup": { count: number };
  "bots.hub.library.everyCadence": { cadence: number };
  "bots.hub.environmentName": { name: string };
  "bots.hub.runTitle.preview": { name: string };
  "bots.hub.runTitle.agentTest": { name: string };
  "bots.hub.runTitle.starterPrompt": { name: string; title: string };
  "bots.projection.replyReceivedFrom": { name: string };
  "bots.projection.noReplyFrom": { name: string };
  "bots.projection.messageDeliveredTo": { name: string };
  "bots.projection.replyToFailed": { name: string };
  "bots.projection.replyQueued": { name: string };
  "bots.projection.replyStarted": { name: string };
  "bots.projection.replyDelivered": { name: string };
  "bots.projection.replyAccepted": { name: string };
  "bots.projection.messageFailedTo": { name: string };
  "bots.projection.messageQueuedTo": { name: string };
  "bots.projection.messageStartedTo": { name: string };
  "bots.projection.messageDeliveredWaiting": { name: string };
  "bots.projection.messaging": { name: string };
  "bots.projection.reportedBack": { name: string };
  "bots.projection.finished": { name: string };
  "bots.projection.needsRecoveryNamed": { name: string };
  "bots.projection.followUpQueued": { name: string };
  "bots.projection.followUpStarted": { name: string };
  "bots.projection.noReplyFromNamed": { name: string };
  "bots.projection.messageToFailed": { name: string };
  "bots.projection.waitingOnNamed": { name: string };
  // Mission Control (lote 8). Counts are numeric; formatted or textual values are strings.
  "missionControl.common.updatedAtTask": { time: string };
  "missionControl.due.minutesOverdue": { count: number };
  "missionControl.due.hoursOverdue": { count: number };
  "missionControl.due.daysOverdue": { count: number };
  "missionControl.due.dueInMinutes": { count: number };
  "missionControl.due.dueInHours": { count: number };
  "missionControl.due.dueInDays": { count: number };
  "missionControl.time.ago": { value: number; unit: string };
  "missionControl.time.fromNow": { value: number; unit: string };
  "missionControl.topBar.runtimeWaiting": { count: number };
  "missionControl.topBar.capabilityNotice.one": { list: string };
  "missionControl.topBar.capabilityNotice.many": { list: string };
  "missionControl.board.countAttention": { count: number };
  "missionControl.board.countOverdue": { count: number };
  "missionControl.board.countStale": { count: number };
  "missionControl.board.countUnassigned": { count: number };
  "missionControl.board.cardUpdated": { time: string };
  "missionControl.overview.updated": { time: string };
  "missionControl.overview.heartbeatAgents": { count: number };
  "missionControl.overview.globalRuntime": { value: string };
  "missionControl.overview.pendingMentions": { count: number };
  "missionControl.overview.outputReviews": { count: number };
  "missionControl.overview.groupedItems": { count: number };
  "missionControl.overview.runtimeSummary": { running: number; waiting: number };
  "missionControl.overview.queueRunningMax": { running: number; max: number };
  "missionControl.overview.queueRunning": { running: number };
  "missionControl.overview.queueWaiting": { runningLabel: string; waiting: number };
  "missionControl.overview.taskFallback": { id: string };
  "missionControl.overview.moreInChatQueue": { count: number };
  "missionControl.overview.noBoardWorkDetail": { running: number; waiting: number };
  "missionControl.overview.idleAgents": { count: number };
  "missionControl.overview.moreInToday": { count: number };
  "missionControl.feed.showEvidence": { count: number };
  "missionControl.taskDetail.removeLabel": { label: string };
  "missionControl.taskDetail.moveTo": { stage: string };
  "missionControl.taskDetail.handoffSaved": { dir: string; files: string; notes: string };
  "missionControl.taskDetail.handoffFiles": { count: number };
  "missionControl.taskDetail.handoffNotes": { count: number };
  "missionControl.taskDetail.rank": { rank: string };
  "missionControl.taskDetail.workspaceColon": { name: string };
  "missionControl.learning.memoryColon": { id: string };
  "missionControl.learning.proposalColon": { id: string };
  "missionControl.learning.skillColon": { id: string };
  "missionControl.issue.comments": { count: number };
  "missionControl.issue.recentRuns": { count: number };
  "missionControl.issue.runFallback": { id: string };
  "missionControl.ops.harness.recurred": { category: string; count: number };
  "missionControl.ops.harness.passesFails": { passes: number; fails: number };
  "missionControl.ops.automation.nextAction": { action: string };
  "missionControl.ops.operators.bottleneck": { value: string };
  "missionControl.ops.operators.lastUsefulOutput": { time: string };
  "missionControl.ops.operators.heartbeat": { status: string };
  "missionControl.ops.operators.health": { count: number };
  "missionControl.ops.planner.runSummary": { created: number; dispatched: number };
  "missionControl.ops.planner.created": { count: number };
  "missionControl.ops.planner.updated": { count: number };
  "missionControl.ops.planner.dispatched": { count: number };
  "missionControl.hygiene.retiredMessage": { kind: string; name: string };
  "missionControl.hygiene.keepMessage": { kind: string; name: string };
  "missionControl.hygiene.lastUsed": { time: string };
  "missionControl.hygiene.useOne": { count: number };
  "missionControl.hygiene.useMany": { count: number };
  "missionControl.hygiene.nextRun": { time: string };
  "missionControl.hygiene.dependsOn": { list: string };
  "missionControl.workflow.dependency": { title: string };
  "missionControl.workflow.reviewer": { name: string };
  "settings.queue.loadFailure": { message: string };
  "settings.eventTriggers.callbackForwardHint": { port: number };
  "settings.eventTriggers.invalidRegexError": { value: string };
  "settings.eventTriggers.toggleAriaLabel": { name: string };
  "settings.eventTriggers.mcpEventSummary": { name: string };
  "settings.eventTriggers.firedCount.one": { count: number };
  "settings.eventTriggers.firedCount.many": { count: number };
  "settings.eventTriggers.historyAriaLabel": { name: string };
  "settings.eventTriggers.deleteAriaLabel": { name: string };
  "automation.triggers.defaultTaskTitle": { name: string };
  "settings.scheduledTasks.deleteConfirm": { name: string };
  "settings.scheduledTasks.clearRunHistoryConfirm": { name: string };
  "settings.scheduledTasks.schedulerSummary": {
    runner: string;
    state: string;
    observed: string;
    timeZone: string;
  };
  "settings.scheduledTasks.activeCount": { count: number };
  "settings.scheduledTasks.checkingRecoveredTask": { time: string };
  "settings.scheduledTasks.checkingRecoveredRun": { time: string };
  "settings.scheduledTasks.runningNow": { count: number };
  "settings.scheduledTasks.lastRunWithTime": { time: string };
  "settings.scheduledTasks.schedulerTimeLabel": { timeZone: string };
  "settings.scheduledTasks.scheduledForAt": { time: string; timeZone: string };
  "settings.scheduledTasks.scheduledForInterval": { time: string };
  "settings.scheduledTasks.threadSuffix": { threadId: string };
  "settings.scheduledTasks.continuesTaskSuffix": { taskId: string };
  "settings.scheduledTasks.localTime": { timeZone: string };
  "settings.scheduledTasks.lastMessageSuffix": { date: string };
  "settings.scheduledTasks.onceAt": { time: string };
  "settings.scheduledTasks.everyDays.many": { count: number };
  "settings.scheduledTasks.everyHours.many": { count: number };
  "settings.scheduledTasks.everyMinutes.many": { count: number };
  "settings.scheduledTasks.everySeconds": { count: number };
  "settings.scheduledTasks.minutesAgo": { minutes: number };
  "settings.scheduledTasks.inMinutes": { minutes: number };
  "settings.scheduledTasks.hoursAgo": { hours: number };
  "settings.scheduledTasks.inHours": { hours: number };
  "settings.scheduledTasks.daysAgo": { days: number };
  "settings.scheduledTasks.inDays": { days: number };
  "settings.scheduledTasks.runnerHostSuffix": { host: string };
  "settings.scheduledTasks.runSuccessOk": { count: number };
  "settings.scheduledTasks.runSuccessPartial": { count: number };
  "settings.scheduledTasks.runSuccessNeedsAttention": { count: number };
  "settings.scheduledTasks.runSuccessFailed": { count: number };
  "settings.scheduledTasks.runSuccessCancelled": { count: number };
  "settings.scheduledTasks.runSuccessSkipped": { count: number };
  "settings.scheduledTasks.runSuccessUnclassified": { count: number };
  "settings.scheduledTasks.runSuccessSummary.withExcluded": { parts: string; excluded: string };
  "settings.scheduledTasks.runSuccessSummary.withoutExcluded": { parts: string };
  "settings.automationStudio.minutesAgo": { minutes: number };
  "settings.automationStudio.hoursAgo": { hours: number };
  "settings.automationStudio.routineUnavailableInLibrary": { id: string };
  "settings.automationStudio.ownerHistoryLoadFailed": { name: string };
  "settings.automationStudio.openSettingsToManageItem": { owner: string };
  "settings.automationStudio.runRequested": { name: string };
  "settings.automationStudio.triggersNotice.on": { name: string };
  "settings.automationStudio.triggersNotice.off": { name: string };
  "settings.automationStudio.invalidField": { label: string };
  "settings.automationStudio.templateSteps.one": { count: number };
  "settings.automationStudio.templateSteps.many": { count: number };
  "settings.automationStudio.someSourcesCouldNotLoad": { sources: string };
  "settings.automationStudio.legacyRuleWarning": { index: number };
  "settings.automationStudio.someActivitySourcesCouldNotLoad": { sources: string };
  "settings.automationStudio.attempts.one": { count: number };
  "settings.automationStudio.attempts.many": { count: number };
  "automation.library.linkage.claimedByOwners": { count: number };
  "automation.library.trigger.scheduleCron": { expr: string; tz: string };
  "automation.library.trigger.scheduleCronNoTz": { expr: string };
  "automation.library.trigger.scheduleEvery": { ms: number };
  "automation.library.trigger.scheduleOnce": { at: string };
  "automation.library.trigger.webhook": { path: string };
  "automation.library.trigger.connectorEvent": { connectorId: string; changeType: string };
  "automation.library.trigger.channelEvent": { channel: string };
  "automation.library.trigger.mailboxEvent": { provider: string; eventType: string };
  "automation.library.trigger.githubEvent": { eventName: string };
  "automation.library.trigger.githubEventRepo": { eventName: string; repository: string };
  "automation.library.trigger.entryOn": { label: string };
  "automation.library.trigger.entryOff": { label: string };
  "automation.library.routine.detailStepsActiveVersion": { count: number };
  "automation.library.routine.detailStepsDraftGraph": { count: number };
  "automation.library.linked.scheduledTask": { id: string };
  "automation.library.linked.webhook": { id: string };
  "automation.library.linked.eventTrigger": { id: string };
  "automation.library.cron.every": { ms: number };
  "automation.library.cron.once": { at: string };
  "automation.library.event.detailFires": { count: number; action: string };
  "automation.library.webhook.ruleName": { index: number };
  "automation.library.webhook.actionDescription": { action: string };
  "automation.library.activity.retentionLatest200RoutineRuns": { count: number };
  "automation.library.activity.retentionLatest60WorkflowRuns": { count: number };
  "automation.library.activity.retentionLatest20Events": { count: number };
  "automation.nav.unavailableOnBrowserHost": { label: string };
  "automation.nav.browserHostRequiresDesktop": { sections: string };
  "settings.lifecycleHooks.stopsAfter": { seconds: number };
  "settings.routines.loadSectionFailed": { label: string; reason: string };
  "settings.routines.noteDefinition": { target: string };
  "settings.routines.noteSchedulerHostSuffix": { host: string };
  "settings.routines.noteSchedulerReported": {
    runner: string;
    hostSuffix: string;
    state: string;
    observedAt: string;
    timeZone: string;
  };
  "settings.routines.scheduleCalendar": { expr: string; timezone: string };
  "settings.routines.scheduleTimezone": { timezone: string };
  "settings.routines.scheduleProcessTimezone": { timezone: string };
  "settings.routines.scheduleInterval": { minutes: number };
  "settings.routines.scheduleOneShot": { time: string };
  "settings.routines.approvalNote": { mode: string };
  "settings.routines.outputChip": { kind: string };
  "settings.routines.outputStatusChip": { status: string };
  "settings.routines.connectorChip": { connectorId: string };
  "settings.routines.taskRef": { taskId: string };
  "settings.routines.sessionRef": { sessionId: string };
  "scheduling.preview.errorCronTooLong": { max: number };
  "scheduling.preview.runnerOnHost": { host: string };
  "automation.studio.generatedFrom": { prompt: string };
  "automation.suggested.optionsForAriaLabel": { title: string };
  "rightPanel.progress.stepFallback": { index: number };
  "rightPanel.progress.upNext": { title: string };
  "rightPanel.files.countOne": { count: number };
  "rightPanel.files.countMany": { count: number };
  "rightPanel.files.moreActionsAria": { name: string };
  "rightPanel.workspace.connectorsOnTitle": { on: number; total: number; used: number };
  "rightPanel.workspace.openConnectorSettingsTitle": { name: string };
  "rightPanel.workspace.connectorSwitchAria": { name: string };
  "rightPanel.workspace.turnBackOnTitle": { name: string };
  "rightPanel.workspace.turnOffTitle": { name: string };
  "rightPanel.workspace.moreAvailable": { count: number };
  "rightPanel.workspace.skillsAvailableOne": { count: number };
  "rightPanel.workspace.skillsAvailableMany": { count: number };
  "rightPanel.subagents.count.running": { count: number };
  "rightPanel.subagents.count.pending": { count: number };
  "rightPanel.subagents.count.done": { count: number };
  "rightPanel.subagents.count.warning": { count: number };
  "rightPanel.subagents.count.failed": { count: number };
  "rightPanel.subagents.count.agents": { count: number };
  "rightPanel.subagents.backgroundAgents": { count: number };
  "rightPanel.subagents.rowMeta": { duration: string; tools: string; tokens: string };
  "rightPanel.cost.typicalTask": { median: string; p90: string; count: number };
  "rightPanel.turnChanges.blockedText": { blockText: string };
  "rightPanel.turnChanges.changesInAria": { path: string };
  "rightPanel.turnChanges.unchangedLineOne": { count: number };
  "rightPanel.turnChanges.unchangedLineMany": { count: number };
  "notifications.needYouCount": { count: number };
  "notifications.unreadCount": { count: string };
  "notifications.moreInToday": { count: number };
  "notifications.dismissAll": { count: number };
  "notifications.timesSuffix": { count: number };
  "notifications.attentionRowAria": { state: string; title: string };
  "notifications.relative.minutesAgo": { count: number };
  "notifications.relative.hoursAgo": { count: number };
  "notifications.relative.daysAgo": { count: number };
  "gitChanges.showingFirst": { count: number };
  "gitChanges.stagedNotice": { path: string };
  "gitChanges.unstagedNotice": { path: string };
  "gitChanges.commitCreated": { sha: string };
  "gitChanges.stagedFilesCount": { count: number };
  "composer.messageBot": { botName: string };
  "composer.predictionDescription": { prediction: string };
  "composer.reviewAttachmentTitle": { name: string };
  "composer.connectors.triggerOff": { count: number };
  "composer.connectors.allowAria": { name: string };
  "composer.connectors.maxOff": { max: number };
  "sessionEntry.newSessionIn": { workspaceName: string };
  "today.checked": { sources: string; time: string };
  "today.failed": { sources: string };
  "today.showMoreCount": { count: number };
  "today.undoReopen": { title: string };
  "today.undoSend": { title: string };
  "today.openSession": { description: string };
  "today.commitment.dueWeekday": { weekday: string };
  "today.commitment.whenAt": { time: string };
  "today.commitment.whenDaysAgo": { count: number };
  "today.commitment.whyPast": { when: string };
  "today.commitment.dayOnWeekday": { weekday: string };
  "today.commitment.whyFuture": { day: string; time: string };
  "today.calendar.dayOnWeekday": { weekday: string };
  "today.calendar.holdLabel": { day: string; time: string };
  "today.calendar.focusHoldWhy": {
    dueDay: string;
    dueTime: string;
    endTime: string;
    freeDay: string;
    startTime: string;
  };
  "today.calendar.conflictWhy": {
    day: string;
    firstEnd: string;
    firstStart: string;
    firstTitle: string;
    secondEnd: string;
    secondStart: string;
    secondTitle: string;
  };
  "today.calendar.declineEvent": { title: string };
  "today.calendar.starts": { day: string; time: string };
  "today.calendar.startsWithPeople": { day: string; people: string; time: string };
  "today.calendar.prepTitle": { title: string };
  "today.list.andMore": { count: number; names: string };
  "today.mail.moreInCopy": { count: number };
  "today.mail.attachments.one": { count: number };
  "today.mail.attachments.many": { count: number };
  "today.mail.to": { names: string };
  "today.mail.sendingAt": { time: string };
  "today.prep.researchedAt": { time: string };
  "today.prep.runningSince": { time: string };
  "today.prep.failedAt": { time: string };
  "today.outcome.answered": { option: string };
  "today.status.many": { count: number };
  "today.status.withHandled": { needs: string };
  "today.card.state.questions.one": { count: number };
  "today.card.state.questions.many": { count: number };
  "home.time.minutesAgo": { minutes: number };
  "home.time.hoursAgo": { hours: number };
  "home.time.daysAgo": { days: number };
  "home.files.previewAlt": { fileName: string };
  "home.files.createdMany": { count: number };
  "home.files.moreOne": { name: string };
  "home.files.moreMany": { count: number; name: string };
  "home.automation.completedWith": { outputLabel: string };
  "home.automation.completedTaskTitle": { title: string };
  "home.dashboard.subject": { title: string };
  "home.dashboard.inLocation": { location: string };
  "home.dashboard.priority": { urgency: string };
  "home.dashboard.outputCount.one": { count: number };
  "home.dashboard.outputCount.many": { count: number };
  "home.dashboard.automatedTaskCount.one": { count: number };
  "home.dashboard.automatedTaskCount.many": { count: number };
  "home.dashboard.modelAccessAria": { model: string; provider: string };
  "home.finishedWork.download": { file: string };
  "home.finishedWork.logicType": { ext: string };
  "home.finishedWork.formatExampleAria": { format: string };
  "conversationFlow.actionBlock.durationTitle": {
    activities: string;
    duration: string;
    outputTokens: string;
    toolCalls: string;
  };
  "conversationFlow.actionBlock.activities.one": { count: number };
  "conversationFlow.actionBlock.activities.many": { count: number };
  "conversationFlow.actionBlock.toolCalls.one": { count: number };
  "conversationFlow.actionBlock.toolCalls.many": { count: number };
  "conversationFlow.fileChange.statsAria": { added: number; removed: number };
  "conversationFlow.parallelGroup.fetchingPages.one": { count: number };
  "conversationFlow.parallelGroup.fetchingPages.many": { count: number };
  "conversationFlow.parallelGroup.fetchedPages.one": { count: number };
  "conversationFlow.parallelGroup.fetchedPages.many": { count: number };
  "conversationFlow.parallelGroup.readingFiles.one": { count: number };
  "conversationFlow.parallelGroup.readingFiles.many": { count: number };
  "conversationFlow.parallelGroup.readFiles.one": { count: number };
  "conversationFlow.parallelGroup.readFiles.many": { count: number };
  "conversationFlow.parallelGroup.runningTasks.one": { count: number };
  "conversationFlow.parallelGroup.runningTasks.many": { count: number };
  "conversationFlow.parallelGroup.completedTasks.one": { count: number };
  "conversationFlow.parallelGroup.completedTasks.many": { count: number };
  "conversationFlow.turnHeader.working": { duration: string };
  "conversationFlow.turnHeader.worked": { duration: string };
  "conversationFlow.turnWorkStats.action.one": { count: number };
  "conversationFlow.turnWorkStats.action.many": { count: number };
  "conversationFlow.turnWorkStats.failed": { count: number };
  "conversationFlow.turnWorkStats.approved": { count: number };
  "conversationFlow.turnWorkStats.declined": { count: number };
  "conversationFlow.agentRoster.andMore": { count: number };
  "conversationFlow.timeline.openAgentNamed": { name: string };
  "conversationFlow.timeline.openFileName": { fileName: string };
  "conversationFlow.timeline.clickToOpenTitle": { path: string };
  "conversationFlow.timeline.moreLines": { count: number };
  "conversationFlow.timeline.showingFirstLines": { shown: number; total: number };
  "conversationFlow.timeline.senderAgentNamed": { label: string };
  "conversationFlow.timeline.spawnRecap.creating": { label: string };
  "conversationFlow.timeline.spawnRecap.creatingWithInstructions": {
    instructions: string;
    label: string;
  };
  "conversationFlow.timeline.spawnRecap.created": { label: string };
  "conversationFlow.timeline.spawnRecap.createdWithInstructions": {
    instructions: string;
    label: string;
  };
  "conversationCard.pactAuth.expiresMinutes": { count: number };
  "conversationCard.pactAuth.asksAccess": { business: string };
  "conversationCard.pactAuth.caution": { business: string; origin: string };
  "conversationCard.pactAuth.hintWithOrigin": { origin: string };
  "conversationCard.pactAuth.state": { state: string };
  "conversationCard.suggestedTasks.headingMany": { count: number };
  "conversationCard.suggestedTasks.dismissAria": { title: string };
  "conversation.accessProfile.permissionAccessModeAria": { profile: string };
  "conversationFlow.messageReceipt.inboundAria": { status: string };
  "conversationFlow.messageReceipt.outboundAria": { status: string };
  "personalApps.library.heroBody": { workspaceName: string };
  "personalApps.library.pinAria": { name: string };
  "personalApps.library.unpinAria": { name: string };
  "personalApps.app.version": { revision: number };
  "personalApps.app.archiveDialogTitle": { name: string };
  "personalApps.history.versionOption": { revision: number };
  "personalApps.history.versionOptionCurrent": { revision: number };
  "personalApps.author.appRevision": { appName: string; revision: number };
  "personalApps.author.templateUpdateBody": { templateName: string };
  "personalApps.author.collectionRenamed": { before: string; after: string };
  "personalApps.preview.gmailMessageFields": { actionLabel: string };
  "personalApps.interactive.renameApp": { name: string };
  "personalApps.interactive.addItem": { kind: string; name: string };
  "personalApps.interactive.changeItem": { kind: string; name: string };
  "personalApps.interactive.removeItem": { kind: string; name: string };
  "personalApps.records.summaryTotal": { label: string };
  "personalApps.records.chartTotalMetric": { label: string };
  "personalApps.records.openRecordAria": { number: number };
  "personalApps.records.pageOf": { page: number; total: number };
  "personalApps.records.sourceFile": { name: string };
  "personalApps.relations.searchAria": { field: string };
  "personalApps.reminders.notifyOnce": { timeZone: string };
  "personalApps.reminders.notificationTime": { time: string };
  "personalApps.reminders.editAria": { message: string };
  "personalApps.reminders.cancelAria": { message: string };
  "personalApps.calendar.addOn": { date: string };
  "personalApps.board.moveAria": { title: string };
  "personalApps.chart.heading": { metric: string; category: string };
  "personalApps.migration.checkedOne": { formattedCount: string };
  "personalApps.migration.checkedMany": { formattedCount: string };
  "personalApps.migration.affected": { formattedCount: string };
  "personalApps.migration.blockedOne": { formattedCount: string };
  "personalApps.migration.blockedMany": { formattedCount: string };
  "personalApps.migration.conflictedOne": { formattedCount: string };
  "personalApps.migration.conflictedMany": { formattedCount: string };
  "personalApps.migration.fieldAdded": { type: string };
  "personalApps.migration.fieldAddedRequired": { type: string };
  "personalApps.migration.renamedFrom": { label: string };
  "personalApps.migration.typeChange": { before: string; after: string };
  "personalApps.migration.defaultChange": { before: string; after: string };
  "personalApps.migration.choiceRemoved": { option: string };
  "personalApps.migration.choiceAdded": { option: string };
  "personalApps.migration.blockedOriginal": { value: string };
  "personalApps.diff.changesAria": { name: string };
  "personalApps.diff.layoutBoard": { field: string };
  "personalApps.diff.layoutCalendar": { field: string };
  "personalApps.diff.layoutChartCount": { field: string };
  "personalApps.diff.layoutChartSum": { field: string; valueField: string };
  "personalApps.diff.filterEquals": { label: string; value: string };
  "personalApps.diff.filterIsBlank": { label: string };
  "personalApps.diff.filterBeforeToday": { label: string };
  "personalApps.diff.filterOnOrAfterToday": { label: string };
  "personalApps.diff.summarySum": { field: string };
  "personalApps.gmail.checkedFolderFor": { account: string };
  "personalApps.folderImport.importFrom": { folderName: string };
  "personalApps.folderImport.fileCountOne": { count: number };
  "personalApps.folderImport.fileCountMany": { count: number };
  "personalApps.folderImport.skippedSuffix": { count: number };
  "personalApps.folderImport.selectedForExtraction": { count: number };
  "personalApps.folderImport.includeInExtractionAria": { name: string };
  "personalApps.folderImport.reviewFileAria": { name: string };
  "personalApps.folderImport.fileReviewAria": { name: string };
  "personalApps.folderImport.progressWaiting": { fileName: string; time: string };
  "personalApps.folderImport.progressExtracting": { fileName: string };
  "personalApps.folderImport.savedMany": { count: number };
  "personalApps.folderImport.markedReviewed": { name: string };
  "personalApps.attachments.count": { count: number; max: number };
  "personalApps.attachments.downloadAria": { name: string };
  "personalApps.attachments.removeAria": { name: string };
  "personalApps.attachments.removeDialogMessage": { name: string };
  "personalApps.sourceRefresh.currentSource": { name: string };
  "personalApps.sourceRefresh.updateField": { field: string };
  "personalApps.sourceRefresh.currentValue": { value: string };
  "personalApps.sourceRefresh.suggestedValue": { value: string };
  "personalApps.sourceRefresh.sourceExcerpt": { excerpt: string };
  "artifactViewer.closeTab": { name: string };
  "artifactViewer.documentMetadata": { format: string };
  "artifactViewer.spreadsheetMetadata": { format: string };
  "spreadsheetEditor.selectColumn": { column: string };
  "spreadsheetEditor.selectRow": { row: number };
  "spreadsheetEditor.resultPending": { formula: string };
  "spreadsheetEditor.noSavedResult": { formula: string };
  "spreadsheetEditor.format.custom": { code: string };
  "pdfPreview.page": { page: number };
  "documentEditor.created": { name: string };
  "inlinePreview.firstPage": { name: string };
  "inlinePreview.truncated": { count: string };
  "inlinePreview.downloadNamed": { name: string };
  "inlinePreview.loadNamed": { title: string };
  "latexPreview.compiled": { name: string };
  "latexPreview.pageOf": { page: number | string; total: number | string };
  "canvasPreview.seconds": { count: number };
  "canvasPreview.snapshot": { number: number };
  "canvasPreview.exportedFiles.one": { count: number };
  "canvasPreview.exportedFiles.many": { count: number };
  "artifactViewer.confirmClose": { name: string };
  "artifactViewer.confirmLeave": { name: string };
  "spreadsheetEditor.askingAbout": { range: string };
  "settings.browser.developerModeLocked": { state: string | number };
  "settings.profile.createdProfile": { label: string | number };
  "settings.profile.exportedProfile": { label: string | number; path: string | number };
  "settings.profile.importedProfile": { label: string | number };
  "settings.profile.switchingTo": { profileId: string | number };
  "settings.pulse.deletionPendingMessageWithCode": { errorCode: string | number };
  "settings.pulse.previewAlreadySent": { acknowledgedAt: string | number; day: string | number };
  "settings.pulse.previewCandidate": { day: string | number };
  "settings.pulse.previewIneligibleFrom": { eligibleFrom: string | number };
  "settings.pulse.previewQueued": { day: string | number };
  "settings.pulse.sendFailed": { error: string | number };
  "settings.system.tray.featuresHeading": { trayHeading: string | number };
  "settings.system.tray.featuresOpenMenuDesc": { trayLabel: string | number };
  "settings.system.tray.loadingSettings": { trayLabel: string | number };
  "settings.system.tray.startMinimizedDesc": { trayLabel: string | number };
  "settings.system.update.checked": { checked: string | number };
  "settings.system.update.checkedAgainstOrigin": { checked: string | number };
  "settings.system.update.couldNotVerify": { checked: string | number; reason: string | number };
  "settings.system.update.requiresNewer": { minimumSystemLabel: string | number };
  "settings.system.update.skippingVersion": { version: string | number };
  "settings.usageInsights.formatting.aboutAsMany": { bookName: string | number };
  "settings.usageInsights.formatting.aboutPercent": {
    bookName: string | number;
    percent: string | number;
  };
  "settings.usageInsights.formatting.timesAsMany": {
    bookName: string | number;
    rendered: string | number;
  };
  "settings.usageInsights.formatting.underOnePercent": { bookName: string | number };
  "settings.usageInsights.llm.callsValue": { count: string | number };
  "settings.usageInsights.llm.unpricedCalls": { callWord: string | number; count: string | number };
  "settings.usageInsights.overview.heatmapTitleCumulative": {
    dateKey: string | number;
    value: string | number;
  };
  "settings.usageInsights.overview.heatmapTitleDaily": {
    dateKey: string | number;
    value: string | number;
  };
  "settings.usageInsights.overview.heatmapTitleWeekly": {
    dateKey: string | number;
    raw: string | number;
    value: string | number;
  };
  "settings.usageInsights.panel.atTokPerAwu": { tokens: string | number };
  "settings.usageInsights.panel.awuComparison": {
    completed: string | number;
    neededAction: string | number;
    partial: string | number;
  };
  "settings.usageInsights.panel.awuSubtitle": { metric: string | number };
  "settings.usageInsights.panel.blocked": { count: string | number };
  "settings.usageInsights.panel.cancelled": { count: string | number };
  "settings.usageInsights.panel.completionRate": { rate: string | number };
  "settings.usageInsights.panel.errorsShort": { count: string | number };
  "settings.usageInsights.panel.hourTaskTitle": {
    count: string | number;
    hour: string | number;
    taskWord: string | number;
  };
  "settings.usageInsights.panel.interventionsTitle": {
    answers: string | number;
    approvals: string | number;
    escalations: string | number;
    followUps: string | number;
    reRuns: string | number;
  };
  "settings.usageInsights.panel.ofCreated": { total: string | number };
  "settings.usageInsights.panel.peak": { value: string | number };
  "settings.usageInsights.panel.perCompletedUnitTitle": { cost: string | number };
  "settings.usageInsights.panel.tasksForTopPersona": { count: string | number };
  "settings.usageInsights.panel.topModelsBy": { metric: string | number };
  "settings.usageInsights.panel.vsPrevPeriod": { count: string | number; days: string | number };
  "settings.usageInsights.panel.warnings": { count: string | number };
  "settings.usageInsights.sessions.openSessionTitle": { title: string | number };
  "settings.usageInsights.sessions.tokensMeta": { tokens: string | number };
  "settings.voice.connectedWithVoices": { count: string | number };
  "settings.voice.liveSession.budgetLabel": { cap: string | number; spent: string | number };
  "settings.voice.liveSession.limitsHint": {
    idleMax: string | number;
    idleMin: string | number;
    minutesMax: string | number;
    minutesMin: string | number;
    sessionMax: string | number;
    sessionMin: string | number;
  };
  "settings.voice.liveSession.modelAria": { label: string | number };
  "settings.voice.liveSession.notConnected": { provider: string | number };
  "settings.voice.liveSession.providerAria": { label: string | number };
  "settings.voice.liveSession.shortcutLabelWithKey": { shortcut: string | number };
  "settings.voice.liveSession.statusInApp": { app: string | number; phase: string | number };
  "settings.voice.liveSession.statusSession": { phase: string | number };
  "settings.voice.liveSession.stillMsDescription": { max: string | number; min: string | number };
  "settings.voice.microphone.notConnected": { name: string | number };
  "settings.voice.pushToTalkHint": { key: string | number };
  "settings.voice.speechRateLabel": { rate: string | number };
  "settings.voice.vocabularyDescription": { maxEntries: string | number };
  "settings.voice.volumeLabel": { volume: string | number };
  "settings.general.noModelsReturned": { name: string | number };
  "settings.general.loadModelsForFailed": { name: string | number };
  "settings.general.customSelectModelFor": { name: string | number };
  "settings.general.moaAdvisorNumbered": { index: string | number };
  "settings.general.hfAgentsInstalled": { version: string | number };
  "settings.general.serverRunningOn8080WithModel": { model: string | number };
  "settings.general.serverRunningWithModel": { model: string | number };
  "settings.general.downloadingFile": { file: string | number };
  "settings.general.routingFailoverIntro": { provider: string | number };
  "settings.general.routingBackupProviderNumbered": { index: string | number };
  "settings.general.routingNoBackups": { provider: string | number };
  "settings.models.access.noProvidersMatch": { query: string };
  "settings.models.access.moreProviders.one": { count: number };
  "settings.models.access.moreProviders.many": { count: number };
  "settings.ai.builtinTools.toolPriorityLabel": { name: string };
  "settings.ai.builtinTools.enableTool": { name: string };
  "settings.ai.builtinTools.showTools": { name: string };
  "settings.ai.builtinTools.hideTools": { name: string };
  "settings.ai.builtinTools.alwaysAllowed.removeAria": { name: string };
  "settings.chronicle.frames.one": { count: number };
  "settings.chronicle.frames.many": { count: number };
  "settings.chronicle.seconds.one": { count: number };
  "settings.chronicle.seconds.many": { count: number };
  "settings.chronicle.minutes.one": { count: number };
  "settings.chronicle.minutes.many": { count: number };
  "settings.chronicle.captureAgainAria": { name: string };
  "settings.chronicle.timelineWindow.one": { count: number };
  "settings.chronicle.timelineWindow.many": { count: number };
  "settings.chronicle.screenWithAppAria": { name: string };
  "settings.chronicle.neverCaptureTitle": { name: string };
  "settings.chronicle.dontCapture": { name: string };
  "settings.chronicle.deleteFrameAria": { time: string };
  "settings.computerUse.approvalTitleWithApp": { name: string };
  "settings.computerUse.needsYou": { agentName: string };
  "settings.computerUse.takeOverTitle": { agentName: string };
  "settings.computerUse.showWhat": { agentName: string };
  "settings.computerUse.cardAria": { agentName: string };
  "settings.computerUse.liveView": { where: string };
  "settings.security.adminPolicies.lastUpdated": { value: string };
  "settings.security.agentSecurity.hookCompleted": { verb: string; agentId: string };
  "settings.security.agentSecurity.scanCompleted.one": { count: number };
  "settings.security.agentSecurity.scanCompleted.many": { count: number };
  "settings.security.agentSecurity.recentDiagnostics": { count: number };
  "settings.security.contextPolicy.howUsersAuthorized": { context: string };
  "settings.security.controlPlane.clientsSummary": { authenticated: number; pending: number };
  "settings.security.controlPlane.reconnecting": { attempt: number };
  "settings.security.controlPlane.errorWithMessage": { message: string };
  "settings.webAccess.connectedClients": { count: number };
  "settings.webAccess.startedAt": { time: string };
  "settings.webAccess.browsersSignedIn.one": { count: number };
  "settings.webAccess.browsersSignedIn.many": { count: number };
  "settings.webAccess.signInLinkCopiedNotice": { seconds: number };
  "settings.webAccess.signedOutBrowsers.one": { count: number };
  "settings.webAccess.signedOutBrowsers.many": { count: number };
  "settings.webAccess.client.loadedEvents": { count: number };
  "settings.webAccess.client.tasksHeading": { count: number };
  "settings.webAccess.client.taskEventsHeading": { count: number };
  "settings.webAccess.client.requestFailed": { status: number; path: string };
  "settings.security.guardrail.tokenBudgetHint": { defaultValue: string };
  "settings.security.guardrail.iterationLimitHint": { defaultValue: string };
  "settings.security.guardrail.continuationDefaults": {
    maxWindows: string;
    minScore: string;
    lifetimeCap: string;
  };
  "settings.security.guardrail.morePatterns": { count: number };
  "settings.security.guardrail.webSearchDefaultsHint": { perTask: string; perStep: string };
  "settings.security.hooks.selectedRuleSuffix": { path: string };
  "settings.security.hooks.ruleUnavailable": { hookId: string };
  "settings.security.hooks.webhooksEnabledWatcherFailed": { error: string };
  "settings.security.hooks.newTokenAlert": { token: string };
  "settings.security.hooks.gmailWatcherRunning": { account: string };
  "settings.security.pact.connectedPermissions": { active: number; pending: number };
  "settings.security.pact.disconnectConfirm": { name: string };
  "settings.security.passwordManagers.cliInstalled": { name: string };
  "settings.security.passwordManagers.cliNotFound": { name: string };
  "settings.security.passwordManagers.testSuccess": { length: number; source: string };
  "settings.security.permission.couldNotSave": { error: string };
  "settings.security.permission.scopeTool": { toolName: string };
  "settings.security.permission.scopeDomain": { domain: string };
  "settings.security.permission.scopeDomainTool": { domain: string; toolName: string };
  "settings.security.permission.scopeDomainPrefix": { domain: string; toolPrefix: string };
  "settings.security.permission.scopePath": { path: string };
  "settings.security.permission.scopePathTool": { path: string; toolName: string };
  "settings.security.permission.scopeCommandPrefix": { prefix: string };
  "settings.security.permission.scopeMcpServer": { serverName: string };
  "settings.security.permission.updateApprovalFailed": { error: string };
  "settings.security.permission.profileLabelAria": { profileId: string };
  "settings.security.permission.profileDescriptionAria": { profileId: string };
  "settings.security.permission.profileRootsAria": { profileId: string };
  "settings.security.permission.profileFilesystemRulesAria": { profileId: string };
  "settings.security.permission.profileDomainRulesAria": { profileId: string };
  "settings.security.permission.ruleViaSource": { effect: string; source: string };
  "settings.security.permission.workspaceRuleManifestFailed": { error: string };
  "settings.security.permission.ruleViaWorkspace": { effect: string };
  "settings.security.spaceSandbox.useSpaceFor": { workspaceName: string };
  "settings.channels.agentmail.connectionSummary": { pods: string; inboxes: string };
  "settings.channels.agentmail.connectionFailedDetail": { error: string };
  "settings.channels.agentmail.confirmDeleteInbox": { name: string };
  "settings.channels.agentmail.confirmDeleteDomain": { name: string };
  "settings.channels.bluebubbles.connectedTo": { botUsername: string };
  "settings.channels.email.oauthError": { error: string };
  "settings.channels.feishu.connectedAs": { name: string };
  "settings.channels.googlechat.connectedAs": { botUsername: string };
  "settings.channels.matrix.connectedAs": { botUsername: string };
  "settings.channels.teamsMeeting.lastSyncLine": {
    lastSync: string;
    nextSync: string;
    saved: number;
  };
  "settings.channels.teamsMeeting.pendingJobs": { waiting: number };
  "settings.channels.teamsMeeting.failedJobs.one": { count: number };
  "settings.channels.teamsMeeting.failedJobs.many": { count: number };
  "settings.channels.teamsMeeting.notificationUrlHint": { port: string };
  "settings.channels.teamsMeeting.subscriptionActive": {
    expiresAt: string;
    lastNotification: string;
  };
  "settings.channels.teamsMeeting.artifactTurns.one": { turns: number };
  "settings.channels.teamsMeeting.artifactTurns.many": { turns: number };
  "settings.channels.teamsMeeting.recordingSaved": { index: number };
  "settings.channels.teamsMeeting.downloadRecording": { index: number };
  "settings.channels.teams.connectedAs": { botUsername: string };
  "settings.channels.webhook.loadingSettings": { title: string };
  "settings.channels.webhook.channelHeading": { title: string };
  "settings.channels.webhook.addChannel": { title: string };
  "settings.channels.webhook.connectedAs": { username: string };
  "settings.channels.webhook.confirmRemove": { title: string };
  "settings.channels.webhook.rejectedWebhooks.one": { count: number; time: string; reason: string };
  "settings.channels.webhook.rejectedWebhooks.many": {
    count: number;
    time: string;
    reason: string;
  };
  "settings.channels.webhook.pendingInbound.one": { count: number };
  "settings.channels.webhook.pendingInbound.many": { count: number };
  "settings.channels.webhook.retrying": { count: number; error: string };
  "settings.channels.webhook.deliveryStateTo": { state: string; chatId: string };
  "settings.channels.webhook.errorDetail": { code: string };
  "settings.channels.wecom.connectedAs": { name: string };
  "settings.channels.common.connectHeading": { channel: string };
  "settings.channels.common.connectedAs": { username: string };
  "settings.channels.telegram.connectedAs": { username: string };
  "settings.channels.bluebubbles.connectedToChecked": { username: string };
  "settings.channels.slack.confirmRemove": { name: string };
  "settings.connectors.installFailed": { message: string; name: string };
  "settings.connectors.installConnectorFailed": { message: string };
  "settings.connectors.addConnectorFailed": { message: string };
  "settings.connectors.components.installFailed": { message: string; name: string };
  "settings.connectors.components.installConnectorFailed": { message: string };
  "settings.connectors.components.addConnectorFailed": { message: string };
  "settings.connectors.components.profile.toolsAvailableOne": { count: number };
  "settings.connectors.components.profile.toolsAvailableMany": { count: number };
  "settings.connectors.components.modal.configurationAria": { serverName: string };
  "settings.connectors.components.modal.configurationHeading": { serverName: string };
  "settings.connectors.components.modal.setupAria": { serverName: string };
  "settings.connectors.components.modal.setupHeading": { serverName: string };
  "settings.connectors.components.modal.authorizeNamed": { name: string };
  "settings.connectors.components.modal.saveNamedCredentials": { name: string };
  "settings.mcp.editServerHeading": { name: string };
  "settings.mcp.discoveryFailed": { message: string };
  "settings.mcp.redirectUriHint": { protocol: string };
  "settings.mcp.toolsAvailable": { count: number };
  "settings.mcp.toolsAvailableMany": { count: number };
  "settings.mcp.updateAvailableTitle": { current: string; latest: string };
  "settings.mcp.updateTo": { version: string };
  "settings.mcp.updateFromToTitle": { current: string; latest: string };
  "settings.mcp.testSucceeded": { count: number };
  "settings.mcp.testFailed": { error: string };
  "settings.mcp.registryBrowser.clearTagFilter": { tag: string };
  "settings.mcp.registryBrowser.byAuthor": { author: string };
  "settings.mcp.registryBrowser.toolOne": { count: number };
  "settings.mcp.registryBrowser.toolsMany": { count: number };
  "settings.mcp.registryBrowser.openHomepage": { name: string };
  "settings.mcp.registryBrowser.envDefault": { value: string };
  "settings.mcp.registryBrowser.availableTools": { count: number };
  "settings.mcp.registryBrowser.installFailed": { message: string; name: string };
  "settings.mcp.registryBrowser.prepareFailed": { message: string; name: string };
  "settings.mcp.allowedToolsCount": { count: number };
  "settings.mcp.toolNamePrefixHint": { prefix: string };
  "settings.mcp.toolsFrom": { name: string };
  "settings.mcp.askedAgain": { count: number; name: string };
  "settings.mcp.toolsList.summary": { offered: number; total: number };
  "settings.mcp.toolsList.offerTool": { toolName: string };
  "settings.mcp.rulesField.label": { serverName: string };
  "settings.mcp.rateLimitedRetrySeconds": { seconds: number };
  "settings.mcp.failedToAddServer": { message: string };
  "settings.mcp.failedToSaveServer": { message: string };
  "settings.mcp.failedToUpdateServer": { message: string };
  "settings.mcp.failedToSaveSettings": { message: string };
  "settings.mcp.failedToCheckUpdates": { message: string };
  "settings.mcp.failedToAddTunnel": { message: string };
  "settings.mcp.failedToStartTunnel": { message: string };
  "settings.mcp.failedToStopTunnel": { message: string };
  "settings.mcp.failedToRemoveTunnel": { message: string };
  "settings.mcp.failedToRemoveServer": { message: string };
  "settings.mcp.launchPlan.installIntro": { name: string };
  "settings.mcp.launchPlan.updateIntro": { name: string };
  "settings.mcp.launchPlan.expiresHint": { time: string };
  "settings.extensions.extensionEnabled": { name: string };
  "settings.extensions.extensionDisabled": { name: string };
  "settings.extensions.extensionReloaded": { name: string };
  "settings.extensions.tunnelStarted": { url: string };
  "settings.storage.common.statusConnectedTo": { name: string };
  "settings.storage.common.connectedAs": { name: string };
  "settings.storage.box.boxConnectedMcpFailed": { error: string };
  "settings.storage.googleWorkspace.addAccount": { mode: string };
  "settings.storage.googleWorkspace.connectMode": { mode: string };
  "settings.storage.googleWorkspace.ensureOAuthClientMessage": { action: string };
  "settings.storage.googleWorkspace.connectAction": { mode: string };
  "settings.storage.googleWorkspace.copyAuthLinkAction": { mode: string };
  "settings.storage.googleWorkspace.oauthFailed": { mode: string };
  "settings.storage.memoryHub.pendingBadgeAriaLabel": { count: number };
  "settings.storage.memoryHub.botOwnMemoryHint": { botName: string };
  "settings.storage.memoryHub.botContextHint": { botName: string };
  "settings.storage.panel.usedFree": { free: string };
  "settings.storage.panel.categoryBarAria": { label: string; size: string };
  "settings.storage.panel.chronicleHint": { hint: string };
  "settings.storage.panel.clearCacheDone": { freed: string };
  "settings.storage.panel.backupsOne": { count: number };
  "settings.storage.panel.backupsMany": { count: number };
  "settings.storage.panel.moveToTrashAria": { name: string };
  "settings.storage.panel.trashConfirmOne": { name: string; onlyCopyNote: string; size: string };
  "settings.storage.panel.trashConfirmMany": {
    count: number;
    onlyCopyNote: string;
    size: string;
  };
  "settings.storage.panel.onlyCopyOne": { name: string };
  "settings.storage.panel.onlyCopyMany": { count: number };
  "settings.storage.panel.trashFailed": { count: number; names: string };
  "settings.storage.panel.trashMovedMany": { count: number };
  "settings.storage.panel.cleanup.afterDays": { days: number };
  "settings.storage.panel.cleanup.previewArchivesOne": { count: number };
  "settings.storage.panel.cleanup.previewArchivesMany": { count: number };
  "settings.storage.panel.cleanup.previewDeletesOne": { count: number };
  "settings.storage.panel.cleanup.previewDeletesMany": { count: number };
  "settings.storage.panel.cleanup.resultArchivedOne": { count: number };
  "settings.storage.panel.cleanup.resultArchivedMany": { count: number };
  "settings.storage.panel.cleanup.resultDeletedOne": { count: number };
  "settings.storage.panel.cleanup.resultDeletedMany": { count: number };
  "settings.storage.panel.preview": { text: string };
  "settings.storage.panel.done": { text: string };
  "settings.personality.identity.milestoneProgress": { completed: number; nextMilestone: number };
  "settings.personality.traits.appliedToast": { name: string };
  "settings.personality.advanced.previewError": { detail: string };
  "settings.personality.advanced.exportError": { detail: string };
  "settings.personality.advanced.importError": { detail: string };
  "taste.referencesCountMin": { count: number; min: number };
  "taste.referencesCountSaved": { count: number };
  "taste.referencesHint": { min: number };
  "taste.noteAria": { label: string };
  "taste.removeAria": { label: string };
  "settings.extensions.addTools.channels.defaultDescription": { name: string };
  "settings.extensions.addTools.source.skillSource": { source: string };
  "settings.extensions.addTools.state.mcpStatusWorkflowUnknown": { status: string };
  "settings.extensions.addTools.detail.recommendedConnectors": { names: string };
  "settings.extensions.addTools.detail.listedSkills": { count: number };
  "settings.extensions.addTools.detail.installMethod": { method: string };
  "settings.extensions.addTools.missingRequirements": { items: string };
  "settings.extensions.addTools.noticesSuffix": { notices: string };
  "settings.extensions.addTools.results.showingMatches": { count: number };
  "settings.extensions.packs.error.uninstallPack": { name: string };
  "settings.extensions.packs.detail.updateAvailableVersion": { version: string };
  "settings.extensions.packs.detail.viewConnectorAvailability": { name: string };
  "settings.extensions.packs.detail.setUpConnector": { name: string };
  "settings.extensions.packs.uninstallDialog.title": { name: string };
  "settings.extensions.pluginStore.card.byAuthor": { author: string };
  "settings.extensions.pluginStore.card.skillCount.one": { count: number };
  "settings.extensions.pluginStore.card.skillCount.many": { count: number };
  "settings.extensions.pluginStore.card.agentCount.one": { count: number };
  "settings.extensions.pluginStore.card.agentCount.many": { count: number };
  "settings.extensions.pluginStore.pagination.pageOf": { page: number; pageCount: number };
  "settings.extensions.pluginStore.result.installedNamed": { name: string };
  "settings.extensions.pluginStore.result.createdAt": { path: string };
  "settings.extensions.skillHub.confirmUninstall": { skillId: string };
  "settings.extensions.skillHub.stats.downloads": { count: string };
  "settings.extensions.skillHub.stats.currentInstalls": { count: string };
  "settings.extensions.skillHub.stats.allTimeInstalls": { count: string };
  "settings.extensions.skillHub.installed.missingBinaries": { items: string };
  "settings.extensions.skillHub.installed.missingEnv": { items: string };
  "settings.extensions.skillHub.status.staleCopy.one": { names: string };
  "settings.extensions.skillHub.status.staleCopy.many": { count: number; names: string };
  "agentImport.importAriaLabel": { label: string };
  "agentImport.notImportedSummary": { count: number };
  "agentImport.importButton.one": { count: number };
  "agentImport.importButton.many": { count: number };
  "agentImport.resultSummary": { imported: number; source: string };
  "agentImport.resultSummaryWithFailed": { imported: number; source: string; failed: number };
  "agentImport.reason.noProviderKey": { provider: string };
  "agentImport.reason.channelExists": { channel: string };
  "agentImport.reason.writtenCount": { count: number };
  "agentImport.reason.writtenOfTotal": { written: number; total: number; skipped: string };
  "agentImport.reason.inboxNotes": { count: number };
  "settings.queue.watchdog.description": { minutes: number };
  "settings.queue.watchdog.watchRunningHint": { after: number; stall: number };
  "settings.briefing.generatedAt": { date: string };
  "settings.automationStudio.subconscious.triggeredByHeartbeat": { mode: string };
  "settings.automationStudio.subconscious.activeRunsCount": { count: number };
  "settings.automationStudio.subconscious.reflectionAt": { time: string };
  "settings.automationStudio.subconscious.weeklyTasks.one": { count: number };
  "settings.automationStudio.subconscious.weeklyTasks.many": { count: number };
  "settings.automationStudio.subconscious.weeklySuggestions.one": { count: number };
  "settings.automationStudio.subconscious.weeklySuggestions.many": { count: number };
  "settings.automationStudio.subconscious.runCompletedMessage": { id: string; stage: string };
  "settings.automationStudio.subconscious.refreshMessage.one": {
    targets: number;
    evidence: number;
  };
  "settings.automationStudio.subconscious.refreshMessage.many": {
    targets: number;
    evidence: number;
  };
  "settings.automationStudio.subconscious.resetMessage.one": { count: number };
  "settings.automationStudio.subconscious.resetMessage.many": { count: number };
  "settings.automationStudio.subconscious.targetMeta": {
    kind: string;
    persistence: string;
    backlog: number;
    outcome: string;
  };
  "settings.automationStudio.subconscious.detailMeta": {
    kind: string;
    persistence: string;
    health: string;
    lastRun: string;
    outcome: string;
  };
  "settings.automationStudio.subconscious.confidenceLine": {
    confidence: string;
    freshness: string;
    dispatch: string;
  };
  "settings.automationStudio.suggestions.confidence": { pct: number };
  "settings.automationStudio.suggestions.time.minutesAgo": { count: number };
  "settings.automationStudio.suggestions.time.hoursAgo": { count: number };
  "settings.automationStudio.suggestions.time.daysAgo": { count: number };
  "settings.memory.common.undoneAt": { when: string };
  "settings.memory.relative.minutesAgo": { count: number };
  "settings.memory.relative.hoursAgo": { count: number };
  "settings.memory.relative.daysAgo": { count: number };
  "settings.memory.knowledge.flow.clearConfirmShown": { count: number };
  "settings.memory.knowledge.flow.clearedOne": { count: number };
  "settings.memory.knowledge.flow.clearedMany": { count: number };
  "settings.memory.knowledge.footerFolder": { folderCount: number; items: number; total: number };
  "settings.memory.knowledge.footerItems": { items: number; total: number };
  "settings.memory.knowledge.seenTimesOne": { count: number };
  "settings.memory.knowledge.seenTimesMany": { count: number };
  "settings.memory.knowledge.mergedFrom": { count: number };
  "settings.memory.knowledge.confidence": { percent: string };
  "settings.memory.knowledge.lastUsed": { when: string };
  "settings.memory.knowledge.botSource": { name: string };
  "settings.memory.knowledge.recorded": { date: string };
  "settings.memory.folder.added": { date: string };
  "settings.memory.dreams.changeForReviewOne": { count: number };
  "settings.memory.dreams.changeForReviewMany": { count: number };
  "settings.memory.dreams.changeAppliedOne": { count: number };
  "settings.memory.dreams.changeAppliedMany": { count: number };
  "settings.memory.dreams.cannotBeUndone": { note: string };
  "settings.memory.dreams.scheduleHint": { budget: string };
  "settings.memory.dreams.scheduleHintUsed": { budget: string; used: string };
  "settings.memory.dreams.outcome.failed": { error: string };
  "settings.memory.dreams.outcome.applied": { count: number };
  "settings.memory.dreams.outcome.waiting": { count: number };
  "settings.memory.dreams.lastDream": { when: string; outcome: string };
  "settings.memory.dreams.nowFinishedOne": { review: number };
  "settings.memory.dreams.nowFinishedMany": { applied: number; review: number };
  "settings.memory.dreams.nowFailed": { error: string };
  "settings.memory.dreams.nowNoneRan": { reason: string };
  "settings.memory.sources.archiveHint": { private: number };
  "settings.memory.sources.importsCount": { archiveRows: number; facts: number };
  "settings.memory.sources.chronicleCount": { state: string; count: number };
  "settings.memory.sources.knowledgeGraphCount": {
    entities: number;
    edges: number;
    observations: number;
  };
  "settings.memory.sourcesLists.importedFrom": { source: string };
  "settings.memory.sourcesLists.importedHint": { conversations: string; tokens: string };
  "settings.memory.sourcesLists.itemMeta": { date: string; tokens: number };
  "settings.memory.chatgpt.useCurrentModelWith": { model: string };
  "settings.memory.chatgpt.providerModels": { provider: string };
  "settings.memory.chatgpt.exactModelId": { provider: string };
  "settings.memory.chatgpt.processing": { title: string };
  "settings.memory.chatgpt.conversationsHadIssues": { count: number };
  "settings.memory.chatgpt.andMore": { count: number };
  "settings.memory.chatgpt.createdBeforeCancel": { count: number };
  "settings.memory.chatgpt.createdBeforeError": { count: number };
  "settings.memory.promptImport.incomplete": { provider: string };
  // Memory Hub (lote 26B): state, settings, repository, kit and conversation receipt.
  "settings.memory.scope.workspaceNamed": { name: string };
  "settings.memory.loadFailed": { what: string };
  "settings.memory.health.threshold.atMost": { value: string };
  "settings.memory.health.threshold.atLeast": { value: string };
  "settings.memory.health.needsAttention.one": { count: number };
  "settings.memory.health.needsAttention.many": { count: number };
  "settings.memory.health.checkedAt": { when: string };
  "settings.memory.awareness.ttlAria": { source: string };
  "settings.memory.awareness.toggleAria": { source: string; label: string };
  "settings.memory.awareness.beliefMeta": {
    type: string;
    confidence: string;
    source: string;
  };
  "settings.memory.inspector.backfillStatus": {
    processed: number;
    total: number;
    failed: number;
    pending: number;
  };
  "settings.memory.inspector.resultMeta": {
    source: string;
    type: string;
    date: string;
    tokens: number;
  };
  "settings.memory.inspector.detailMeta": { origin: string; type: string; date: string };
  "settings.memory.inspector.timelineMeta": { date: string; source: string };
  "settings.memory.wakeUp.tokensUsed": { count: number };
  "settings.memory.wakeUp.excludedFragments.one": { count: number };
  "settings.memory.wakeUp.excludedFragments.many": { count: number };
  "settings.memory.retention.days": { count: number };
  "settings.memory.compression.costNotice": { budget: string };
  "settings.memory.workspace.clearErrors": { errors: string };
  "settings.memory.settingsTab.compressionUsed24h": { tokens: string };
  "settings.memory.settingsTab.browserPending": { features: string };
  "settings.memory.gameBrief.stillBlank": { list: string };
  "settings.memory.gameBrief.coreLoopBadge": { filled: number };
  "settings.memory.repo.status.notReadyWithProblem": { problem: string };
  "settings.memory.repo.status.lastChange": { when: string };
  "settings.memory.repo.status.lastWriteFailed": { error: string };
  "settings.memory.repo.teamSummary.one": { names: string };
  "settings.memory.repo.teamSummary.many": { count: number; names: string };
  "settings.memory.repo.import.nothing.withFolder": { folder: string; reason: string };
  "settings.memory.repo.import.nothing.withoutFolder": { reason: string };
  "settings.memory.repo.import.duplicateLeftOut.many": { count: number };
  "settings.memory.repo.import.skipped": { count: number };
  "settings.memory.repo.import.done.one.withFolder": { folder: string; extra: string };
  "settings.memory.repo.import.done.one.withoutFolder": { extra: string };
  "settings.memory.repo.import.done.many.withFolder": {
    count: number;
    folder: string;
    extra: string;
  };
  "settings.memory.repo.import.done.many.withoutFolder": { count: number; extra: string };
  "settings.memory.repo.inbox.many": { count: number };
  "settings.memory.sync.pausedConflict": { conflict: string };
  "settings.memory.sync.withRemote": { remote: string };
  "settings.memory.sync.lastPull": { when: string };
  "settings.memory.sync.lastPush": { when: string };
  "settings.memory.sync.toPush": { count: number };
  "settings.memory.sync.toPull": { count: number };
  "settings.memory.sync.lastError": { error: string };
  "settings.memory.sync.paused": { conflict: string };
  "settings.memory.sync.failedWithError": { error: string };
  "settings.memory.team.manyWorkspaces": { count: number };
  "settings.memory.team.notRead": { problem: string };
  "settings.memory.team.updateFailed": { error: string };
  "settings.memory.team.updated": { when: string };
  "settings.memory.team.draft.maxRepos": { max: number };
  "settings.memory.team.removeAria": { name: string };
  "settings.memory.team.fullHint": { max: number };
  "settings.memory.team.added": { name: string };
  "settings.memory.team.removed": { name: string };
  "settings.memory.kit.missingCount": { count: number };
  "settings.memory.kit.lintErrors.many": { count: number };
  "settings.memory.kit.warnings.many": { count: number };
  "settings.memory.kit.staleCount": { count: number };
  "settings.memory.kit.bootstrapSeeded": { when: string };
  "settings.memory.kit.updated": { when: string };
  "settings.memory.kit.revisions.many": { count: number };
  "settings.memory.kit.fileErrors.many": { count: number };
  "settings.memory.kit.fileWarnings.many": { count: number };
  "settings.memory.kit.openFile": { file: string };
  "conversation.memoryUsed.repoWhy.user": { path: string };
  "conversation.memoryUsed.repoWhy.agent": { path: string };
  "conversation.memoryUsed.why.fromSession": { title: string };
  "conversation.memoryUsed.why.confirmedTimes": { count: number };
  "conversation.memoryUsed.entry.kitRead": { file: string };
  "conversation.memoryUsed.entry.repoUnavailable": { ref: string };
  "conversation.memoryUsed.entry.repoRefLine": { path: string; line: string };
  "conversation.memoryUsed.view.toggle": { count: number };
  "conversation.memoryUsed.view.openFile": { file: string };
  "settings.connectors.identity.matchPercent": { percent: number };
  "settings.connectors.identity.linkedTo": { name: string };
  "settings.connectors.identity.confidence": { percent: number };
  "settings.secrets.addedLastUsed": { added: string; lastUsed: string };
  "settings.secrets.sitesAria": { name: string };
  "settings.traces.runNumber": { number: number };
  "settings.traces.sessions.many": { count: number };
  "settings.traces.runCount.many": { count: number };
  "settings.traces.minutesAgo": { count: number };
  "settings.traces.hoursAgo": { count: number };
  "settings.traces.daysAgo": { count: number };
  "settings.traces.runtimeSeconds": { count: number };
  "settings.traces.runtimeMinutes": { minutes: number; seconds: string };
  "settings.traces.messageFrom": { actor: string };
  "settings.memory.workspace.clearSessionConfirm": { title: string };
  "settings.memory.workspace.clearWorkspaceConfirm": { count: number; sessions: string };
  "conversation.accessProfile.buttonAria": { label: string };
  "conversation.accessProfile.buttonTitleWithNotice": { label: string; notice: string };
}

export type CatalogParamKey = keyof CatalogParams & CatalogKey;

// Compile-time guard: every declared parameter key must exist in the English catalog.
type AssertParamKeysExist = keyof CatalogParams extends CatalogKey ? true : never;
const assertParamKeysExist: AssertParamKeysExist = true;
void assertParamKeysExist;

/** Rich-text keys whose `{param}` markers are rendered by the component, not by `t()`. */
export const RICH_TEXT_KEYS = [
  "settings.appearance.developerDesktop",
  "conversationPanel.saveSkill.saved",
  "browserWorkbench.signIn.message",
  "browserWorkbench.import.ready",
  "settings.lifecycleHooks.noHooksFile",
  "scheduling.preview.cronHint",
  "scheduling.preview.invalidCronHint",
  "conversationCard.pactAuth.checkCode",
  "canvasPreview.snapshotHint",
  "settings.browser.loopbackPluginDescription",
  "settings.browser.camofoxCookieStorageDescription",
  "settings.browser.declaredOriginDescription",
  "settings.browser.declaredDirectoryDescription",
  "settings.general.piUnifiedApiIntro",
  "settings.general.hfDetectDescription",
  "settings.general.llamaCppServerDescription",
  "settings.general.mlxServerDescription",
  "settings.channels.email.checklistPermissions",
  "settings.channels.common.goToPortal",
  "settings.channels.imessage.openDiskSettings",
  "settings.channels.imessage.enableDiskAccess",
  "settings.channels.agentmail.inboxesDescription",
  "settings.channels.twilioSms.consoleHint",
  "settings.channels.whatsappCloud.description",
  "settings.channels.whatsappCloud.endpointHint",
  "settings.extensions.manifestHint",
  "settings.personality.memory.description",
  "settings.webAccess.fullAppHint",
  "settings.webAccess.cliHint",
  "settings.webAccess.publicOriginHint",
  "settings.webAccess.pairingCodeStatus",
  "settings.memory.chatgpt.step1Body",
  "settings.memory.chatgpt.step2Body",
  "settings.memory.chatgpt.step4Body",
  "settings.memory.health.intro",
  "settings.memory.settingsTab.contextPackHint",
  "settings.memory.gameBrief.readHint",
  "settings.memory.repo.folderHint",
  "settings.memory.kit.workspaceKitHint",
  "settings.connectors.worktree.recipeDescription",
] as const;

/** Single-string keys that take no parameters (includes list-item and rich-text keys). */
export type CatalogStringKey = Exclude<CatalogKey, CatalogParamKey>;

/** Fully typed translator bound to one language. */
export interface Translator {
  (key: CatalogListPrefix): string[];
  (key: CatalogStringKey): string;
  <K extends CatalogParamKey>(key: K, params: CatalogParams[K]): string;
}

/**
 * Inserts named parameters into a template literally. A function replacer is used so `$`
 * sequences and braces inside a value are never re-interpreted. Throws when the template
 * references a parameter that was not provided, so a wiring error surfaces instead of
 * leaking a raw `{param}` into the UI.
 */
export function interpolate(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (_match, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) {
      throw new Error(`Missing interpolation param "${name}" for template "${template}"`);
    }
    return String(params[name]);
  });
}

/** Reads an ordered list back from its `"<prefix>.<n>"` keys in numeric order. */
export function translateList(language: SupportedLanguage, prefix: CatalogListPrefix): string[] {
  const catalog = getCatalog(language);
  const head = `${prefix}.`;
  const items: { index: number; value: string }[] = [];
  for (const key of Object.keys(catalog)) {
    if (!key.startsWith(head)) continue;
    const suffix = key.slice(head.length);
    if (!/^\d+$/.test(suffix)) continue;
    items.push({ index: Number(suffix), value: catalog[key] });
  }
  items.sort((a, b) => a.index - b.index);
  return items.map((item) => item.value);
}

function resolve(
  language: SupportedLanguage,
  key: string,
  params?: Record<string, string | number>,
): string | string[] {
  if (isListPrefix(key)) return translateList(language, key);
  const template = getCatalog(language)[key];
  if (template === undefined) {
    throw new Error(`Unknown catalog key "${key}" for language "${language}"`);
  }
  return params === undefined ? template : interpolate(template, params);
}

export function createTranslator(language: SupportedLanguage): Translator {
  return ((key: string, params?: Record<string, string | number>) =>
    resolve(language, key, params)) as Translator;
}

/** Typed translation for code outside React. Pass the language explicitly. */
export function translate(language: SupportedLanguage, key: CatalogListPrefix): string[];
export function translate(language: SupportedLanguage, key: CatalogStringKey): string;
export function translate<K extends CatalogParamKey>(
  language: SupportedLanguage,
  key: K,
  params: CatalogParams[K],
): string;
export function translate(
  language: SupportedLanguage,
  key: string,
  params?: Record<string, string | number>,
): string | string[] {
  return resolve(language, key, params);
}

/** Acknowledgement line for the onboarding model picker, with the generic fallback. */
export function llmSelectedLine(language: SupportedLanguage, provider: string): string {
  const catalog = getCatalog(language);
  return (
    catalog[`onboarding.script.llmSelected.${provider}`] ??
    catalog["onboarding.script.llmSelectedFallback"]
  );
}

/**
 * A stored reference to a catalog entry: the flat key plus its named params. Flow hooks
 * keep a `CatalogRef` and re-resolve it against the current language when the language
 * changes, so a previously shown line is re-read in the new language. Variant selection
 * (which key) happens when the ref is built and depends only on stable data, never on the
 * language.
 */
export interface CatalogRef {
  key: CatalogKey;
  params?: Record<string, string | number>;
}

/** Resolves a stored ref against a language. Throws on an unknown key (a compile error). */
export function resolveRef(language: SupportedLanguage, ref: CatalogRef): string {
  const template = getCatalog(language)[ref.key];
  if (template === undefined) {
    throw new Error(`Unknown catalog key "${ref.key}" for language "${language}"`);
  }
  return ref.params ? interpolate(template, ref.params) : template;
}

export function confirmNameRef(name: string): CatalogRef {
  return name
    ? { key: "onboarding.script.confirmName", params: { name } }
    : { key: "onboarding.script.confirmNameFallback" };
}

export function recapIntroRef(name: string): CatalogRef {
  return name
    ? { key: "onboarding.script.recapIntro", params: { name } }
    : { key: "onboarding.script.recapIntroFallback" };
}

export function completionRef(name: string): CatalogRef {
  return name
    ? { key: "onboarding.script.completion", params: { name } }
    : { key: "onboarding.script.completionFallback" };
}

export function finalTryPromptRef(name: string): CatalogRef {
  return { key: "onboarding.script.finalTryPrompt", params: { name: name || "CoWork" } };
}

// The list conjunction lives in each language's template; only the language-independent
// ", " join of all but the last name is formed here, so re-resolution stays correct.
export function importOfferRef(names: readonly string[]): CatalogRef {
  if (names.length === 0) return { key: "onboarding.script.importOfferEmpty" };
  if (names.length === 1) {
    return { key: "onboarding.script.importOfferOne", params: { name: names[0] } };
  }
  return {
    key: "onboarding.script.importOfferMany",
    params: { allButLast: names.slice(0, -1).join(", "), last: names[names.length - 1] },
  };
}

/**
 * Localized assistant-traits summary for the recap, selecting the variant key by label
 * count (0/1/2/many). The list conjunction and punctuation live in each language's
 * templates; only the language-independent ", " join of all but the last label is formed
 * here.
 */
export function assistantTraitsSummaryText(
  language: SupportedLanguage,
  labels: readonly string[],
): string {
  if (labels.length === 0) {
    return translate(language, "onboarding.recap.assistantTraitsSummaryEmpty");
  }
  if (labels.length === 1) {
    return translate(language, "onboarding.recap.assistantTraitsSummaryOne", {
      label: labels[0],
    });
  }
  if (labels.length === 2) {
    return translate(language, "onboarding.recap.assistantTraitsSummaryTwo", {
      first: labels[0],
      second: labels[1],
    });
  }
  return translate(language, "onboarding.recap.assistantTraitsSummaryMany", {
    allButLast: labels.slice(0, -1).join(", "),
    last: labels[labels.length - 1],
  });
}

/** Headings of the Appearance panel, used as Settings search terms for that tab. */
export function appearanceSectionLabels(language: SupportedLanguage): string[] {
  return [
    translate(language, "settings.appearance.setupWizardHeading"),
    translate(language, "settings.appearance.composerHeading"),
    translate(language, "settings.appearance.visualStyleHeading"),
    translate(language, "settings.appearance.densityHeading"),
    translate(language, "settings.appearance.commandOutputHeading"),
    translate(language, "settings.appearance.colorModeHeading"),
    translate(language, "settings.appearance.accentColorHeading"),
    translate(language, "settings.appearance.homeWidgetsHeading"),
    translate(language, "settings.appearance.todayHeading"),
    translate(language, "settings.appearance.taskPanelHeading"),
    translate(language, "settings.appearance.transparencyHeading"),
    translate(language, "settings.appearance.developerHeading"),
    translate(language, "settings.appearance.languageHeading"),
  ];
}

/** Tab ids that have a navigation label in the catalog. */
export type SettingsNavigationTab = {
  [K in CatalogKey]: K extends `settings.navigation.tabs.${infer Tab}` ? Tab : never;
}[CatalogKey];

/** Sidebar group identifiers that have a navigation label in the catalog. */
export type SettingsNavigationGroup = {
  [K in CatalogKey]: K extends `settings.navigation.groups.${infer Group}` ? Group : never;
}[CatalogKey];
