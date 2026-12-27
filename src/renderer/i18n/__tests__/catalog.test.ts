import { readFileSync, readdirSync } from "node:fs";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  CATALOG_LIST_PREFIXES,
  CATALOG_SHARDS,
  RICH_TEXT_KEYS,
  appearanceSectionLabels,
  assistantTraitsSummaryText,
  catalogShardForKey,
  catalogs,
  completionRef,
  confirmNameRef,
  finalTryPromptRef,
  getCatalog,
  importOfferRef,
  interpolate,
  llmSelectedLine,
  recapIntroRef,
  resolveRef,
  translate,
  translateList,
  type CatalogParamKey,
  type CatalogParams,
  type CatalogRef,
  type CatalogShard,
} from "../catalog";

/**
 * Flat-catalog contract tests. Each catalog is a TypeScript module whose default export is
 * one flat object literal of strings with `as const`, mapping a dot-notation key to a
 * string. These tests catch what the types cannot: duplicate keys, non-string or nested
 * values, functions or expressions inside the catalog, key/parameter parity across
 * languages, NFC normalization, leftover `{param}` markers, and the exact visible output
 * of the entries that used to be functions or lists.
 */

const localesDir = new URL("../locales/", import.meta.url);
const readLocale = (name: string): string => readFileSync(new URL(name, localesDir), "utf8");

const LANGUAGES = ["en", "es-ES"] as const;

// Search keywords may vary in number by language. Every visible key requires parity.
const VARIABLE_LENGTH_LIST_PREFIXES = [
  "settings.navigation.searchTerms.appearance",
  "commandMenu.actions.openSettingsKeywords",
  "commandMenu.actions.openAppKeywords",
  "commandMenu.actions.goToKeywords",
  "commandMenu.actions.nextAttentionKeywords",
  "commandMenu.actions.markAllReadKeywords",
  "commandMenu.actions.recordMeetingKeywords",
  "commandMenu.actions.stopRecordingKeywords",
  "commandMenu.actions.keyboardShortcutsKeywords",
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

function paramNames(template: string): string[] {
  return [...template.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

// Parses a single flat catalog shard module with the TypeScript parser and returns its
// `[key, value]` entries in source order. Asserts the file is exactly one
// `export default { … } as const;` statement whose object literal holds only
// string-literal keys and string-literal values: no imports or other statements, no
// nested objects or arrays, no functions, no computed, shorthand or spread properties,
// and no expressions of any kind in the values. Duplicate keys within the shard are
// detected here at the syntax level, where a later runtime parse could not see them.
function parseShardModule(language: string, shard: CatalogShard): [string, string][] {
  const fileName = `${language}/${shard}.ts`;
  const source = ts.createSourceFile(
    fileName,
    readLocale(fileName),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );

  expect(source.statements, `${fileName}: statement count`).toHaveLength(1);
  const statement = source.statements[0];
  expect(
    ts.isExportAssignment(statement) && !statement.isExportEquals,
    `${fileName}: single default export`,
  ).toBe(true);
  if (!ts.isExportAssignment(statement)) return [];

  const assertion = statement.expression;
  expect(ts.isAsExpression(assertion), `${fileName}: as const assertion`).toBe(true);
  if (!ts.isAsExpression(assertion)) return [];
  expect(
    ts.isTypeReferenceNode(assertion.type) && assertion.type.typeName.getText(source) === "const",
    `${fileName}: as const`,
  ).toBe(true);

  const literal = assertion.expression;
  expect(ts.isObjectLiteralExpression(literal), `${fileName}: object literal`).toBe(true);
  if (!ts.isObjectLiteralExpression(literal)) return [];

  const entries: [string, string][] = [];
  const seen = new Set<string>();
  for (const property of literal.properties) {
    expect(ts.isPropertyAssignment(property), `${fileName}: plain property assignment`).toBe(true);
    if (!ts.isPropertyAssignment(property)) continue;
    expect(ts.isStringLiteral(property.name), `${fileName}: string-literal key`).toBe(true);
    expect(
      ts.isStringLiteral(property.initializer),
      `${fileName}: string-literal value for ${property.name.getText(source)}`,
    ).toBe(true);
    if (!ts.isStringLiteral(property.name) || !ts.isStringLiteral(property.initializer)) continue;
    const key = property.name.text;
    expect(seen.has(key), `${fileName}: duplicate key "${key}"`).toBe(false);
    seen.add(key);
    expect(
      catalogShardForKey(key),
      `${fileName}: key "${key}" belongs in shard "${catalogShardForKey(key)}"`,
    ).toBe(shard);
    entries.push([key, property.initializer.text]);
  }
  return entries;
}

// Parses every shard for a language in CATALOG_SHARDS order and enforces global key uniqueness.
function parseCatalogShards(language: string): [string, string][] {
  const entries: [string, string][] = [];
  const seenInShard = new Map<string, CatalogShard>();
  for (const shard of CATALOG_SHARDS) {
    for (const [key, value] of parseShardModule(language, shard)) {
      const previous = seenInShard.get(key);
      expect(
        previous,
        `${language}: key "${key}" duplicated in shards "${previous}" and "${shard}"`,
      ).toBeUndefined();
      seenInShard.set(key, shard);
      entries.push([key, value]);
    }
  }
  return entries;
}

// Reads every TypeScript source file under a directory, recursively.
function sourceTextsUnder(dir: URL): string[] {
  const texts: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), dir);
    if (entry.isDirectory()) texts.push(...sourceTextsUnder(url));
    else if (/\.tsx?$/.test(entry.name)) texts.push(readFileSync(url, "utf8"));
  }
  return texts;
}

// Sample params for every template key, typed against CatalogParams so the map fails to
// compile if the declared contract changes.
const SAMPLE_PARAMS: { [K in keyof CatalogParams]: CatalogParams[K] } = {
  "onboarding.controls.saveMoreReferences": { count: 3 },
  "onboarding.script.confirmName": { name: "Nova" },
  "onboarding.script.importOfferOne": { name: "Hermes Agent" },
  "onboarding.script.importOfferMany": { allButLast: "A, B", last: "C" },
  "onboarding.script.accountSignin": { label: "OpenRouter" },
  "onboarding.script.recapIntro": { name: "Nova" },
  "onboarding.script.finalTryPrompt": { name: "Nova" },
  "onboarding.script.completion": { name: "Nova" },
  "onboarding.script.signInFailed": { label: "OpenRouter" },
  "onboarding.steps.styleImplications.continuingIn": { seconds: 4 },
  "onboarding.providers.useModelOnThisComputer": { model: "qwen3" },
  "onboarding.recap.providerBadgeAriaLabel": { name: "Claude", access: "API" },
  "onboarding.recap.modelAccessDescription": { access: "API" },
  "onboarding.recap.timeDrainsSummary": { drains: "Research, Writing" },
  "onboarding.recap.workStyleSummary": { label: "Structured planning" },
  "onboarding.recap.voiceSummary": { label: "Enabled" },
  "onboarding.recap.assistantTraitsSummaryOne": { label: "A" },
  "onboarding.recap.assistantTraitsSummaryTwo": { first: "A", second: "B" },
  "onboarding.recap.assistantTraitsSummaryMany": { allButLast: "A, B", last: "C" },
  "settings.appearance.setupWizardCompletedOn": { date: "January 1, 2026" },
  "settings.appearance.composerOtherShortcut": { shortcut: "Ctrl+Enter" },
  "appShell.titleBar.newOutputs.one": { count: 3 },
  "appShell.titleBar.newOutputs.many": { count: 3 },
  "appShell.tabs.closeTabFor": { title: "title" },
  "commandMenu.matches.one": { count: 3 },
  "commandMenu.matches.many": { count: 3 },
  "commandMenu.empty.minCharsFiles": { min: 3 },
  "commandMenu.empty.minCharsMessages": { min: 3 },
  "commandMenu.actions.openApp": { appName: "appName" },
  "commandMenu.actions.goTo": { destinationName: "destinationName" },
  "sidebar.search.clearFilter": { label: "label" },
  "sidebar.search.filterNeedsYou.one": { count: 3 },
  "sidebar.search.filterNeedsYou.many": { count: 3 },
  "sidebar.search.matchesTitle": { label: "label", query: "query" },
  "sidebar.search.showingMatches": { query: "query" },
  "sidebar.sessionMenu.actionsFor": { sessionTitle: "sessionTitle" },
  "sidebar.sessionRow.multiAgent.one": { count: 3 },
  "sidebar.sessionRow.multiAgent.many": { count: 3 },
  "sidebar.sessionRow.toggleSubagents.expand": { label: "label" },
  "sidebar.sessionRow.toggleSubagents.collapse": { label: "label" },
  "sidebar.sessionRow.toggleSubagentsTitle.expand": { label: "label" },
  "sidebar.sessionRow.toggleSubagentsTitle.collapse": { label: "label" },
  "sidebar.workspaceMenu.actionsLabel": { label: "label" },
  "sidebar.workspaceMenu.archiveSkipped.one": { count: 3 },
  "sidebar.workspaceMenu.archiveSkipped.many": { count: 3 },
  "sidebar.workspaceRow.actionsFor": { label: "label" },
  "sidebar.workspaceRow.showMoreCount": { count: 3 },
  "sidebar.workspaceRow.sessionsAria": { label: "label" },
  "sidebar.workLink.moreSessions.one": { count: 3 },
  "sidebar.workLink.moreSessions.many": { count: "3" },
  "sidebar.workLink.ariaLabel.withMore.needsAttention": { more: "more" },
  "sidebar.workLink.ariaLabel.withMore.noAttention": { more: "more" },
  "sidebar.automated.runningCount": { count: 3 },
  "sidebar.automated.needsYouCount.one": { count: 3 },
  "sidebar.automated.needsYouCount.many": { count: 3 },
  "sidebar.automated.sessionCount.one": { count: 3 },
  "sidebar.automated.sessionCount.many": { count: 3 },
  "sidebar.dateHeader.sessionsAria": { label: "label" },
  "sidebar.dateHeader.toggleTitle.collapse": { label: "label" },
  "sidebar.dateHeader.toggleTitle.expand": { label: "label" },
  "sidebar.misc.hostServiceNotice": { label: "label" },
  "sidebar.misc.destinationUnavailable": { label: "label" },
  "sidebar.devices.attention.withCount": { count: 3 },
  "sidebar.devices.remoteRunsInView.one": { count: 3 },
  "sidebar.devices.remoteRunsInView.many": { count: 3 },
  "sidebar.devices.remotesPairedOrActive.one": { count: 3 },
  "sidebar.devices.remotesPairedOrActive.many": { count: 3 },
  "sidebar.devices.issuesWaiting.one": { count: 3 },
  "sidebar.devices.issuesWaiting.many": { count: 3 },
  "sidebar.notices.dismissAria": { label: "label" },
  "sidebar.notices.showDot": { index: 3, label: "label", total: 3 },
  "sidebar.notices.status": { index: 3, label: "label", total: 3 },
  "sidebar.sections.actionsFor": { name: "name" },
  "sidebar.sections.menuLabel": { name: "name" },
  "sidebar.archived.restoredMessage": { title: "title" },
  "sidebar.archived.unarchiveErrorWithMessage": { message: "message" },
  "sidebar.archived.unarchiveLabel": { title: "title" },
  "sidebar.archived.archivedAtTitle": { when: "when" },
  "sidebar.archived.minAgo": { count: 3 },
  "sidebar.archived.hourAgo": { count: 3 },
  "sidebarRail.pinToSidebar": { label: "label" },
  "sidebarRail.unread.one": { count: 3 },
  "sidebarRail.unread.many": { count: 3 },
  "taskStart.createFlow.attachmentsPartial": { names: "names" },
  "conversation.attachments.maxFiles": { max: 3 },
  "conversation.attachments.couldNotSaveForLater": { name: "name" },
  "conversation.attachments.reattachBeforeSending": { name: "name" },
  "conversation.attachments.extractionTrouble": { files: "files" },
  "conversation.sendErrors.addTaskAfter": { command: "command" },
  "conversation.skills.noMatch": { query: "query" },
  "conversation.actions.pin": { noun: "noun" },
  "conversation.actions.unpin": { noun: "noun" },
  "conversation.actions.rename": { noun: "noun" },
  "conversation.actions.archive": { noun: "noun" },
  "conversation.actions.copyId": { noun: "noun" },
  "conversation.actions.editBotNamed": { name: "name" },
  "conversation.actions.openBrowserUnavailable": { reason: "reason" },
  "conversation.actions.jumpTo": { label: "label" },
  "conversation.actions.openSideChatUnavailable": { reason: "reason" },
  "conversation.actions.unavailableSuffix": { action: "action", reason: "reason" },
  "conversation.actions.createRoutineUnavailable": { reason: "reason" },
  "conversation.composer.useMode": { label: "label" },
  "conversation.banners.automationSavedWith": { name: "name", trigger: "trigger" },
  "conversation.banners.remoteSessionDetail": { deviceName: "deviceName" },
  "conversation.headerErrors.couldNotArchiveWithReason": { reason: "reason" },
  "conversation.sessionHeader.agentCount.one": { total: 3 },
  "conversation.sessionHeader.agentCount.many": { total: 3 },
  "conversation.sessionHeader.agentsDescription.one.withRunning": { running: 3, total: 3 },
  "conversation.sessionHeader.agentsDescription.one.noneRunning": { total: 3 },
  "conversation.sessionHeader.agentsDescription.many.withRunning": { running: 3, total: 3 },
  "conversation.sessionHeader.agentsDescription.many.noneRunning": { total: 3 },
  "conversation.find.countOf.capped": { count: 3, position: 3 },
  "conversation.find.countOf.uncapped": { count: 3, position: 3 },
  "conversation.welcome.snoozeAria": { title: "title" },
  "conversation.welcome.dismissAria": { title: "title" },
  "conversation.welcome.signals": { count: 3 },
  "conversationCard.inputPrompt.previewNote": { formattedCount: "formattedCount" },
  "conversationCard.inputPrompt.questionOf": { count: 3, index: 3 },
  "conversationCard.credentialCard.hint.singleSite": { name: "name" },
  "conversationCard.credentialCard.hint.multipleSites": { name: "name" },
  "conversationCard.credentialCard.inputAria": { name: "name" },
  "conversationCard.connectorCard.questionFallback": { serverName: "serverName" },
  "conversationCard.connectorCard.hintSignInHere": { serverName: "serverName" },
  "conversationCard.connectorCard.hintNative": { serverName: "serverName" },
  "conversationCard.connectorCard.hintMcp": { serverName: "serverName" },
  "conversationCard.approvalCard.attendeesAria.one": { count: 3 },
  "conversationCard.approvalCard.attendeesAria.many": { count: 3 },
  "conversationCard.approvalCard.moreAttendees": { count: 3 },
  "conversationCard.draftReview.fileVersion": { sha: "sha" },
  "conversationCard.draftReview.mayOnlyWrite": { targets: "targets" },
  "conversationFlow.newActivity.one": { count: 3 },
  "conversationFlow.newActivity.many": { count: 3 },
  "conversationFlow.messageFrom": { senderLabel: "senderLabel" },
  "conversationFlow.messageIdTitle": { id: "id" },
  "conversationFlow.exitCode": { code: 3 },
  "conversationFlow.searchingFor.running": { label: "label" },
  "conversationFlow.searchingFor.finished": { label: "label" },
  "conversationFlow.findingFiles.running": { label: "label" },
  "conversationFlow.findingFiles.finished": { label: "label" },
  "conversationFlow.turnOutputs.updatedFiles.one": { count: 3 },
  "conversationFlow.turnOutputs.updatedFiles.many": { count: 3 },
  "conversationFlow.turnOutputs.changedFiles.one": { count: 3 },
  "conversationFlow.turnOutputs.changedFiles.many": { count: 3 },
  "conversationFlow.turnOutputs.createdFiles.one": { count: 3 },
  "conversationFlow.turnOutputs.createdFiles.many": { count: 3 },
  "conversationFlow.turnOutputs.cantUndo": {
    blockText: "blockText",
    fileName: "fileName",
    more: "more",
  },
  "conversationFlow.turnOutputs.andMore": { count: 3 },
  "conversationFlow.turnOutputs.undoConfirmTitleMany": { count: 3 },
  "conversationFlow.turnOutputs.checksAvailable": { shown: 3, total: 3 },
  "conversationFlow.turnOutputs.shaTitle": { sha: "sha" },
  "conversationFlow.turnOutputs.atDelivery": { short: "short" },
  "conversationFlow.turnOutputs.keptCurrent": { every: "every" },
  "conversationFlow.turnOutputs.keepEveryDaily": { time: "time" },
  "conversationFlow.turnOutputs.keepEveryWeekdays": { time: "time" },
  "conversationFlow.turnOutputs.keepEveryWeekly": { time: "time" },
  "conversationFlow.turnOutputs.moreCount": { count: 3 },
  "conversationFlow.outputStrip.openLabel": { label: "label" },
  "conversationFlow.outputStrip.generatedAria.one": { count: 3 },
  "conversationFlow.outputStrip.generatedAria.many": { count: 3 },
  "conversationFlow.outputStrip.showMoreAria.one": { count: 3 },
  "conversationFlow.outputStrip.showMoreAria.many": { count: 3 },
  "conversationFlow.timeline.contextRange": { after: "after", before: "before" },
  "conversationFlow.timeline.contextBefore": { count: "count" },
  "conversationFlow.timeline.contextAfter": { count: "count" },
  "conversationFlow.timeline.messagesSummarized": { count: 3 },
  "conversationFlow.timeline.messagesRange": { input: "input", replacement: "replacement" },
  "conversationFlow.timeline.contextUsage": { ratio: "ratio" },
  "conversationFlow.timeline.automaticThreshold": { ratio: "ratio" },
  "conversationFlow.timeline.compactionTarget": { ratio: "ratio" },
  "conversationFlow.timeline.durationColon": { text: "text" },
  "conversationFlow.timeline.groupComplete": { label: "label" },
  "conversationFlow.timeline.startingGroup": { label: "label" },
  "conversationFlow.timeline.completedGroup": { label: "label" },
  "conversationFlow.timeline.parallelSuffix": { count: 3 },
  "conversationFlow.timeline.tasksInParallel": { count: 3 },
  "conversationFlow.timeline.attachedEvidenceCount.one": { count: 3 },
  "conversationFlow.timeline.attachedEvidenceCount.many": { count: 3 },
  "conversationFlow.timeline.removedColon": { path: "path" },
  "conversationFlow.timeline.stoppedNInFlight": { count: 3 },
  "conversationFlow.timeline.followUpTerminalOutput.quoted": { command: "command" },
  "conversationFlow.timeline.followUpTerminalOutput.unquoted": { command: "command" },
  "conversationFlow.timeline.followUpColon": { text: "text" },
  "conversationFlow.timeline.scheduleEveryDays.many": { count: 3 },
  "conversationFlow.timeline.scheduleEveryHours.many": { count: 3 },
  "conversationFlow.timeline.scheduleEveryMinutes.many": { count: 3 },
  "conversationFlow.timeline.scheduleEverySeconds.many": { count: 3 },
  "conversationFlow.timeline.scheduleEveryMs": { seconds: 3 },
  "conversationFlow.timeline.onceAt": { date: "date" },
  "conversationFlow.timeline.scheduleTaskIssue": { clipped: "clipped" },
  "conversationFlow.timeline.nextColon": { date: "date" },
  "conversationFlow.timeline.scheduleTaskCount.one": { count: 3, status: "status" },
  "conversationFlow.timeline.scheduleTaskCount.many": { count: 3, status: "status" },
  "conversationFlow.timeline.stepFailedColon": { text: "text" },
  "conversationFlow.timeline.businessActions": { list: "list" },
  "conversationFlow.timeline.permissionsUsed": { list: "list" },
  "conversationFlow.timeline.noteColon": { text: "text" },
  "conversationFlow.timeline.foundBusinessAgent.unsupported": { name: "name" },
  "conversationFlow.timeline.foundBusinessAgent.supported": { name: "name" },
  "conversationFlow.timeline.waitingForSignIn": { business: "business" },
  "conversationFlow.timeline.businessSignInState": { state: "state" },
  "conversationFlow.timeline.businessRequestNotSent": { reason: "reason" },
  "conversationFlow.timeline.businessEvidenceNeedsReview": { issue: "issue" },
  "conversationFlow.timeline.attemptSuffix": { attempt: 3 },
  "conversationFlow.timeline.attemptOfSuffix": { attempt: 3, max: 3 },
  "conversationFlow.timeline.couldNotCreateLabel": { label: "label" },
  "conversationFlow.timeline.labelFailed": { label: "label" },
  "conversationFlow.timeline.labelFinished": { label: "label" },
  "conversationFlow.timeline.couldntMessageRecipient": { recipient: "recipient" },
  "conversationFlow.timeline.messagedRecipient": { recipient: "recipient" },
  "conversationFlow.timeline.startedFollowUpFor": { recipient: "recipient" },
  "conversationFlow.timeline.queuedFollowUpFor": { recipient: "recipient" },
  "conversationFlow.timeline.linesAndSizeSuffix": { lines: 3, size: "size" },
  "conversationFlow.timeline.netLinesPositive": { count: 3 },
  "conversationFlow.timeline.netLinesNegative": { count: 3 },
  "conversationFlow.timeline.editsSuffix.one": { net: "net", replacements: 3 },
  "conversationFlow.timeline.editsSuffix.many": { net: "net", replacements: 3 },
  "conversationFlow.timeline.editsSuffix.other": { net: "net", replacements: 3 },
  "conversationFlow.timeline.fileFilesCount.one": { count: 3 },
  "conversationFlow.timeline.fileFilesCount.many": { count: 3 },
  "conversationFlow.timeline.createdArtifact": { type: "type" },
  "conversationFlow.timeline.messageToBusiness": { outcome: "outcome" },
  "conversationFlow.toolLabels.skillLabel": { name: "name" },
  "conversationFlow.toolLabels.readingSkillLabel": { skillLabel: "skillLabel" },
  "conversationFlow.toolLabels.readSkillLabel": { skillLabel: "skillLabel" },
  "conversationFlow.toolLabels.listMore": { extra: 3, joined: "joined" },
  "conversationFlow.toolLabels.browserNavigateDetail": { detail: "detail" },
  "conversationFlow.toolLabels.browserNavigateResultDetail": { detail: "detail" },
  "conversationFlow.toolLabels.browserGetTextDetail": { detail: "detail" },
  "conversationFlow.toolLabels.browserClickDetail": { detail: "detail" },
  "conversationFlow.toolLabels.browserTypeDetail": { detail: "detail" },
  "conversationFlow.toolLabels.fetchingUrl": { host: "host" },
  "conversationFlow.toolLabels.usingTool": { name: "name" },
  "conversationFlow.toolLabels.webSearchVia": { provider: "provider" },
  "conversationFlow.toolLabels.webSearchQuery": { query: "query", via: "via" },
  "conversationFlow.toolLabels.webSearchNoQuery": { via: "via" },
  "conversationFlow.toolLabels.readFileBase": { base: "base" },
  "conversationFlow.toolLabels.readFileBasePast": { base: "base" },
  "conversationFlow.toolLabels.readFilesColon": { detail: "detail" },
  "conversationFlow.toolLabels.readFilesColonPast": { detail: "detail" },
  "conversationFlow.toolLabels.readFilesIn": { path: "path" },
  "conversationFlow.toolLabels.readNSkills": { count: 3 },
  "conversationFlow.toolLabels.searchInFilesColon": { pattern: "pattern" },
  "conversationFlow.toolLabels.searchedInFilesColon": { pattern: "pattern" },
  "conversationFlow.toolLabels.searchFilesColon": { query: "query" },
  "conversationFlow.toolLabels.searchedFilesColon": { query: "query" },
  "conversationFlow.toolLabels.runColon": { command: "command" },
  "conversationFlow.toolLabels.writeBase": { base: "base" },
  "conversationFlow.toolLabels.editBase": { base: "base" },
  "conversationFlow.toolLabels.findFilesColon": { pattern: "pattern" },
  "conversationFlow.toolLabels.fetchedBit": { bit: "bit" },
  "conversationFlow.toolLabels.searchedWebQuery": { query: "query", via: "via" },
  "conversationFlow.toolLabels.searchCompleteVia": { via: "via" },
  "conversationFlow.toolLabels.runningFailed": { label: "label" },
  "conversationFlow.toolLabels.toolDone": { name: "name" },
  "conversationFlow.toolLabels.matchesSuffix.one": { count: 3 },
  "conversationFlow.toolLabels.matchesSuffix.many": { count: 3 },
  "conversationFlow.toolLabels.filesSuffix.one": { count: 3 },
  "conversationFlow.toolLabels.filesSuffix.many": { count: 3 },
  "conversationFlow.toolLabels.linesSuffix": { lines: 3 },
  "conversationFlow.toolLabels.exitSuffix": { code: 3 },
  "conversationFlow.toolLabels.outcomeUnknown": { label: "label" },
  "conversationFlow.activityLabels.stepOrdinal": { index: 3, total: 3 },
  "conversationFlow.activityLabels.retryingAttempt": { attempt: 3, max: 3, problem: "problem" },
  "conversationFlow.activityLabels.retrying": { problem: "problem" },
  "conversationFlow.activityLabels.providerErrorRetry": {
    attempt: "attempt",
    max: "max",
    seconds: "seconds",
  },
  "conversationFlow.actionBlock.approvedRequests.one": { count: 3 },
  "conversationFlow.actionBlock.approvedRequests.many": { count: 3 },
  "conversationFlow.actionBlock.createdEditedFiles.createdOne.editedOne": { created: 3, edited: 3 },
  "conversationFlow.actionBlock.createdEditedFiles.createdOne.editedMany": {
    created: 3,
    edited: 3,
  },
  "conversationFlow.actionBlock.createdEditedFiles.createdMany.editedOne": {
    created: 3,
    edited: 3,
  },
  "conversationFlow.actionBlock.createdEditedFiles.createdMany.editedMany": {
    created: 3,
    edited: 3,
  },
  "conversationFlow.actionBlock.createdFilesCount.one": { count: 3 },
  "conversationFlow.actionBlock.createdFilesCount.many": { count: 3 },
  "conversationFlow.actionBlock.editedFilesCount.one": { count: 3 },
  "conversationFlow.actionBlock.editedFilesCount.many": { count: 3 },
  "conversationFlow.actionBlock.exploredFilesSearches.filesOne.searchesOne": {
    files: 3,
    searches: 3,
  },
  "conversationFlow.actionBlock.exploredFilesSearches.filesOne.searchesMany": {
    files: 3,
    searches: 3,
  },
  "conversationFlow.actionBlock.exploredFilesSearches.filesMany.searchesOne": {
    files: 3,
    searches: 3,
  },
  "conversationFlow.actionBlock.exploredFilesSearches.filesMany.searchesMany": {
    files: 3,
    searches: 3,
  },
  "conversationFlow.actionBlock.exploredFiles.one": { count: 3 },
  "conversationFlow.actionBlock.exploredFiles.many": { count: 3 },
  "conversationFlow.actionBlock.searchedTimes.one": { count: 3 },
  "conversationFlow.actionBlock.searchedTimes.many": { count: 3 },
  "conversationFlow.actionBlock.webLookups.one": { count: 3 },
  "conversationFlow.actionBlock.webLookups.many": { count: 3 },
  "conversationFlow.actionBlock.ranCommandsCount.capitalized.one": { count: 3 },
  "conversationFlow.actionBlock.ranCommandsCount.capitalized.many": { count: 3 },
  "conversationFlow.actionBlock.ranCommandsCount.lowercase.one": { count: 3 },
  "conversationFlow.actionBlock.ranCommandsCount.lowercase.many": { count: 3 },
  "conversationFlow.actionBlock.stepsCount.one": { count: 3 },
  "conversationFlow.actionBlock.stepsCount.many": { count: 3 },
  "conversationFlow.actionBlock.actionsCount.one": { count: 3 },
  "conversationFlow.actionBlock.actionsCount.many": { count: 3 },
  "conversationPanel.attachmentTile.removeNamed": { name: "name" },
  "conversationPanel.attachmentTile.previewNamed": { name: "name" },
  "conversationPanel.catchUp.text.many": { count: 3 },
  "conversationPanel.selectionReply.dialogLabel": { agentName: "agentName" },
  "conversationPanel.selectionReply.replyTo": { agentName: "agentName" },
  "conversationPanel.contextMeter.label": {
    percent: 3,
    promptTokens: "promptTokens",
    windowTokens: "windowTokens",
  },
  "conversationPanel.botEarlier.earlierMessages": { botName: "botName" },
  "conversationPanel.replyVersions.retried": { label: "label" },
  "conversationPanel.goalEvidence.checksPassed": { passed: 3, total: 3 },
  "conversationPanel.saveSkill.versionHistory": { version: 3 },
  "conversationPanel.saveSkill.restored": { version: 3 },
  "conversationPanel.saveSkill.versionPreview": { version: 3 },
  "conversationPanel.saveSkill.approveRestoring": { version: 3 },
  "conversationPanel.messageUi.attachedImages.one": { count: 3 },
  "conversationPanel.messageUi.attachedImages.many": { count: 3 },
  "conversationPanel.messageUi.imageFallback": { index: 3 },
  "conversationPicker.reasoningEffort.controlsAria": {
    accessLabel: "accessLabel",
    providerLabel: "providerLabel",
  },
  "conversationPicker.reasoningEffort.changeModelAria": {
    modelLabel: "modelLabel",
    providerLabel: "providerLabel",
  },
  "conversationPicker.reasoningEffort.ownProgramTitle": {
    program: "Codex",
    modelSuffix: " (Model)",
  },
  "conversationPicker.reasoningEffort.ownProgramAria": { program: "Codex" },
  "conversationPicker.modelSource.searchModels": { browsingLabel: "browsingLabel" },
  "conversationPicker.modelSource.modelsAria": { browsingLabel: "browsingLabel" },
  "conversationPicker.modelSource.noMatch": { query: "query" },
  "conversationPicker.workspaceMenu.filterPlaceholder": { count: 3 },
  "conversationPicker.workspaceMenu.noMatch": { query: "query" },
  "conversationPicker.workspaceMenu.removeConfirmTitle": { name: "name" },
  "conversationPicker.workspaceMenu.removeAria": { name: "name" },
  "work.group.showAll": { count: 3 },
  "work.group.showFewerAria": { label: "label" },
  "work.group.showAllAria": { count: 3, label: "label" },
  "work.groupSummary.needsYou.one": { count: 3 },
  "work.groupSummary.needsYou.many": { count: 3 },
  "work.groupSummary.running": { count: 3 },
  "work.groupSummary.sessions.one": { count: 3 },
  "work.groupSummary.sessions.many": { count: 3 },
  "work.decisionStates.questions": { count: 3 },
  "work.runs.count": { count: 3 },
  "work.detail.more": { count: 3 },
  "work.filters.builtInOwner": { name: "You" },
  "work.archive.action.one": { count: 3 },
  "work.archive.action.many": { count: 3 },
  "work.archive.confirm.one": { count: 3 },
  "work.archive.confirm.many": { count: 3 },
  "library.row.workspace": { name: "name" },
  "library.row.task": { title: "title" },
  "library.previewAria": { name: "name", task: "task", workspace: "workspace" },
  "library.actionsFor": { name: "name" },
  "library.useAria": { name: "name", dest: "dest" },
  "library.prepareTitle": { dest: "dest" },
  "fileHub.backTo": { name: "name" },
  "fileHub.upFrom": { name: "name" },
  "fileHub.openFolder": { name: "name" },
  "fileHub.openFile": { name: "name" },
  "fileHub.time.minAgo": { count: 3 },
  "fileHub.time.hourAgo": { count: 3 },
  "fileHub.menu.actionsFor": { name: "name" },
  "fileHub.browser.downloadAria": { name: "name" },
  "fileHub.browser.pdfPreviewTitle": { name: "name" },
  "fileHub.previewAria": { name: "name" },
  "fileHub.viewer.jsonParseFailed": { error: "error" },
  "fileHub.viewer.pageCount.one": { count: 3 },
  "fileHub.viewer.pageCount.many": { count: 3 },
  "fileHub.viewer.slideCount.one": { count: 3 },
  "fileHub.viewer.slideCount.many": { count: 3 },
  "fileHub.viewer.rowCount.one": { count: 3 },
  "fileHub.viewer.rowCount.many": { count: 3 },
  "fileHub.viewer.pdf.firstPage": { name: "name" },
  "inbox.filter.titleWith": { labels: "labels" },
  "inbox.filter.layoutTodayHint": { needsAction: "needsAction", goodToKnow: "goodToKnow" },
  "inbox.task.openTitle": { title: "title" },
  "inbox.list.unreadCountTitle": { count: 3 },
  "inbox.list.rowAria": { sender: "sender", subject: "subject" },
  "inbox.list.rowAriaUnread": { sender: "sender", subject: "subject" },
  "inbox.list.untilTag": { when: "when" },
  "inbox.notice.queuedCount": { count: 3 },
  "inbox.bulk.selectedCount": { count: 3 },
  "inbox.status.actionsNeedAttentionOne": { count: 3 },
  "inbox.status.actionsNeedAttentionMany": { count: 3 },
  "inbox.status.queuedFailed": { queued: 3, failed: 3 },
  "inbox.status.capSupported": { label: "label" },
  "inbox.status.capUnavailable": { label: "label" },
  "inbox.status.outcomeUnknown": { type: "type" },
  "inbox.status.actionFailed": { type: "type" },
  "inbox.confirm.targetMany": { count: 3 },
  "inbox.confirm.serverAction": { action: "action", target: "target", cleanup: "cleanup" },
  "inbox.draft.noReplyConfirm": { email: "email" },
  "inbox.ask.searchedOne": { count: 3 },
  "inbox.ask.searchedMany": { count: 3 },
  "inbox.reader.conversationCountOne": { count: 3 },
  "inbox.reader.conversationCountMany": { count: 3 },
  "inbox.reader.openCommitmentOne": { count: 3 },
  "inbox.reader.openCommitmentMany": { count: 3 },
  "inbox.reader.messageCountOne": { count: 3 },
  "inbox.reader.messageCountMany": { count: 3 },
  "inbox.groups.threadCountOne": { count: 3 },
  "inbox.groups.threadCountMany": { count: 3 },
  "inbox.rail.senderRowSub": { threads: 3, cleanups: 3 },
  "inbox.rail.weeklyReduction": { amount: 3 },
  "inbox.rail.draftColon": { subject: "subject" },
  "inbox.rail.suggestedActionColon": { action: "action" },
  "inbox.rail.dueColon": { when: "when" },
  "inbox.rail.lastActive": { when: "when" },
  "inbox.rail.replyViaChannel": { channel: "channel" },
  "inbox.rail.replyViaChannelPlaceholder": { channel: "channel" },
  "inbox.contact.avgResponse": { hours: "hours" },
  "inbox.contact.recentColon": { subjects: "subjects" },
  "inbox.research.identityConfidence": { percent: 3 },
  "inbox.automations.nextRunSuffix": { when: "when" },
  "inbox.automations.firedSuffix": { when: "when" },
  "inbox.savedView.linkedCountOne": { count: 3 },
  "inbox.savedView.linkedCountMany": { count: 3 },
  "inbox.savedView.previewHint": { action: "action" },
  "browserWorkbench.workbench.notice.copiedRef": { ref: "ref" },
  "browserWorkbench.workbench.notice.unsupportedScheme": { scheme: "scheme" },
  "browserWorkbench.workbench.viewport.chipTitle": { label: "label" },
  "browserWorkbench.workbench.viewport.agentDesktop": { width: 3, height: 3 },
  "browserWorkbench.workbench.viewport.agentMobile": { width: 3, height: 3 },
  "browserWorkbench.workbench.annotation.areaElements": { count: 3 },
  "browserWorkbench.workbench.annotation.pinAria": { index: 3, body: "body" },
  "browserWorkbench.find.count": { position: 3, count: 3 },
  "browserWorkbench.omnibox.copyTitleWithLabel": { label: "label" },
  "browserWorkbench.omnibox.copyAria": { label: "label" },
  "browserWorkbench.omnibox.placeholder": { engine: "engine" },
  "browserWorkbench.omnibox.searchSuggestion": { engine: "engine", query: "query" },
  "browserWorkbench.newTab.sentWithLabel": { label: "label" },
  "browserWorkbench.downloads.progressOf": { received: "received", total: "total" },
  "browserWorkbench.profileMenu.notificationsFrom": { host: "host" },
  "browserWorkbench.savedLogins.verificationCodeFor": { name: "name", source: "source" },
  "browserWorkbench.savedLogins.cliStatus": { manager: "manager", message: "message" },
  "browserWorkbench.permission.request": { permission: "permission" },
  "browserWorkbench.permission.listAnd": { allButLast: "allButLast", last: "last" },
  "browserWorkbench.pageDialog.says": { origin: "origin" },
  "browserWorkbench.screenShare.request": { origin: "origin" },
  "browserWorkbench.tabNotice.schemeBody": { scheme: "scheme" },
  "browserWorkbench.tabNotice.crashedBody": { reason: "reason" },
  "browserWorkbench.agentSites.permissionAria": { capability: "capability", site: "site" },
  "browserWorkbench.agentSites.removeSite": { site: "site" },
  "browserWorkbench.import.savedLoginsCount": { count: 3 },
  "browserWorkbench.import.cookiesCount": { count: 3 },
  "browserWorkbench.import.joinTwo": { first: "first", second: "second" },
  "browserWorkbench.import.including": { sites: "sites", more: "more" },
  "browserWorkbench.import.noticeSavedCookies": { count: 3 },
  "browserWorkbench.import.noticeAddedCookies": { count: 3 },
  "browserWorkbench.import.noticeImported": { items: "items" },
  "browserWorkbench.import.savedPasswordsHeading": { count: 3 },
  "browserWorkbench.import.removeSaved": { kind: "kind", origin: "origin" },
  "browserWorkbench.import.savedCookiesCamofox": { count: 3 },
  "browserWorkbench.import.cookieCountOne": { count: 3 },
  "browserWorkbench.import.cookieCountMany": { count: 3 },
  "browserWorkbench.import.jarMeta": {
    counts: "counts",
    sites: "sites",
    more: "more",
    date: "date",
  },
  "browserWorkbench.import.removeJar": { label: "label" },
  "browserWorkbench.vault.titleUnlock": { manager: "manager" },
  "browserWorkbench.vault.titleVerification": { host: "host" },
  "browserWorkbench.vault.titleCardCode": { host: "host" },
  "browserWorkbench.vault.titleSignIn": { host: "host" },
  "browserWorkbench.vault.titlePayment": { host: "host" },
  "browserWorkbench.vault.titleAddress": { host: "host" },
  "browserWorkbench.snapshot.stale": { reason: "reason" },
  "browserWorkbench.snapshot.nodes": { count: 3 },
  "browserWorkbench.snapshot.nodeTitle": { role: "role", name: "name", ref: "ref" },
  "team.model.todayAt": { time: "time" },
  "team.model.schedule.once": { date: "date" },
  "team.model.schedule.everyDays.many": { count: 3 },
  "team.model.schedule.everyHours.many": { count: 3 },
  "team.model.schedule.everyMinutes.many": { count: 3 },
  "team.model.schedule.everySeconds": { count: 3 },
  "team.model.schedule.cron": { expr: "expr" },
  "team.model.schedule.cronWithZone": { expr: "expr", tz: "tz" },
  "team.model.status.lastActive": { when: "when" },
  "team.model.status.lastCheckedIn": { when: "when" },
  "team.model.status.waitingOnYou.one": { count: 3 },
  "team.model.status.waitingOnYou.many": { count: 3 },
  "team.model.status.running": { title: "title" },
  "team.model.everyMinutes.one": { count: 3 },
  "team.model.everyMinutes.many": { count: 3 },
  "team.model.status.nextRun": { when: "when" },
  "team.model.status.runsWhen": { when: "when" },
  "team.view.openIn": { destination: "destination" },
  "team.view.waitingAria.one": { count: 3 },
  "team.view.waitingAria.many": { count: 3 },
  "team.view.changeWhereSet": { where: "where" },
  "team.deviceCard.running.one": { count: 3 },
  "team.deviceCard.running.many": { count: 3 },
  "team.deviceCard.waiting.one": { count: 3 },
  "team.deviceCard.waiting.many": { count: 3 },
  "team.panel.event.teamCreated": { name: "name" },
  "team.panel.event.teamUpdated": { name: "name" },
  "team.panel.event.teamDeleted": { name: "name" },
  "team.panel.event.memberAdded": { name: "name" },
  "team.panel.event.memberUpdated": { name: "name" },
  "team.panel.event.memberRemoved": { name: "name" },
  "team.panel.event.runCreated": { id: "id" },
  "team.panel.event.runUpdated": { id: "id", status: "status" },
  "team.panel.event.itemCreated": { title: "title" },
  "team.panel.event.itemUpdated": { status: "status", title: "title" },
  "team.panel.event.itemMoved": { title: "title" },
  "team.panel.event.itemSpawned": { title: "title" },
  "team.panel.confirm.deleteTeam": { name: "name" },
  "team.panel.confirm.removeMember": { name: "name" },
  "team.panel.confirm.deleteItem": { title: "title" },
  "team.panel.teamMeta": { count: 3, lead: "lead" },
  "team.panel.ownerLine": { owner: "owner" },
  "team.panel.linkedTask": { title: "title" },
  "bots.common.editNamed": { name: "name" },
  "bots.roleEditor.iconAria": { label: "label" },
  "bots.examples.keptFirst": { max: "max" },
  "bots.examples.hint": { count: 3 },
  "bots.examples.titleAria": { index: 3 },
  "bots.examples.placeholder": { index: 3 },
  "bots.examples.removeAria": { index: 3 },
  "bots.examples.textAria": { index: 3 },
  "bots.examples.noteAria": { index: 3 },
  "bots.examples.from": { name: "name" },
  "bots.examples.limit": { count: 3 },
  "bots.model.defaultWithCurrent": { model: "model" },
  "bots.model.notConnected": { provider: "provider" },
  "bots.pane.viewWorkAria": { name: "name" },
  "bots.pane.editAria": { name: "name" },
  "bots.pane.reopenAria": { name: "name" },
  "bots.pane.rowAria": { name: "name", preview: "preview", readiness: "readiness" },
  "bots.pane.failedPreview": { preview: "preview" },
  "bots.pane.waitingForReply": { name: "name" },
  "bots.pane.relative.minutes": { count: 3 },
  "bots.pane.relative.hours": { count: 3 },
  "bots.pane.relative.days": { count: 3 },
  "bots.pane.relative.weeks": { count: 3 },
  "bots.pane.relative.months": { count: 3 },
  "bots.pane.relative.years": { count: 3 },
  "bots.home.status.needsYou": { count: 3 },
  "bots.home.meta.nextRun": { when: "when" },
  "bots.home.responsibilities.many": { count: 3 },
  "bots.home.showAll": { count: 3 },
  "bots.profile.confirm.deleteTitle": { name: "name" },
  "bots.profile.confirm.memoryLabel": { facts: "facts", name: "name" },
  "bots.profile.savedFact.many": { count: 3 },
  "bots.profile.error.memoryDeleteFailed": { error: "error" },
  "bots.nextRun.overdueSince": { time: "time" },
  "bots.nextRun.overdueSinceDate": { date: "date" },
  "bots.nextRun.today": { time: "time" },
  "bots.nextRun.tomorrow": { time: "time" },
  "bots.attention.hasState": { state: "state" },
  "bots.details.usageLine": { days: 3, usage: "usage" },
  "bots.computer.worksOn": { label: "label" },
  "bots.computer.sharedSuffix": { group: "group" },
  "bots.computer.hostSuffix": { host: "host" },
  "bots.computer.needsYou": { name: "name" },
  "bots.computer.heldNote": { name: "name" },
  "bots.computer.recordingHint": { name: "name" },
  "bots.history.numbered": { index: 3 },
  "bots.history.titleAria": { botName: "botName" },
  "bots.collab.openConversation": { label: "label" },
  "bots.collab.handoff.one": { count: 3 },
  "bots.collab.handoff.many": { count: 3 },
  "bots.collab.replyState": { state: "state" },
  "bots.memory.until": { date: "date" },
  "bots.memory.forgetAria": { text: "text" },
  "bots.memory.showAll": { count: 3 },
  "bots.memory.change.restored": { text: "text" },
  "bots.memory.change.undid": { text: "text" },
  "bots.memory.change.saved": { text: "text" },
  "bots.memory.change.removed": { text: "text" },
  "bots.memory.change.changed": { text: "text" },
  "bots.memory.undoAria": { label: "label" },
  "bots.usage.tokens": { count: "count" },
  "bots.usage.noCost": { tokens: "tokens" },
  "bots.usage.calls.many": { count: 3 },
  "bots.usage.fromCache": { percent: 3 },
  "bots.fileSize.bytes.many": { count: 3 },
  "bots.notifications.recentWithCount": { count: 3 },
  "bots.notifications.error.retrySameRequest": { message: "message" },
  "bots.responsibility.notice.routineCheckList": { message: "message" },
  "bots.responsibility.notice.savedPaused": { revision: 3 },
  "bots.responsibility.notice.futurePaused.many": { count: 3 },
  "bots.responsibility.notice.futureResumed.many": { count: 3 },
  "bots.responsibility.notice.run": { status: "status" },
  "bots.responsibility.notice.responsibilityActive": { revision: 3 },
  "bots.responsibility.notice.responsibilityPaused": { revision: 3 },
  "bots.responsibility.removeOperationAria": { index: 3, title: "title" },
  "bots.responsibility.revision": { revision: 3 },
  "bots.responsibility.editAria": { objective: "objective" },
  "bots.responsibility.form.editRevision": { revision: 3 },
  "bots.responsibility.dailyTimingsHint": { tz: "tz" },
  "bots.responsibility.preview.nextScheduled": { date: "date" },
  "bots.responsibility.preview.objective": { objective: "objective" },
  "bots.responsibility.preview.destination": { channel: "channel", id: "id" },
  "bots.responsibility.preview.budget": { cost: "cost", tokens: "tokens" },
  "bots.responsibility.preview.review": { review: "review" },
  "bots.operation.choice.channelHistory": { channel: "channel" },
  "bots.operation.savedUnavailable": { noun: "noun" },
  "bots.operation.unsupported": { noun: "noun" },
  "bots.operation.mailboxAria": { index: 3, noun: "noun" },
  "bots.operation.savedAccountUnavailable": { id: "id" },
  "bots.work.ago.minutes": { count: 3 },
  "bots.work.ago.hours": { count: 3 },
  "bots.work.ago.days": { count: 3 },
  "bots.work.notice.pausedMany": { count: 3 },
  "bots.work.notice.notStoppedMany": { count: 3 },
  "bots.work.notice.stoppedOne": { suffix: "suffix" },
  "bots.work.notice.stoppedMany": { count: 3, suffix: "suffix" },
  "bots.work.notice.nothingRunning": { suffix: "suffix" },
  "bots.work.details.notConfirmed": { error: "error" },
  "bots.work.details.isStopped": { title: "title" },
  "bots.work.schedulerState": { state: "state" },
  "bots.work.nextRun": { when: "when" },
  "bots.result.savedContractRevision": { status: "status", version: 3 },
  "bots.result.requirementEvidence": {
    evidence: "evidence",
    required: "required",
    status: "status",
  },
  "bots.result.revisionLine": { check: "check", revision: 3 },
  "bots.result.checksMadeAt": { date: "date" },
  "bots.result.captured": { age: "age" },
  "bots.result.dataUpdated": { age: "age" },
  "bots.capabilities.where.ownDesktop": { location: "location" },
  "bots.capabilities.where.ownDesktopOnHost": { host: "host" },
  "bots.capabilities.canUse": { reachable: "reachable" },
  "bots.capabilities.sharesDesktop": { group: "group" },
  "bots.capabilities.commandsRunIn": { lifetime: "lifetime", where: "where" },
  "bots.capabilities.files.otherSummary": { folder: "folder" },
  "bots.capabilities.files.otherDetails": { folder: "folder" },
  "bots.capabilities.service.detail": {
    label: "label",
    limited: "limited",
    state: "state",
    use: "use",
  },
  "bots.capabilities.services.chatOnlySuffix": { count: 3 },
  "bots.capabilities.services.messageGoes": { label: "label" },
  "bots.capabilities.services.messageHandoff": { label: "label" },
  "bots.capabilities.schedules.responsibilities.many": { count: 3 },
  "bots.capabilities.schedules.scheduled": { count: 3 },
  "bots.capabilities.schedules.checkIns": { minutes: 3 },
  "bots.capabilities.schedules.nextRun": { time: "time" },
  "bots.capabilities.schedules.paused.many": { count: 3 },
  "bots.capabilities.schedules.nextCheckIn": { time: "time" },
  "bots.capabilities.memory.saved.many": { count: 3 },
  "bots.capabilities.memory.summary": { recall: "recall", saved: "saved" },
  "bots.capabilities.ok.asksBefore": { reasons: "reasons" },
  "bots.capabilities.ok.mayDoAloneDetail": { limit: "limit" },
  "bots.capabilities.ok.desktopLimits": { cpus: 3, memory: 3 },
  "bots.capabilities.ok.toolsOff": { tools: "tools" },
  "bots.capabilities.ok.summary": { head: "head", limit: "limit" },
  "devices.time.minutesAgo": { count: 3 },
  "devices.time.hoursAgo": { count: 3 },
  "devices.time.daysAgo": { count: 3 },
  "devices.panel.removeAttachment": { name: "name" },
  "devices.panel.input.startOn": { name: "name" },
  "devices.panel.access": { label: "label" },
  "devices.panel.domain": { domain: "domain" },
  "devices.panel.showing": { label: "label" },
  "devices.dispatch.title": { app: "app" },
  "devices.dispatch.subtitle": { app: "app" },
  "devices.dispatch.feature.walkie": { app: "app" },
  "devices.dispatch.feature.send": { app: "app" },
  "devices.dispatch.feature.schedule": { app: "app" },
  "devices.dispatch.feature.awake": { app: "app" },
  "devices.dispatch.connectedTo": { label: "label" },
  "devices.dispatch.connectTo": { label: "label" },
  "devices.dispatch.sendTasksFrom": { label: "label" },
  "devices.dispatch.linkAccount": { label: "label" },
  "devices.dispatch.disclaimer": { app: "app" },
  "devices.dispatch.outputsHint": { app: "app" },
  "devices.remote.test.successLatency": { latency: 3 },
  "devices.details.aria": { name: "name" },
  "devices.apps.title": { name: "name" },
  "devices.storage.title": { name: "name" },
  "devices.observer.title": { name: "name" },
  "devices.pairing.expiresIn": { time: "time" },
  "devices.filePicker.title": { name: "name" },
  "devices.filePicker.selectedOne": { count: 3 },
  "devices.filePicker.selectedMany": { count: 3 },
  "bots.hub.time.minutesAgo": { count: 3 },
  "bots.hub.time.hoursAgo": { count: 3 },
  "bots.hub.time.daysAgo": { count: 3 },
  "bots.hub.runCount.many": { count: 3 },
  "bots.hub.attachedFile": { id: "id" },
  "bots.hub.routine.manualRunName": { name: "name" },
  "bots.hub.error.connectRequirement": { label: "label" },
  "bots.hub.studio.slackTargets.many": { count: 3 },
  "bots.hub.studio.toolFamilies.many": { count: 3 },
  "bots.hub.studio.skills.many": { count: 3 },
  "bots.hub.studio.memorySummary.one": { count: 3, mode: "mode" },
  "bots.hub.studio.memorySummary.many": { count: 3, mode: "mode" },
  "bots.hub.studio.approvals.many": { count: 3 },
  "bots.hub.studio.artifacts.many": { count: 3 },
  "bots.hub.studio.addTrigger": { label: "label" },
  "bots.hub.studio.slackHealth": { connected: 3, misconfigured: 3 },
  "bots.hub.create.connected": { id: "id" },
  "bots.hub.detail.updated": { when: "when" },
  "bots.hub.detail.memory": { mode: "mode" },
  "bots.hub.detail.auditUpdates": { count: 3 },
  "bots.hub.library.connectors.many": { count: 3 },
  "bots.hub.library.missingSetup": { count: 3 },
  "bots.hub.library.everyCadence": { cadence: 3 },
  "bots.hub.environmentName": { name: "name" },
  "bots.hub.runTitle.preview": { name: "name" },
  "bots.hub.runTitle.agentTest": { name: "name" },
  "bots.hub.runTitle.starterPrompt": { name: "name", title: "title" },
  "bots.projection.replyReceivedFrom": { name: "name" },
  "bots.projection.noReplyFrom": { name: "name" },
  "bots.projection.messageDeliveredTo": { name: "name" },
  "bots.projection.replyToFailed": { name: "name" },
  "bots.projection.replyQueued": { name: "name" },
  "bots.projection.replyStarted": { name: "name" },
  "bots.projection.replyDelivered": { name: "name" },
  "bots.projection.replyAccepted": { name: "name" },
  "bots.projection.messageFailedTo": { name: "name" },
  "bots.projection.messageQueuedTo": { name: "name" },
  "bots.projection.messageStartedTo": { name: "name" },
  "bots.projection.messageDeliveredWaiting": { name: "name" },
  "bots.projection.messaging": { name: "name" },
  "bots.projection.reportedBack": { name: "name" },
  "bots.projection.finished": { name: "name" },
  "bots.projection.needsRecoveryNamed": { name: "name" },
  "bots.projection.followUpQueued": { name: "name" },
  "bots.projection.followUpStarted": { name: "name" },
  "bots.projection.noReplyFromNamed": { name: "name" },
  "bots.projection.messageToFailed": { name: "name" },
  "bots.projection.waitingOnNamed": { name: "name" },
  "missionControl.common.updatedAtTask": { time: "time" },
  "missionControl.due.minutesOverdue": { count: 3 },
  "missionControl.due.hoursOverdue": { count: 3 },
  "missionControl.due.daysOverdue": { count: 3 },
  "missionControl.due.dueInMinutes": { count: 3 },
  "missionControl.due.dueInHours": { count: 3 },
  "missionControl.due.dueInDays": { count: 3 },
  "missionControl.time.ago": { value: 3, unit: "m" },
  "missionControl.time.fromNow": { value: 3, unit: "h" },
  "missionControl.topBar.runtimeWaiting": { count: 3 },
  "missionControl.topBar.capabilityNotice.one": { list: "list" },
  "missionControl.topBar.capabilityNotice.many": { list: "list" },
  "missionControl.board.countAttention": { count: 3 },
  "missionControl.board.countOverdue": { count: 3 },
  "missionControl.board.countStale": { count: 3 },
  "missionControl.board.countUnassigned": { count: 3 },
  "missionControl.board.cardUpdated": { time: "time" },
  "missionControl.overview.updated": { time: "time" },
  "missionControl.overview.heartbeatAgents": { count: 3 },
  "missionControl.overview.globalRuntime": { value: "value" },
  "missionControl.overview.pendingMentions": { count: 3 },
  "missionControl.overview.outputReviews": { count: 3 },
  "missionControl.overview.groupedItems": { count: 3 },
  "missionControl.overview.runtimeSummary": { running: 3, waiting: 3 },
  "missionControl.overview.queueRunningMax": { running: 3, max: 3 },
  "missionControl.overview.queueRunning": { running: 3 },
  "missionControl.overview.queueWaiting": { runningLabel: "label", waiting: 3 },
  "missionControl.overview.taskFallback": { id: "id" },
  "missionControl.overview.moreInChatQueue": { count: 3 },
  "missionControl.overview.noBoardWorkDetail": { running: 3, waiting: 3 },
  "missionControl.overview.idleAgents": { count: 3 },
  "missionControl.overview.moreInToday": { count: 3 },
  "missionControl.feed.showEvidence": { count: 3 },
  "missionControl.taskDetail.removeLabel": { label: "label" },
  "missionControl.taskDetail.moveTo": { stage: "stage" },
  "missionControl.taskDetail.handoffSaved": { dir: "dir", files: "files", notes: "notes" },
  "missionControl.taskDetail.handoffFiles": { count: 3 },
  "missionControl.taskDetail.handoffNotes": { count: 3 },
  "missionControl.taskDetail.rank": { rank: "0.85" },
  "missionControl.taskDetail.workspaceColon": { name: "name" },
  "missionControl.learning.memoryColon": { id: "id" },
  "missionControl.learning.proposalColon": { id: "id" },
  "missionControl.learning.skillColon": { id: "id" },
  "missionControl.issue.comments": { count: 3 },
  "missionControl.issue.recentRuns": { count: 3 },
  "missionControl.issue.runFallback": { id: "id" },
  "missionControl.ops.harness.recurred": { category: "category", count: 3 },
  "missionControl.ops.harness.passesFails": { passes: 3, fails: 3 },
  "missionControl.ops.automation.nextAction": { action: "action" },
  "missionControl.ops.operators.bottleneck": { value: "value" },
  "missionControl.ops.operators.lastUsefulOutput": { time: "time" },
  "missionControl.ops.operators.heartbeat": { status: "status" },
  "missionControl.ops.operators.health": { count: 3 },
  "missionControl.ops.planner.runSummary": { created: 3, dispatched: 3 },
  "missionControl.ops.planner.created": { count: 3 },
  "missionControl.ops.planner.updated": { count: 3 },
  "missionControl.ops.planner.dispatched": { count: 3 },
  "missionControl.hygiene.retiredMessage": { kind: "kind", name: "name" },
  "missionControl.hygiene.keepMessage": { kind: "kind", name: "name" },
  "missionControl.hygiene.lastUsed": { time: "time" },
  "missionControl.hygiene.useOne": { count: 3 },
  "missionControl.hygiene.useMany": { count: 3 },
  "missionControl.hygiene.nextRun": { time: "time" },
  "missionControl.hygiene.dependsOn": { list: "list" },
  "missionControl.workflow.dependency": { title: "title" },
  "missionControl.workflow.reviewer": { name: "name" },
  "settings.queue.loadFailure": { message: "boom" },
  "settings.eventTriggers.callbackForwardHint": { port: 8080 },
  "settings.eventTriggers.invalidRegexError": { value: "boom" },
  "settings.eventTriggers.toggleAriaLabel": { name: "Urgent deploy alert" },
  "settings.eventTriggers.mcpEventSummary": { name: "issue_changed" },
  "settings.eventTriggers.firedCount.one": { count: 1 },
  "settings.eventTriggers.firedCount.many": { count: 3 },
  "settings.eventTriggers.historyAriaLabel": { name: "Urgent deploy alert" },
  "settings.eventTriggers.deleteAriaLabel": { name: "Urgent deploy alert" },
  "automation.triggers.defaultTaskTitle": { name: "Urgent deploy alert" },
  "settings.scheduledTasks.deleteConfirm": { name: "Daily report" },
  "settings.scheduledTasks.clearRunHistoryConfirm": { name: "Daily report" },
  "settings.scheduledTasks.schedulerSummary": {
    runner: "desktop app",
    state: "running in this process",
    observed: "10:00:00",
    timeZone: "Europe/Madrid",
  },
  "settings.scheduledTasks.activeCount": { count: 3 },
  "settings.scheduledTasks.checkingRecoveredTask": { time: "in 5m" },
  "settings.scheduledTasks.checkingRecoveredRun": { time: "in 5m" },
  "settings.scheduledTasks.runningNow": { count: 3 },
  "settings.scheduledTasks.lastRunWithTime": { time: "in 5m" },
  "settings.scheduledTasks.schedulerTimeLabel": { timeZone: "Europe/Madrid" },
  "settings.scheduledTasks.scheduledForAt": { time: "in 5m", timeZone: "Europe/Madrid" },
  "settings.scheduledTasks.scheduledForInterval": { time: "in 5m" },
  "settings.scheduledTasks.threadSuffix": { threadId: "thread-1" },
  "settings.scheduledTasks.continuesTaskSuffix": { taskId: "task-1" },
  "settings.scheduledTasks.localTime": { timeZone: "Europe/Madrid" },
  "settings.scheduledTasks.lastMessageSuffix": { date: "1/1/2025" },
  "settings.scheduledTasks.onceAt": { time: "in 5m" },
  "settings.scheduledTasks.everyDays.many": { count: 3 },
  "settings.scheduledTasks.everyHours.many": { count: 3 },
  "settings.scheduledTasks.everyMinutes.many": { count: 3 },
  "settings.scheduledTasks.everySeconds": { count: 3 },
  "settings.scheduledTasks.minutesAgo": { minutes: 5 },
  "settings.scheduledTasks.inMinutes": { minutes: 5 },
  "settings.scheduledTasks.hoursAgo": { hours: 2 },
  "settings.scheduledTasks.inHours": { hours: 2 },
  "settings.scheduledTasks.daysAgo": { days: 3 },
  "settings.scheduledTasks.inDays": { days: 3 },
  "settings.scheduledTasks.runnerHostSuffix": { host: "my-host" },
  "settings.scheduledTasks.runSuccessOk": { count: 3 },
  "settings.scheduledTasks.runSuccessPartial": { count: 3 },
  "settings.scheduledTasks.runSuccessNeedsAttention": { count: 3 },
  "settings.scheduledTasks.runSuccessFailed": { count: 3 },
  "settings.scheduledTasks.runSuccessCancelled": { count: 3 },
  "settings.scheduledTasks.runSuccessSkipped": { count: 3 },
  "settings.scheduledTasks.runSuccessUnclassified": { count: 3 },
  "settings.scheduledTasks.runSuccessSummary.withExcluded": {
    parts: "3 ok · 1 partial",
    excluded: "1 skipped",
  },
  "settings.scheduledTasks.runSuccessSummary.withoutExcluded": { parts: "3 ok · 1 partial" },
  "settings.automationStudio.minutesAgo": { minutes: 5 },
  "settings.automationStudio.hoursAgo": { hours: 3 },
  "settings.automationStudio.routineUnavailableInLibrary": { id: "routine-123" },
  "settings.automationStudio.ownerHistoryLoadFailed": { name: "Daily recap" },
  "settings.automationStudio.openSettingsToManageItem": { owner: "Routines" },
  "settings.automationStudio.runRequested": { name: "Daily recap" },
  "settings.automationStudio.triggersNotice.on": { name: "Daily recap" },
  "settings.automationStudio.triggersNotice.off": { name: "Daily recap" },
  "settings.automationStudio.invalidField": { label: "Schedule type" },
  "settings.automationStudio.templateSteps.one": { count: 1 },
  "settings.automationStudio.templateSteps.many": { count: 3 },
  "settings.automationStudio.someSourcesCouldNotLoad": { sources: "Routines, Webhooks" },
  "settings.automationStudio.legacyRuleWarning": { index: 2 },
  "settings.automationStudio.someActivitySourcesCouldNotLoad": { sources: "Routine runs" },
  "settings.automationStudio.attempts.one": { count: 1 },
  "settings.automationStudio.attempts.many": { count: 3 },
  "automation.library.linkage.claimedByOwners": { count: 2 },
  "automation.library.trigger.scheduleCron": { expr: "0 9 * * 1", tz: "Europe/Madrid" },
  "automation.library.trigger.scheduleCronNoTz": { expr: "0 9 * * 1" },
  "automation.library.trigger.scheduleEvery": { ms: 60000 },
  "automation.library.trigger.scheduleOnce": { at: "1/5/2025, 9:00:00" },
  "automation.library.trigger.webhook": { path: "/hooks/incoming" },
  "automation.library.trigger.connectorEvent": {
    connectorId: "gmail",
    changeType: "message_received",
  },
  "automation.library.trigger.channelEvent": { channel: "google_chat" },
  "automation.library.trigger.mailboxEvent": { provider: "gmail", eventType: "message_received" },
  "automation.library.trigger.githubEvent": { eventName: "push" },
  "automation.library.trigger.githubEventRepo": { eventName: "push", repository: "org/repo" },
  "automation.library.trigger.entryOn": { label: "schedule 0 9 * * 1" },
  "automation.library.trigger.entryOff": { label: "schedule 0 9 * * 1" },
  "automation.library.routine.detailStepsActiveVersion": { count: 4 },
  "automation.library.routine.detailStepsDraftGraph": { count: 4 },
  "automation.library.linked.scheduledTask": { id: "cron-1" },
  "automation.library.linked.webhook": { id: "hook-1" },
  "automation.library.linked.eventTrigger": { id: "trigger-1" },
  "automation.library.cron.every": { ms: 60000 },
  "automation.library.cron.once": { at: "1/5/2025, 9:00:00" },
  "automation.library.event.detailFires": { count: 7, action: "send message" },
  "automation.library.webhook.ruleName": { index: 2 },
  "automation.library.webhook.actionDescription": { action: "agent" },
  "automation.library.activity.retentionLatest200RoutineRuns": { count: 200 },
  "automation.library.activity.retentionLatest60WorkflowRuns": { count: 60 },
  "automation.library.activity.retentionLatest20Events": { count: 20 },
  "automation.nav.unavailableOnBrowserHost": { label: "Task Queue" },
  "automation.nav.browserHostRequiresDesktop": { sections: "Task Queue, Webhooks" },
  "settings.lifecycleHooks.stopsAfter": { seconds: 30 },
  "settings.routines.loadSectionFailed": { label: "Routines", reason: "timeout" },
  "settings.routines.noteDefinition": { target: "managed environment" },
  "settings.routines.noteSchedulerHostSuffix": { host: "scheduler-host" },
  "settings.routines.noteSchedulerReported": {
    runner: "daemon",
    hostSuffix: " on scheduler-host",
    state: "running",
    observedAt: "6:05:00 AM",
    timeZone: "Europe/Lisbon",
  },
  "settings.routines.scheduleCalendar": { expr: "0 9 * * 1-5", timezone: "timezone Europe/Lisbon" },
  "settings.routines.scheduleTimezone": { timezone: "Europe/Lisbon" },
  "settings.routines.scheduleProcessTimezone": { timezone: "Europe/Lisbon" },
  "settings.routines.scheduleInterval": { minutes: 60 },
  "settings.routines.scheduleOneShot": { time: "2026-12-31 09:00" },
  "settings.routines.approvalNote": { mode: "strict confirm" },
  "settings.routines.outputChip": { kind: "task only" },
  "settings.routines.outputStatusChip": { status: "sent" },
  "settings.routines.connectorChip": { connectorId: "github" },
  "settings.routines.taskRef": { taskId: "task-123" },
  "settings.routines.sessionRef": { sessionId: "session-abc" },
  "scheduling.preview.errorCronTooLong": { max: 500 },
  "scheduling.preview.runnerOnHost": { host: "scheduler-host" },
  "automation.studio.generatedFrom": { prompt: "summarize the inbox" },
  "automation.suggested.optionsForAriaLabel": { title: "Review open PRs" },
  "rightPanel.progress.stepFallback": { index: 3 },
  "rightPanel.progress.upNext": { title: "title" },
  "rightPanel.files.countOne": { count: 3 },
  "rightPanel.files.countMany": { count: 3 },
  "rightPanel.files.moreActionsAria": { name: "name" },
  "rightPanel.workspace.connectorsOnTitle": { on: 3, total: 3, used: 3 },
  "rightPanel.workspace.openConnectorSettingsTitle": { name: "name" },
  "rightPanel.workspace.connectorSwitchAria": { name: "name" },
  "rightPanel.workspace.turnBackOnTitle": { name: "name" },
  "rightPanel.workspace.turnOffTitle": { name: "name" },
  "rightPanel.workspace.moreAvailable": { count: 3 },
  "rightPanel.workspace.skillsAvailableOne": { count: 3 },
  "rightPanel.workspace.skillsAvailableMany": { count: 3 },
  "rightPanel.subagents.count.running": { count: 3 },
  "rightPanel.subagents.count.pending": { count: 3 },
  "rightPanel.subagents.count.done": { count: 3 },
  "rightPanel.subagents.count.warning": { count: 3 },
  "rightPanel.subagents.count.failed": { count: 3 },
  "rightPanel.subagents.count.agents": { count: 3 },
  "rightPanel.subagents.backgroundAgents": { count: 3 },
  "rightPanel.subagents.rowMeta": { duration: "duration", tools: "tools", tokens: "tokens" },
  "rightPanel.cost.typicalTask": { median: "median", p90: "p90", count: 3 },
  "rightPanel.turnChanges.blockedText": { blockText: "blockText" },
  "rightPanel.turnChanges.changesInAria": { path: "path" },
  "rightPanel.turnChanges.unchangedLineOne": { count: 3 },
  "rightPanel.turnChanges.unchangedLineMany": { count: 3 },
  "notifications.needYouCount": { count: 3 },
  "notifications.unreadCount": { count: "count" },
  "notifications.moreInToday": { count: 3 },
  "notifications.dismissAll": { count: 3 },
  "notifications.timesSuffix": { count: 3 },
  "notifications.attentionRowAria": { state: "state", title: "title" },
  "notifications.relative.minutesAgo": { count: 3 },
  "notifications.relative.hoursAgo": { count: 3 },
  "notifications.relative.daysAgo": { count: 3 },
  "gitChanges.showingFirst": { count: 3 },
  "gitChanges.stagedNotice": { path: "path" },
  "gitChanges.unstagedNotice": { path: "path" },
  "gitChanges.commitCreated": { sha: "sha" },
  "gitChanges.stagedFilesCount": { count: 3 },
  "composer.messageBot": { botName: "Luna" },
  "composer.predictionDescription": { prediction: "Do the thing" },
  "composer.reviewAttachmentTitle": { name: "notes.txt" },
  "composer.connectors.triggerOff": { count: 2 },
  "composer.connectors.allowAria": { name: "Notion" },
  "composer.connectors.maxOff": { max: 4 },
  "sessionEntry.newSessionIn": { workspaceName: "Workspace" },
  "today.checked": { sources: "your sessions", time: "9:41 AM" },
  "today.failed": { sources: "mail" },
  "today.showMoreCount": { count: 3 },
  "today.undoReopen": { title: "Plan" },
  "today.undoSend": { title: "Plan" },
  "today.openSession": { description: "Plan · Workspace" },
  "today.commitment.dueWeekday": { weekday: "Thu" },
  "today.commitment.whenAt": { time: "9:00 AM" },
  "today.commitment.whenDaysAgo": { count: 2 },
  "today.commitment.whyPast": { when: "yesterday" },
  "today.commitment.dayOnWeekday": { weekday: "Thu" },
  "today.commitment.whyFuture": { day: "today", time: "9:00 AM" },
  "today.calendar.dayOnWeekday": { weekday: "Thu" },
  "today.calendar.holdLabel": { day: "tomorrow", time: "2:00 PM" },
  "today.calendar.focusHoldWhy": {
    dueDay: "tomorrow",
    dueTime: "2:00 PM",
    endTime: "3:00 PM",
    freeDay: "today",
    startTime: "1:00 PM",
  },
  "today.calendar.conflictWhy": {
    day: "today",
    firstEnd: "10:00 AM",
    firstStart: "9:00 AM",
    firstTitle: "Call",
    secondEnd: "11:00 AM",
    secondStart: "10:00 AM",
    secondTitle: "Review",
  },
  "today.calendar.declineEvent": { title: "Review" },
  "today.calendar.starts": { day: "today", time: "9:00 AM" },
  "today.calendar.startsWithPeople": { day: "today", people: "Ana", time: "9:00 AM" },
  "today.calendar.prepTitle": { title: "Review" },
  "today.list.andMore": { count: 1, names: "Ana, Luis" },
  "today.mail.moreInCopy": { count: 2 },
  "today.mail.attachments.one": { count: 1 },
  "today.mail.attachments.many": { count: 2 },
  "today.mail.to": { names: "Ana" },
  "today.mail.sendingAt": { time: "9:00 AM" },
  "today.prep.researchedAt": { time: "9:00 AM" },
  "today.prep.runningSince": { time: "9:00 AM" },
  "today.prep.failedAt": { time: "9:00 AM" },
  "today.outcome.answered": { option: "Yes" },
  "today.status.many": { count: 3 },
  "today.status.withHandled": { needs: "1 thing needs you." },
  "today.card.state.questions.one": { count: 1 },
  "today.card.state.questions.many": { count: 2 },
  "home.time.minutesAgo": { minutes: 5 },
  "home.time.hoursAgo": { hours: 2 },
  "home.time.daysAgo": { days: 3 },
  "home.files.previewAlt": { fileName: "notes.txt" },
  "home.files.createdMany": { count: 3 },
  "home.files.moreOne": { name: "report.pdf" },
  "home.files.moreMany": { count: 2, name: "report.pdf" },
  "home.automation.completedWith": { outputLabel: "report.pdf" },
  "home.automation.completedTaskTitle": { title: "Report" },
  "home.dashboard.subject": { title: "Report" },
  "home.dashboard.inLocation": { location: "Workspace root" },
  "home.dashboard.priority": { urgency: "high" },
  "home.dashboard.outputCount.one": { count: 1 },
  "home.dashboard.outputCount.many": { count: 2 },
  "home.dashboard.automatedTaskCount.one": { count: 1 },
  "home.dashboard.automatedTaskCount.many": { count: 2 },
  "home.dashboard.modelAccessAria": { model: "gpt-4o-mini", provider: "OpenAI" },
  "home.finishedWork.download": { file: "sample.xlsx" },
  "home.finishedWork.logicType": { ext: "TS" },
  "home.finishedWork.formatExampleAria": { format: "Presentation" },
  "conversationFlow.actionBlock.durationTitle": {
    activities: "3 activities",
    duration: "12s",
    outputTokens: "1.2k",
    toolCalls: "2 tool calls",
  },
  "conversationFlow.actionBlock.activities.one": { count: 1 },
  "conversationFlow.actionBlock.activities.many": { count: 3 },
  "conversationFlow.actionBlock.toolCalls.one": { count: 1 },
  "conversationFlow.actionBlock.toolCalls.many": { count: 2 },
  "conversationFlow.fileChange.statsAria": { added: 5, removed: 2 },
  "conversationFlow.parallelGroup.fetchingPages.one": { count: 1 },
  "conversationFlow.parallelGroup.fetchingPages.many": { count: 2 },
  "conversationFlow.parallelGroup.fetchedPages.one": { count: 1 },
  "conversationFlow.parallelGroup.fetchedPages.many": { count: 2 },
  "conversationFlow.parallelGroup.readingFiles.one": { count: 1 },
  "conversationFlow.parallelGroup.readingFiles.many": { count: 2 },
  "conversationFlow.parallelGroup.readFiles.one": { count: 1 },
  "conversationFlow.parallelGroup.readFiles.many": { count: 2 },
  "conversationFlow.parallelGroup.runningTasks.one": { count: 1 },
  "conversationFlow.parallelGroup.runningTasks.many": { count: 2 },
  "conversationFlow.parallelGroup.completedTasks.one": { count: 1 },
  "conversationFlow.parallelGroup.completedTasks.many": { count: 2 },
  "conversationFlow.turnHeader.working": { duration: "12s" },
  "conversationFlow.turnHeader.worked": { duration: "4m 2s" },
  "conversationFlow.turnWorkStats.action.one": { count: 1 },
  "conversationFlow.turnWorkStats.action.many": { count: 8 },
  "conversationFlow.turnWorkStats.failed": { count: 1 },
  "conversationFlow.turnWorkStats.approved": { count: 1 },
  "conversationFlow.turnWorkStats.declined": { count: 1 },
  "conversationFlow.agentRoster.andMore": { count: 2 },
  "conversationFlow.timeline.openAgentNamed": { name: "Anansi" },
  "conversationFlow.timeline.openFileName": { fileName: "a.ts" },
  "conversationFlow.timeline.clickToOpenTitle": { path: "a.ts" },
  "conversationFlow.timeline.moreLines": { count: 3 },
  "conversationFlow.timeline.showingFirstLines": { shown: 20, total: 50 },
  "conversationFlow.timeline.senderAgentNamed": { label: "Anansi" },
  "conversationFlow.timeline.spawnRecap.creating": { label: "Anansi" },
  "conversationFlow.timeline.spawnRecap.creatingWithInstructions": {
    instructions: "Fix the parser",
    label: "Anansi",
  },
  "conversationFlow.timeline.spawnRecap.created": { label: "Anansi" },
  "conversationFlow.timeline.spawnRecap.createdWithInstructions": {
    instructions: "Fix the parser",
    label: "Anansi",
  },
  "conversationCard.pactAuth.expiresMinutes": { count: 5 },
  "conversationCard.pactAuth.asksAccess": { business: "Acme" },
  "conversationCard.pactAuth.caution": { business: "Acme", origin: "example.com" },
  "conversationCard.pactAuth.hintWithOrigin": { origin: "example.com" },
  "conversationCard.pactAuth.state": { state: "approved" },
  "conversationCard.suggestedTasks.headingMany": { count: 3 },
  "conversationCard.suggestedTasks.dismissAria": { title: "Report" },
  "conversation.accessProfile.permissionAccessModeAria": { profile: "Full access" },
  "conversationFlow.messageReceipt.inboundAria": { status: "delivered" },
  "conversationFlow.messageReceipt.outboundAria": { status: "delivered" },
  "personalApps.library.heroBody": { workspaceName: "workspaceName" },
  "personalApps.library.pinAria": { name: "name" },
  "personalApps.library.unpinAria": { name: "name" },
  "personalApps.app.version": { revision: 3 },
  "personalApps.app.archiveDialogTitle": { name: "name" },
  "personalApps.history.versionOption": { revision: 3 },
  "personalApps.history.versionOptionCurrent": { revision: 3 },
  "personalApps.author.appRevision": { appName: "appName", revision: 3 },
  "personalApps.author.templateUpdateBody": { templateName: "templateName" },
  "personalApps.author.collectionRenamed": { before: "before", after: "after" },
  "personalApps.preview.gmailMessageFields": { actionLabel: "actionLabel" },
  "personalApps.interactive.renameApp": { name: "name" },
  "personalApps.interactive.addItem": { kind: "kind", name: "name" },
  "personalApps.interactive.changeItem": { kind: "kind", name: "name" },
  "personalApps.interactive.removeItem": { kind: "kind", name: "name" },
  "personalApps.records.summaryTotal": { label: "label" },
  "personalApps.records.chartTotalMetric": { label: "label" },
  "personalApps.records.openRecordAria": { number: 3 },
  "personalApps.records.pageOf": { page: 3, total: 3 },
  "personalApps.records.sourceFile": { name: "name" },
  "personalApps.relations.searchAria": { field: "field" },
  "personalApps.reminders.notifyOnce": { timeZone: "timeZone" },
  "personalApps.reminders.notificationTime": { time: "time" },
  "personalApps.reminders.editAria": { message: "message" },
  "personalApps.reminders.cancelAria": { message: "message" },
  "personalApps.calendar.addOn": { date: "date" },
  "personalApps.board.moveAria": { title: "title" },
  "personalApps.chart.heading": { metric: "metric", category: "category" },
  "personalApps.migration.checkedOne": { formattedCount: "3" },
  "personalApps.migration.checkedMany": { formattedCount: "3" },
  "personalApps.migration.affected": { formattedCount: "3" },
  "personalApps.migration.blockedOne": { formattedCount: "3" },
  "personalApps.migration.blockedMany": { formattedCount: "3" },
  "personalApps.migration.conflictedOne": { formattedCount: "3" },
  "personalApps.migration.conflictedMany": { formattedCount: "3" },
  "personalApps.migration.fieldAdded": { type: "type" },
  "personalApps.migration.fieldAddedRequired": { type: "type" },
  "personalApps.migration.renamedFrom": { label: "label" },
  "personalApps.migration.typeChange": { before: "before", after: "after" },
  "personalApps.migration.defaultChange": { before: "before", after: "after" },
  "personalApps.migration.choiceRemoved": { option: "option" },
  "personalApps.migration.choiceAdded": { option: "option" },
  "personalApps.migration.blockedOriginal": { value: "value" },
  "personalApps.diff.changesAria": { name: "name" },
  "personalApps.diff.layoutBoard": { field: "field" },
  "personalApps.diff.layoutCalendar": { field: "field" },
  "personalApps.diff.layoutChartCount": { field: "field" },
  "personalApps.diff.layoutChartSum": { field: "field", valueField: "valueField" },
  "personalApps.diff.filterEquals": { label: "label", value: "value" },
  "personalApps.diff.filterIsBlank": { label: "label" },
  "personalApps.diff.filterBeforeToday": { label: "label" },
  "personalApps.diff.filterOnOrAfterToday": { label: "label" },
  "personalApps.diff.summarySum": { field: "field" },
  "personalApps.gmail.checkedFolderFor": { account: "account" },
  "personalApps.folderImport.importFrom": { folderName: "folderName" },
  "personalApps.folderImport.fileCountOne": { count: 3 },
  "personalApps.folderImport.fileCountMany": { count: 3 },
  "personalApps.folderImport.skippedSuffix": { count: 3 },
  "personalApps.folderImport.selectedForExtraction": { count: 3 },
  "personalApps.folderImport.includeInExtractionAria": { name: "name" },
  "personalApps.folderImport.reviewFileAria": { name: "name" },
  "personalApps.folderImport.fileReviewAria": { name: "name" },
  "personalApps.folderImport.progressWaiting": { fileName: "fileName", time: "time" },
  "personalApps.folderImport.progressExtracting": { fileName: "fileName" },
  "personalApps.folderImport.savedMany": { count: 3 },
  "personalApps.folderImport.markedReviewed": { name: "name" },
  "personalApps.attachments.count": { count: 3, max: 3 },
  "personalApps.attachments.downloadAria": { name: "name" },
  "personalApps.attachments.removeAria": { name: "name" },
  "personalApps.attachments.removeDialogMessage": { name: "name" },
  "personalApps.sourceRefresh.currentSource": { name: "name" },
  "personalApps.sourceRefresh.updateField": { field: "field" },
  "personalApps.sourceRefresh.currentValue": { value: "value" },
  "personalApps.sourceRefresh.suggestedValue": { value: "value" },
  "personalApps.sourceRefresh.sourceExcerpt": { excerpt: "excerpt" },
  "artifactViewer.closeTab": { name: "Plan {$&}.docx" },
  "artifactViewer.documentMetadata": { format: "DOCX" },
  "artifactViewer.spreadsheetMetadata": { format: "XLSX" },
  "spreadsheetEditor.selectColumn": { column: "AA" },
  "spreadsheetEditor.selectRow": { row: 3 },
  "spreadsheetEditor.resultPending": { formula: "SUM(A1:A3)" },
  "spreadsheetEditor.noSavedResult": { formula: "SUM(A1:A3)" },
  "spreadsheetEditor.format.custom": { code: "0.00%" },
  "pdfPreview.page": { page: 2 },
  "documentEditor.created": { name: "Plan.docx" },
  "inlinePreview.firstPage": { name: "Plan.pdf" },
  "inlinePreview.truncated": { count: "4,000" },
  "inlinePreview.downloadNamed": { name: "Chart.png" },
  "inlinePreview.loadNamed": { title: "Budget" },
  "latexPreview.compiled": { name: "Plan.tex" },
  "latexPreview.pageOf": { page: 2, total: 3 },
  "canvasPreview.seconds": { count: 2 },
  "canvasPreview.snapshot": { number: 1 },
  "canvasPreview.exportedFiles.one": { count: 1 },
  "canvasPreview.exportedFiles.many": { count: 2 },
  "artifactViewer.confirmClose": { name: "Plan.docx" },
  "artifactViewer.confirmLeave": { name: "Plan.docx" },
  "spreadsheetEditor.askingAbout": { range: "Costs!A1:B2" },
  "settings.browser.developerModeLocked": { state: 3 },
  "settings.profile.createdProfile": { label: 3 },
  "settings.profile.exportedProfile": { label: 3, path: 3 },
  "settings.profile.importedProfile": { label: 3 },
  "settings.profile.switchingTo": { profileId: 3 },
  "settings.pulse.deletionPendingMessageWithCode": { errorCode: 3 },
  "settings.pulse.previewAlreadySent": { acknowledgedAt: 3, day: 3 },
  "settings.pulse.previewCandidate": { day: 3 },
  "settings.pulse.previewIneligibleFrom": { eligibleFrom: 3 },
  "settings.pulse.previewQueued": { day: 3 },
  "settings.pulse.sendFailed": { error: 3 },
  "settings.system.tray.featuresHeading": { trayHeading: 3 },
  "settings.system.tray.featuresOpenMenuDesc": { trayLabel: 3 },
  "settings.system.tray.loadingSettings": { trayLabel: 3 },
  "settings.system.tray.startMinimizedDesc": { trayLabel: 3 },
  "settings.system.update.checked": { checked: 3 },
  "settings.system.update.checkedAgainstOrigin": { checked: 3 },
  "settings.system.update.couldNotVerify": { checked: 3, reason: 3 },
  "settings.system.update.requiresNewer": { minimumSystemLabel: 3 },
  "settings.system.update.skippingVersion": { version: 3 },
  "settings.usageInsights.formatting.aboutAsMany": { bookName: 3 },
  "settings.usageInsights.formatting.aboutPercent": { bookName: 3, percent: 3 },
  "settings.usageInsights.formatting.timesAsMany": { bookName: 3, rendered: 3 },
  "settings.usageInsights.formatting.underOnePercent": { bookName: 3 },
  "settings.usageInsights.llm.callsValue": { count: 3 },
  "settings.usageInsights.llm.unpricedCalls": { callWord: 3, count: 3 },
  "settings.usageInsights.overview.heatmapTitleCumulative": { dateKey: 3, value: 3 },
  "settings.usageInsights.overview.heatmapTitleDaily": { dateKey: 3, value: 3 },
  "settings.usageInsights.overview.heatmapTitleWeekly": { dateKey: 3, raw: 3, value: 3 },
  "settings.usageInsights.panel.atTokPerAwu": { tokens: 3 },
  "settings.usageInsights.panel.awuComparison": { completed: 3, neededAction: 3, partial: 3 },
  "settings.usageInsights.panel.awuSubtitle": { metric: 3 },
  "settings.usageInsights.panel.blocked": { count: 3 },
  "settings.usageInsights.panel.cancelled": { count: 3 },
  "settings.usageInsights.panel.completionRate": { rate: 3 },
  "settings.usageInsights.panel.errorsShort": { count: 3 },
  "settings.usageInsights.panel.hourTaskTitle": { count: 3, hour: 3, taskWord: 3 },
  "settings.usageInsights.panel.interventionsTitle": {
    answers: 3,
    approvals: 3,
    escalations: 3,
    followUps: 3,
    reRuns: 3,
  },
  "settings.usageInsights.panel.ofCreated": { total: 3 },
  "settings.usageInsights.panel.peak": { value: 3 },
  "settings.usageInsights.panel.perCompletedUnitTitle": { cost: 3 },
  "settings.usageInsights.panel.tasksForTopPersona": { count: 3 },
  "settings.usageInsights.panel.topModelsBy": { metric: 3 },
  "settings.usageInsights.panel.vsPrevPeriod": { count: 3, days: 3 },
  "settings.usageInsights.panel.warnings": { count: 3 },
  "settings.usageInsights.sessions.openSessionTitle": { title: 3 },
  "settings.usageInsights.sessions.tokensMeta": { tokens: 3 },
  "settings.voice.connectedWithVoices": { count: 3 },
  "settings.voice.liveSession.budgetLabel": { cap: 3, spent: 3 },
  "settings.voice.liveSession.limitsHint": {
    idleMax: 3,
    idleMin: 3,
    minutesMax: 3,
    minutesMin: 3,
    sessionMax: 3,
    sessionMin: 3,
  },
  "settings.voice.liveSession.modelAria": { label: 3 },
  "settings.voice.liveSession.notConnected": { provider: 3 },
  "settings.voice.liveSession.providerAria": { label: 3 },
  "settings.voice.liveSession.shortcutLabelWithKey": { shortcut: 3 },
  "settings.voice.liveSession.statusInApp": { app: 3, phase: 3 },
  "settings.voice.liveSession.statusSession": { phase: 3 },
  "settings.voice.liveSession.stillMsDescription": { max: 3, min: 3 },
  "settings.voice.microphone.notConnected": { name: 3 },
  "settings.voice.pushToTalkHint": { key: 3 },
  "settings.voice.speechRateLabel": { rate: 3 },
  "settings.voice.vocabularyDescription": { maxEntries: 3 },
  "settings.voice.volumeLabel": { volume: 3 },
  "settings.general.noModelsReturned": { name: 3 },
  "settings.general.loadModelsForFailed": { name: 3 },
  "settings.general.customSelectModelFor": { name: 3 },
  "settings.general.moaAdvisorNumbered": { index: 3 },
  "settings.general.hfAgentsInstalled": { version: 3 },
  "settings.general.serverRunningOn8080WithModel": { model: 3 },
  "settings.general.serverRunningWithModel": { model: 3 },
  "settings.general.downloadingFile": { file: 3 },
  "settings.general.routingFailoverIntro": { provider: 3 },
  "settings.general.routingBackupProviderNumbered": { index: 3 },
  "settings.general.routingNoBackups": { provider: 3 },
  "settings.models.access.noProvidersMatch": { query: "query" },
  "settings.models.access.moreProviders.one": { count: 1 },
  "settings.models.access.moreProviders.many": { count: 3 },
  "settings.ai.builtinTools.toolPriorityLabel": { name: "name" },
  "settings.ai.builtinTools.enableTool": { name: "name" },
  "settings.ai.builtinTools.showTools": { name: "name" },
  "settings.ai.builtinTools.hideTools": { name: "name" },
  "settings.ai.builtinTools.alwaysAllowed.removeAria": { name: "name" },
  "settings.chronicle.frames.one": { count: 1 },
  "settings.chronicle.frames.many": { count: 3 },
  "settings.chronicle.seconds.one": { count: 1 },
  "settings.chronicle.seconds.many": { count: 3 },
  "settings.chronicle.minutes.one": { count: 1 },
  "settings.chronicle.minutes.many": { count: 3 },
  "settings.chronicle.captureAgainAria": { name: "name" },
  "settings.chronicle.timelineWindow.one": { count: 1 },
  "settings.chronicle.timelineWindow.many": { count: 3 },
  "settings.chronicle.screenWithAppAria": { name: "name" },
  "settings.chronicle.neverCaptureTitle": { name: "name" },
  "settings.chronicle.dontCapture": { name: "name" },
  "settings.chronicle.deleteFrameAria": { time: "10:00:00" },
  "settings.computerUse.approvalTitleWithApp": { name: "name" },
  "settings.computerUse.needsYou": { agentName: "agent" },
  "settings.computerUse.takeOverTitle": { agentName: "agent" },
  "settings.computerUse.showWhat": { agentName: "agent" },
  "settings.computerUse.cardAria": { agentName: "agent" },
  "settings.computerUse.liveView": { where: "where" },
  "settings.security.adminPolicies.lastUpdated": { value: "2026-01-01" },
  "settings.security.agentSecurity.hookCompleted": { verb: "completed", agentId: "agent-1" },
  "settings.security.agentSecurity.scanCompleted.one": { count: 1 },
  "settings.security.agentSecurity.scanCompleted.many": { count: 3 },
  "settings.security.agentSecurity.recentDiagnostics": { count: 3 },
  "settings.security.contextPolicy.howUsersAuthorized": { context: "direct messages" },
  "settings.security.controlPlane.clientsSummary": { authenticated: 2, pending: 1 },
  "settings.security.controlPlane.reconnecting": { attempt: 3 },
  "settings.security.controlPlane.errorWithMessage": { message: "message" },
  "settings.webAccess.connectedClients": { count: 3 },
  "settings.webAccess.startedAt": { time: "10:00" },
  "settings.webAccess.browsersSignedIn.one": { count: 1 },
  "settings.webAccess.browsersSignedIn.many": { count: 3 },
  "settings.webAccess.signInLinkCopiedNotice": { seconds: 30 },
  "settings.webAccess.signedOutBrowsers.one": { count: 1 },
  "settings.webAccess.signedOutBrowsers.many": { count: 3 },
  "settings.webAccess.client.loadedEvents": { count: 2 },
  "settings.webAccess.client.tasksHeading": { count: 2 },
  "settings.webAccess.client.taskEventsHeading": { count: 2 },
  "settings.webAccess.client.requestFailed": { status: 500, path: "/api/tasks" },
  "settings.security.guardrail.tokenBudgetHint": { defaultValue: "100000" },
  "settings.security.guardrail.iterationLimitHint": { defaultValue: "100000" },
  "settings.security.guardrail.continuationDefaults": {
    maxWindows: "3",
    minScore: "0.5",
    lifetimeCap: "100",
  },
  "settings.security.guardrail.morePatterns": { count: 3 },
  "settings.security.guardrail.webSearchDefaultsHint": { perTask: "10", perStep: "3" },
  "settings.security.hooks.selectedRuleSuffix": { path: " · /hook" },
  "settings.security.hooks.ruleUnavailable": { hookId: "hook-1" },
  "settings.security.hooks.webhooksEnabledWatcherFailed": { error: "error" },
  "settings.security.hooks.newTokenAlert": { token: "tok_123" },
  "settings.security.hooks.gmailWatcherRunning": { account: "user@gmail.com" },
  "settings.security.pact.connectedPermissions": { active: 2, pending: 1 },
  "settings.security.pact.disconnectConfirm": { name: "name" },
  "settings.security.passwordManagers.cliInstalled": { name: "name" },
  "settings.security.passwordManagers.cliNotFound": { name: "name" },
  "settings.security.passwordManagers.testSuccess": { length: 42, source: "profile" },
  "settings.security.permission.couldNotSave": { error: "error" },
  "settings.security.permission.scopeTool": { toolName: "shell" },
  "settings.security.permission.scopeDomain": { domain: "example.com" },
  "settings.security.permission.scopeDomainTool": { domain: "example.com", toolName: "shell" },
  "settings.security.permission.scopeDomainPrefix": { domain: "example.com", toolPrefix: "read" },
  "settings.security.permission.scopePath": { path: " · /hook" },
  "settings.security.permission.scopePathTool": { path: " · /hook", toolName: "shell" },
  "settings.security.permission.scopeCommandPrefix": { prefix: "git " },
  "settings.security.permission.scopeMcpServer": { serverName: "filesystem" },
  "settings.security.permission.updateApprovalFailed": { error: "error" },
  "settings.security.permission.profileLabelAria": { profileId: "profile-1" },
  "settings.security.permission.profileDescriptionAria": { profileId: "profile-1" },
  "settings.security.permission.profileRootsAria": { profileId: "profile-1" },
  "settings.security.permission.profileFilesystemRulesAria": { profileId: "profile-1" },
  "settings.security.permission.profileDomainRulesAria": { profileId: "profile-1" },
  "settings.security.permission.ruleViaSource": { effect: "Allow", source: "profile" },
  "settings.security.permission.workspaceRuleManifestFailed": { error: "error" },
  "settings.security.permission.ruleViaWorkspace": { effect: "Allow" },
  "settings.security.spaceSandbox.useSpaceFor": { workspaceName: "my-workspace" },
  "settings.channels.agentmail.connectionSummary": { pods: "pods", inboxes: "inboxes" },
  "settings.channels.agentmail.connectionFailedDetail": { error: "error" },
  "settings.channels.agentmail.confirmDeleteInbox": { name: "name" },
  "settings.channels.agentmail.confirmDeleteDomain": { name: "name" },
  "settings.channels.bluebubbles.connectedTo": { botUsername: "botUsername" },
  "settings.channels.email.oauthError": { error: "error" },
  "settings.channels.feishu.connectedAs": { name: "name" },
  "settings.channels.googlechat.connectedAs": { botUsername: "botUsername" },
  "settings.channels.matrix.connectedAs": { botUsername: "botUsername" },
  "settings.channels.teamsMeeting.lastSyncLine": {
    lastSync: "lastSync",
    nextSync: "nextSync",
    saved: 2,
  },
  "settings.channels.teamsMeeting.pendingJobs": { waiting: 2 },
  "settings.channels.teamsMeeting.failedJobs.one": { count: 2 },
  "settings.channels.teamsMeeting.failedJobs.many": { count: 2 },
  "settings.channels.teamsMeeting.notificationUrlHint": { port: "port" },
  "settings.channels.teamsMeeting.subscriptionActive": {
    expiresAt: "expiresAt",
    lastNotification: "lastNotification",
  },
  "settings.channels.teamsMeeting.artifactTurns.one": { turns: 2 },
  "settings.channels.teamsMeeting.artifactTurns.many": { turns: 2 },
  "settings.channels.teamsMeeting.recordingSaved": { index: 2 },
  "settings.channels.teamsMeeting.downloadRecording": { index: 2 },
  "settings.channels.teams.connectedAs": { botUsername: "botUsername" },
  "settings.channels.webhook.loadingSettings": { title: "title" },
  "settings.channels.webhook.channelHeading": { title: "title" },
  "settings.channels.webhook.addChannel": { title: "title" },
  "settings.channels.webhook.connectedAs": { username: "username" },
  "settings.channels.webhook.confirmRemove": { title: "title" },
  "settings.channels.webhook.rejectedWebhooks.one": { count: 2, time: "time", reason: "reason" },
  "settings.channels.webhook.rejectedWebhooks.many": { count: 2, time: "time", reason: "reason" },
  "settings.channels.webhook.pendingInbound.one": { count: 2 },
  "settings.channels.webhook.pendingInbound.many": { count: 2 },
  "settings.channels.webhook.retrying": { count: 2, error: "error" },
  "settings.channels.webhook.deliveryStateTo": { state: "state", chatId: "chatId" },
  "settings.channels.webhook.errorDetail": { code: "code" },
  "settings.channels.wecom.connectedAs": { name: "name" },
  "settings.channels.common.connectHeading": { channel: "channel" },
  "settings.channels.common.connectedAs": { username: "bot" },
  "settings.channels.telegram.connectedAs": { username: "bot" },
  "settings.channels.bluebubbles.connectedToChecked": { username: "bot" },
  "settings.channels.slack.confirmRemove": { name: "workspace" },
  "settings.connectors.installFailed": { message: "message", name: "name" },
  "settings.connectors.installConnectorFailed": { message: "message" },
  "settings.connectors.addConnectorFailed": { message: "message" },
  "settings.connectors.components.installFailed": { message: "message", name: "name" },
  "settings.connectors.components.installConnectorFailed": { message: "message" },
  "settings.connectors.components.addConnectorFailed": { message: "message" },
  "settings.connectors.components.profile.toolsAvailableOne": { count: 3 },
  "settings.connectors.components.profile.toolsAvailableMany": { count: 3 },
  "settings.connectors.components.modal.configurationAria": { serverName: "serverName" },
  "settings.connectors.components.modal.configurationHeading": { serverName: "serverName" },
  "settings.connectors.components.modal.setupAria": { serverName: "serverName" },
  "settings.connectors.components.modal.setupHeading": { serverName: "serverName" },
  "settings.connectors.components.modal.authorizeNamed": { name: "name" },
  "settings.connectors.components.modal.saveNamedCredentials": { name: "name" },
  "settings.mcp.editServerHeading": { name: "name" },
  "settings.mcp.discoveryFailed": { message: "message" },
  "settings.mcp.redirectUriHint": { protocol: "protocol" },
  "settings.mcp.toolsAvailable": { count: 3 },
  "settings.mcp.toolsAvailableMany": { count: 3 },
  "settings.mcp.updateAvailableTitle": { current: "current", latest: "latest" },
  "settings.mcp.updateTo": { version: "version" },
  "settings.mcp.updateFromToTitle": { current: "current", latest: "latest" },
  "settings.mcp.testSucceeded": { count: 3 },
  "settings.mcp.testFailed": { error: "error" },
  "settings.mcp.registryBrowser.clearTagFilter": { tag: "tag" },
  "settings.mcp.registryBrowser.byAuthor": { author: "author" },
  "settings.mcp.registryBrowser.toolOne": { count: 3 },
  "settings.mcp.registryBrowser.toolsMany": { count: 3 },
  "settings.mcp.registryBrowser.openHomepage": { name: "name" },
  "settings.mcp.registryBrowser.envDefault": { value: "value" },
  "settings.mcp.registryBrowser.availableTools": { count: 3 },
  "settings.mcp.registryBrowser.installFailed": { message: "message", name: "name" },
  "settings.mcp.registryBrowser.prepareFailed": { message: "message", name: "name" },
  "settings.mcp.allowedToolsCount": { count: 3 },
  "settings.mcp.toolNamePrefixHint": { prefix: "prefix" },
  "settings.mcp.toolsFrom": { name: "name" },
  "settings.mcp.askedAgain": { count: 3, name: "name" },
  "settings.mcp.toolsList.summary": { offered: 3, total: 3 },
  "settings.mcp.toolsList.offerTool": { toolName: "toolName" },
  "settings.mcp.rulesField.label": { serverName: "serverName" },
  "settings.mcp.rateLimitedRetrySeconds": { seconds: 3 },
  "settings.mcp.failedToAddServer": { message: "message" },
  "settings.mcp.failedToSaveServer": { message: "message" },
  "settings.mcp.failedToUpdateServer": { message: "message" },
  "settings.mcp.failedToSaveSettings": { message: "message" },
  "settings.mcp.failedToCheckUpdates": { message: "message" },
  "settings.mcp.failedToAddTunnel": { message: "message" },
  "settings.mcp.failedToStartTunnel": { message: "message" },
  "settings.mcp.failedToStopTunnel": { message: "message" },
  "settings.mcp.failedToRemoveTunnel": { message: "message" },
  "settings.mcp.failedToRemoveServer": { message: "message" },
  "settings.mcp.launchPlan.installIntro": { name: "name" },
  "settings.mcp.launchPlan.updateIntro": { name: "name" },
  "settings.mcp.launchPlan.expiresHint": { time: "time" },
  "settings.extensions.extensionEnabled": { name: "name" },
  "settings.extensions.extensionDisabled": { name: "name" },
  "settings.extensions.extensionReloaded": { name: "name" },
  "settings.extensions.tunnelStarted": { url: "url" },
  "settings.storage.common.statusConnectedTo": { name: "name" },
  "settings.storage.common.connectedAs": { name: "name" },
  "settings.storage.box.boxConnectedMcpFailed": { error: "error" },
  "settings.storage.googleWorkspace.addAccount": { mode: "mode" },
  "settings.storage.googleWorkspace.connectMode": { mode: "mode" },
  "settings.storage.googleWorkspace.ensureOAuthClientMessage": { action: "action" },
  "settings.storage.googleWorkspace.connectAction": { mode: "mode" },
  "settings.storage.googleWorkspace.copyAuthLinkAction": { mode: "mode" },
  "settings.storage.googleWorkspace.oauthFailed": { mode: "mode" },
  "settings.storage.memoryHub.pendingBadgeAriaLabel": { count: 3 },
  "settings.storage.memoryHub.botOwnMemoryHint": { botName: "botName" },
  "settings.storage.memoryHub.botContextHint": { botName: "botName" },
  "settings.storage.panel.usedFree": { free: "free" },
  "settings.storage.panel.categoryBarAria": { label: "label", size: "size" },
  "settings.storage.panel.chronicleHint": { hint: "hint" },
  "settings.storage.panel.clearCacheDone": { freed: "freed" },
  "settings.storage.panel.backupsOne": { count: 3 },
  "settings.storage.panel.backupsMany": { count: 3 },
  "settings.storage.panel.moveToTrashAria": { name: "name" },
  "settings.storage.panel.trashConfirmOne": {
    name: "name",
    onlyCopyNote: "onlyCopyNote",
    size: "size",
  },
  "settings.storage.panel.trashConfirmMany": {
    count: 3,
    onlyCopyNote: "onlyCopyNote",
    size: "size",
  },
  "settings.storage.panel.onlyCopyOne": { name: "name" },
  "settings.storage.panel.onlyCopyMany": { count: 3 },
  "settings.storage.panel.trashFailed": { count: 3, names: "names" },
  "settings.storage.panel.trashMovedMany": { count: 3 },
  "settings.storage.panel.cleanup.afterDays": { days: 3 },
  "settings.storage.panel.cleanup.previewArchivesOne": { count: 3 },
  "settings.storage.panel.cleanup.previewArchivesMany": { count: 3 },
  "settings.storage.panel.cleanup.previewDeletesOne": { count: 3 },
  "settings.storage.panel.cleanup.previewDeletesMany": { count: 3 },
  "settings.storage.panel.cleanup.resultArchivedOne": { count: 3 },
  "settings.storage.panel.cleanup.resultArchivedMany": { count: 3 },
  "settings.storage.panel.cleanup.resultDeletedOne": { count: 3 },
  "settings.storage.panel.cleanup.resultDeletedMany": { count: 3 },
  "settings.storage.panel.preview": { text: "text" },
  "settings.storage.panel.done": { text: "text" },
  "settings.personality.identity.milestoneProgress": { completed: 3, nextMilestone: 5 },
  "settings.personality.traits.appliedToast": { name: "name" },
  "settings.personality.advanced.previewError": { detail: " detail" },
  "settings.personality.advanced.exportError": { detail: " detail" },
  "settings.personality.advanced.importError": { detail: " detail" },
  "taste.referencesCountMin": { count: 3, min: 3 },
  "taste.referencesCountSaved": { count: 3 },
  "taste.referencesHint": { min: 3 },
  "taste.noteAria": { label: "label" },
  "taste.removeAria": { label: "label" },
  "settings.extensions.addTools.channels.defaultDescription": { name: "name" },
  "settings.extensions.addTools.source.skillSource": { source: "source" },
  "settings.extensions.addTools.state.mcpStatusWorkflowUnknown": { status: "status" },
  "settings.extensions.addTools.detail.recommendedConnectors": { names: "names" },
  "settings.extensions.addTools.detail.listedSkills": { count: 3 },
  "settings.extensions.addTools.detail.installMethod": { method: "method" },
  "settings.extensions.addTools.missingRequirements": { items: "items" },
  "settings.extensions.addTools.noticesSuffix": { notices: "notices" },
  "settings.extensions.addTools.results.showingMatches": { count: 3 },
  "settings.extensions.packs.error.uninstallPack": { name: "name" },
  "settings.extensions.packs.detail.updateAvailableVersion": { version: "1.0.0" },
  "settings.extensions.packs.detail.viewConnectorAvailability": { name: "name" },
  "settings.extensions.packs.detail.setUpConnector": { name: "name" },
  "settings.extensions.packs.uninstallDialog.title": { name: "name" },
  "settings.extensions.pluginStore.card.byAuthor": { author: "author" },
  "settings.extensions.pluginStore.card.skillCount.one": { count: 1 },
  "settings.extensions.pluginStore.card.skillCount.many": { count: 3 },
  "settings.extensions.pluginStore.card.agentCount.one": { count: 1 },
  "settings.extensions.pluginStore.card.agentCount.many": { count: 3 },
  "settings.extensions.pluginStore.pagination.pageOf": { page: 1, pageCount: 3 },
  "settings.extensions.pluginStore.result.installedNamed": { name: "name" },
  "settings.extensions.pluginStore.result.createdAt": { path: "/path" },
  "settings.extensions.skillHub.confirmUninstall": { skillId: "skill-id" },
  "settings.extensions.skillHub.stats.downloads": { count: "1.2K" },
  "settings.extensions.skillHub.stats.currentInstalls": { count: "1.2K" },
  "settings.extensions.skillHub.stats.allTimeInstalls": { count: "1.2K" },
  "settings.extensions.skillHub.installed.missingBinaries": { items: "items" },
  "settings.extensions.skillHub.installed.missingEnv": { items: "items" },
  "settings.extensions.skillHub.status.staleCopy.one": { names: "names" },
  "settings.extensions.skillHub.status.staleCopy.many": { count: 3, names: "names" },
  "agentImport.importAriaLabel": { label: "label" },
  "agentImport.notImportedSummary": { count: 3 },
  "agentImport.importButton.one": { count: 1 },
  "agentImport.importButton.many": { count: 3 },
  "agentImport.resultSummary": { imported: 2, source: "Hermes Agent" },
  "agentImport.resultSummaryWithFailed": { imported: 2, source: "Hermes Agent", failed: 1 },
  "agentImport.reason.noProviderKey": { provider: "OpenRouter" },
  "agentImport.reason.channelExists": { channel: "Telegram" },
  "agentImport.reason.writtenCount": { count: 2 },
  "agentImport.reason.writtenOfTotal": { written: 2, total: 3, skipped: "1 Already imported." },
  "agentImport.reason.inboxNotes": { count: 3 },
  "settings.queue.watchdog.description": { minutes: 5 },
  "settings.queue.watchdog.watchRunningHint": { after: 10, stall: 15 },
  "settings.briefing.generatedAt": { date: "January 1, 2026" },
  "settings.automationStudio.subconscious.triggeredByHeartbeat": { mode: "balanced autopilot" },
  "settings.automationStudio.subconscious.activeRunsCount": { count: 2 },
  "settings.automationStudio.subconscious.reflectionAt": { time: "January 1, 2026" },
  "settings.automationStudio.subconscious.weeklyTasks.one": { count: 1 },
  "settings.automationStudio.subconscious.weeklyTasks.many": { count: 3 },
  "settings.automationStudio.subconscious.weeklySuggestions.one": { count: 1 },
  "settings.automationStudio.subconscious.weeklySuggestions.many": { count: 3 },
  "settings.automationStudio.subconscious.runCompletedMessage": {
    id: "run-1",
    stage: "dispatching",
  },
  "settings.automationStudio.subconscious.refreshMessage.one": { targets: 1, evidence: 4 },
  "settings.automationStudio.subconscious.refreshMessage.many": { targets: 3, evidence: 4 },
  "settings.automationStudio.subconscious.resetMessage.one": { count: 1 },
  "settings.automationStudio.subconscious.resetMessage.many": { count: 3 },
  "settings.automationStudio.subconscious.targetMeta": {
    kind: "project",
    persistence: "durable",
    backlog: 2,
    outcome: "suggest",
  },
  "settings.automationStudio.subconscious.detailMeta": {
    kind: "project",
    persistence: "durable",
    health: "ok",
    lastRun: "January 1, 2026",
    outcome: "suggest",
  },
  "settings.automationStudio.subconscious.confidenceLine": {
    confidence: "80%",
    freshness: "90%",
    dispatch: "none",
  },
  "settings.automationStudio.suggestions.confidence": { pct: 80 },
  "settings.automationStudio.suggestions.time.minutesAgo": { count: 5 },
  "settings.automationStudio.suggestions.time.hoursAgo": { count: 3 },
  "settings.automationStudio.suggestions.time.daysAgo": { count: 2 },
  "settings.memory.common.undoneAt": { when: "when" },
  "settings.memory.relative.minutesAgo": { count: 3 },
  "settings.memory.relative.hoursAgo": { count: 3 },
  "settings.memory.relative.daysAgo": { count: 3 },
  "settings.memory.knowledge.flow.clearConfirmShown": { count: 3 },
  "settings.memory.knowledge.flow.clearedOne": { count: 1 },
  "settings.memory.knowledge.flow.clearedMany": { count: 3 },
  "settings.memory.knowledge.footerFolder": { folderCount: 3, items: 3, total: 3 },
  "settings.memory.knowledge.footerItems": { items: 3, total: 3 },
  "settings.memory.knowledge.seenTimesOne": { count: 1 },
  "settings.memory.knowledge.seenTimesMany": { count: 3 },
  "settings.memory.knowledge.mergedFrom": { count: 3 },
  "settings.memory.knowledge.confidence": { percent: "percent" },
  "settings.memory.knowledge.lastUsed": { when: "when" },
  "settings.memory.knowledge.botSource": { name: "name" },
  "settings.memory.knowledge.recorded": { date: "date" },
  "settings.memory.folder.added": { date: "date" },
  "settings.memory.dreams.changeForReviewOne": { count: 1 },
  "settings.memory.dreams.changeForReviewMany": { count: 3 },
  "settings.memory.dreams.changeAppliedOne": { count: 1 },
  "settings.memory.dreams.changeAppliedMany": { count: 3 },
  "settings.memory.dreams.cannotBeUndone": { note: "note" },
  "settings.memory.dreams.scheduleHint": { budget: "budget" },
  "settings.memory.dreams.scheduleHintUsed": { budget: "budget", used: "used" },
  "settings.memory.dreams.outcome.failed": { error: "error" },
  "settings.memory.dreams.outcome.applied": { count: 3 },
  "settings.memory.dreams.outcome.waiting": { count: 3 },
  "settings.memory.dreams.lastDream": { when: "when", outcome: "outcome" },
  "settings.memory.dreams.nowFinishedOne": { review: 3 },
  "settings.memory.dreams.nowFinishedMany": { applied: 3, review: 3 },
  "settings.memory.dreams.nowFailed": { error: "error" },
  "settings.memory.dreams.nowNoneRan": { reason: "reason" },
  "settings.memory.sources.archiveHint": { private: 3 },
  "settings.memory.sources.importsCount": { archiveRows: 3, facts: 3 },
  "settings.memory.sources.chronicleCount": { state: "state", count: 3 },
  "settings.memory.sources.knowledgeGraphCount": { entities: 3, edges: 3, observations: 3 },
  "settings.memory.sourcesLists.importedFrom": { source: "source" },
  "settings.memory.sourcesLists.importedHint": { conversations: "conversations", tokens: "tokens" },
  "settings.memory.sourcesLists.itemMeta": { date: "date", tokens: 3 },
  "settings.memory.chatgpt.useCurrentModelWith": { model: "model" },
  "settings.memory.chatgpt.providerModels": { provider: "provider" },
  "settings.memory.chatgpt.exactModelId": { provider: "provider" },
  "settings.memory.chatgpt.processing": { title: "title" },
  "settings.memory.chatgpt.conversationsHadIssues": { count: 3 },
  "settings.memory.chatgpt.andMore": { count: 3 },
  "settings.memory.chatgpt.createdBeforeCancel": { count: 3 },
  "settings.memory.chatgpt.createdBeforeError": { count: 3 },
  "settings.memory.promptImport.incomplete": { provider: "provider" },
  "settings.memory.scope.workspaceNamed": { name: "Acme" },
  "settings.memory.loadFailed": { what: "awareness settings" },
  "settings.memory.health.threshold.atMost": { value: "5" },
  "settings.memory.health.threshold.atLeast": { value: "5" },
  "settings.memory.health.needsAttention.one": { count: 1 },
  "settings.memory.health.needsAttention.many": { count: 2 },
  "settings.memory.health.checkedAt": { when: "5m ago" },
  "settings.memory.awareness.ttlAria": { source: "browser" },
  "settings.memory.awareness.toggleAria": { source: "browser", label: "Enabled" },
  "settings.memory.awareness.beliefMeta": {
    type: "preference",
    confidence: "80%",
    source: "browser",
  },
  "settings.memory.inspector.backfillStatus": {
    processed: 3,
    total: 5,
    failed: 1,
    pending: 1,
  },
  "settings.memory.inspector.resultMeta": {
    source: "You said",
    type: "fact",
    date: "1/1/2026",
    tokens: 3,
  },
  "settings.memory.inspector.detailMeta": {
    origin: "task",
    type: "fact",
    date: "1/1/2026",
  },
  "settings.memory.inspector.timelineMeta": { date: "1/1/2026", source: "You said" },
  "settings.memory.wakeUp.tokensUsed": { count: 3 },
  "settings.memory.wakeUp.excludedFragments.one": { count: 1 },
  "settings.memory.wakeUp.excludedFragments.many": { count: 2 },
  "settings.memory.retention.days": { count: 7 },
  "settings.memory.compression.costNotice": { budget: "20,000" },
  "settings.memory.workspace.clearErrors": { errors: "store: error" },
  "settings.memory.settingsTab.compressionUsed24h": { tokens: "3,200" },
  "settings.memory.settingsTab.browserPending": { features: "awareness" },
  "settings.memory.gameBrief.stillBlank": { list: "Retry, Proof" },
  "settings.memory.gameBrief.coreLoopBadge": { filled: 3 },
  "settings.memory.repo.status.notReadyWithProblem": { problem: "symlink" },
  "settings.memory.repo.status.lastChange": { when: "5m ago" },
  "settings.memory.repo.status.lastWriteFailed": { error: "busy" },
  "settings.memory.repo.teamSummary.one": { names: "Platform" },
  "settings.memory.repo.teamSummary.many": { count: 2, names: "Platform, Design" },
  "settings.memory.repo.import.nothing.withFolder": { folder: "notes", reason: "empty" },
  "settings.memory.repo.import.nothing.withoutFolder": { reason: "empty" },
  "settings.memory.repo.import.duplicateLeftOut.many": { count: 2 },
  "settings.memory.repo.import.skipped": { count: 1 },
  "settings.memory.repo.import.done.one.withFolder": { folder: "notes", extra: "" },
  "settings.memory.repo.import.done.one.withoutFolder": { extra: "" },
  "settings.memory.repo.import.done.many.withFolder": {
    count: 5,
    folder: "notes",
    extra: " (1 skipped)",
  },
  "settings.memory.repo.import.done.many.withoutFolder": { count: 5, extra: "" },
  "settings.memory.repo.inbox.many": { count: 2 },
  "settings.memory.sync.pausedConflict": { conflict: "MEMORY.md changed" },
  "settings.memory.sync.withRemote": { remote: "origin" },
  "settings.memory.sync.lastPull": { when: "5m ago" },
  "settings.memory.sync.lastPush": { when: "2m ago" },
  "settings.memory.sync.toPush": { count: 1 },
  "settings.memory.sync.toPull": { count: 1 },
  "settings.memory.sync.lastError": { error: "timeout" },
  "settings.memory.sync.paused": { conflict: "changed" },
  "settings.memory.sync.failedWithError": { error: "timeout" },
  "settings.memory.team.manyWorkspaces": { count: 2 },
  "settings.memory.team.notRead": { problem: "not a memory repo" },
  "settings.memory.team.updateFailed": { error: "timeout" },
  "settings.memory.team.updated": { when: "5m ago" },
  "settings.memory.team.draft.maxRepos": { max: 3 },
  "settings.memory.team.removeAria": { name: "Platform" },
  "settings.memory.team.fullHint": { max: 3 },
  "settings.memory.team.added": { name: "Platform" },
  "settings.memory.team.removed": { name: "Platform" },
  "settings.memory.kit.missingCount": { count: 2 },
  "settings.memory.kit.lintErrors.many": { count: 2 },
  "settings.memory.kit.warnings.many": { count: 2 },
  "settings.memory.kit.staleCount": { count: 2 },
  "settings.memory.kit.bootstrapSeeded": { when: "1/1/2026" },
  "settings.memory.kit.updated": { when: "1/1/2026" },
  "settings.memory.kit.revisions.many": { count: 2 },
  "settings.memory.kit.fileErrors.many": { count: 2 },
  "settings.memory.kit.fileWarnings.many": { count: 2 },
  "settings.memory.kit.openFile": { file: "USER.md" },
  "conversation.memoryUsed.repoWhy.user": { path: "MEMORY.md" },
  "conversation.memoryUsed.repoWhy.agent": { path: "MEMORY.md" },
  "conversation.memoryUsed.why.fromSession": { title: "Plan the launch" },
  "conversation.memoryUsed.why.confirmedTimes": { count: 3 },
  "conversation.memoryUsed.entry.kitRead": { file: "USER.md" },
  "conversation.memoryUsed.entry.repoUnavailable": { ref: "me.md, line 9" },
  "conversation.memoryUsed.entry.repoRefLine": { path: "me.md", line: "9" },
  "conversation.memoryUsed.view.toggle": { count: 3 },
  "conversation.memoryUsed.view.openFile": { file: "GAME.md" },
  "settings.connectors.identity.matchPercent": { percent: 3 },
  "settings.connectors.identity.linkedTo": { name: "name" },
  "settings.connectors.identity.confidence": { percent: 3 },
  "settings.secrets.addedLastUsed": { added: "added", lastUsed: "lastUsed" },
  "settings.secrets.sitesAria": { name: "name" },
  "settings.traces.runNumber": { number: 2 },
  "settings.traces.sessions.many": { count: 3 },
  "settings.traces.runCount.many": { count: 3 },
  "settings.traces.minutesAgo": { count: 3 },
  "settings.traces.hoursAgo": { count: 3 },
  "settings.traces.daysAgo": { count: 3 },
  "settings.traces.runtimeSeconds": { count: 3 },
  "settings.traces.runtimeMinutes": { minutes: 2, seconds: "03" },
  "settings.traces.messageFrom": { actor: "agent" },
  "settings.memory.workspace.clearSessionConfirm": { title: "Session A" },
  "settings.memory.workspace.clearWorkspaceConfirm": {
    count: 2,
    sessions: "• Session A (12345678)",
  },
  "conversation.accessProfile.buttonAria": { label: "Ask for approval" },
  "conversation.accessProfile.buttonTitleWithNotice": {
    label: "Ask for approval",
    notice: "Unavailable",
  },
};

describe("flat catalog shape", () => {
  it("exports flat object-literal shards with as const, unique keys across shards and no logic", () => {
    for (const language of LANGUAGES) {
      // The parsed shard sources in CATALOG_SHARDS order match the merged runtime catalog.
      const entries = parseCatalogShards(language);
      expect(entries, language).toEqual(Object.entries(getCatalog(language)));
      for (const [key, value] of entries) {
        expect(typeof value, `${language}:${key}`).toBe("string");
      }
    }
  });

  it("keeps the same keys in both languages (except the variable-length search terms)", () => {
    const stripVariable = (keys: string[]): string[] =>
      keys.filter((k) => !VARIABLE_LENGTH_LIST_PREFIXES.some((p) => k.startsWith(`${p}.`))).sort();
    expect(stripVariable(Object.keys(getCatalog("es-ES")))).toEqual(
      stripVariable(Object.keys(getCatalog("en"))),
    );
    // Behavior preserved: English contributes no extra terms, Spanish contributes eight.
    expect(translateList("en", "settings.navigation.searchTerms.appearance")).toEqual([]);
    expect(translateList("es-ES", "settings.navigation.searchTerms.appearance")).toHaveLength(8);
  });

  it("keeps only the declared TypeScript shards per language, with no JSON copies or imports pointing at them", () => {
    expect(readdirSync(localesDir).sort()).toEqual([...LANGUAGES].sort());
    const expectedShards = CATALOG_SHARDS.map((shard) => `${shard}.ts`).sort();
    for (const language of LANGUAGES) {
      expect(readdirSync(new URL(`${language}/`, localesDir)).sort(), language).toEqual(
        expectedShards,
      );
    }
    // No renderer source may still reference a locales JSON catalog. The pattern is split
    // so this test's own source text does not match it.
    const jsonCatalogRef = new RegExp("locales/(en|es-ES)(/[a-z-]+)?\\." + "json");
    for (const text of sourceTextsUnder(new URL("../../", import.meta.url))) {
      expect(text.match(jsonCatalogRef)).toBeNull();
    }
  });
});

describe("catalog Unicode", () => {
  it("stores every string in NFC in both languages", () => {
    for (const language of LANGUAGES) {
      for (const [key, value] of Object.entries(getCatalog(language))) {
        expect(value.normalize("NFC"), `${language}:${key}`).toBe(value);
      }
    }
  });
});

describe("template parameter contract", () => {
  it("uses the same parameter names in both languages for every key", () => {
    const en = getCatalog("en");
    const es = getCatalog("es-ES");
    for (const key of Object.keys(en)) {
      expect(paramNames(es[key] ?? ""), key).toEqual(paramNames(en[key]));
    }
  });

  it("declares sample params for exactly the keys whose templates reference params", () => {
    for (const language of LANGUAGES) {
      const catalog = getCatalog(language);
      const templateParamKeys = Object.keys(catalog)
        .filter((k) => /\{[A-Za-z0-9_]+\}/.test(catalog[k]))
        .filter((k) => !(RICH_TEXT_KEYS as readonly string[]).includes(k))
        .sort();
      expect(Object.keys(SAMPLE_PARAMS).sort(), language).toEqual(templateParamKeys);
    }
  });

  it("resolves every template key with no leftover {param} and non-empty output", () => {
    for (const language of LANGUAGES) {
      for (const key of Object.keys(SAMPLE_PARAMS) as CatalogParamKey[]) {
        const out = resolveRef(language, { key, params: SAMPLE_PARAMS[key] });
        expect(out, `${language}:${key}`).not.toMatch(/\{[A-Za-z0-9_]+\}/);
        expect(out.trim(), `${language}:${key}`).not.toBe("");
      }
    }
  });

  it("keeps plain (no-param) keys free of {param} markers so t(key) never leaks braces", () => {
    for (const language of LANGUAGES) {
      const catalog = getCatalog(language);
      const paramKeys = new Set<string>(Object.keys(SAMPLE_PARAMS));
      for (const [key, value] of Object.entries(catalog)) {
        if (paramKeys.has(key)) continue;
        if ((RICH_TEXT_KEYS as readonly string[]).includes(key)) continue;
        expect(value, `${language}:${key}`).not.toMatch(/\{[A-Za-z0-9_]+\}/);
      }
    }
  });

  it("inserts values literally, preserving braces, dollar signs and special characters", () => {
    const tricky = 'a{b}$&\'$`$${x}\n"quoted"';
    expect(interpolate("Value: {v}!", { v: tricky })).toBe(`Value: ${tricky}!`);
    expect(interpolate("{a} and {b}", { a: "$&", b: "{c}" })).toBe("$& and {c}");
    // Both languages may place the same named params in a different order.
    expect(interpolate("{b} then {a}", { a: "1", b: "2" })).toBe("2 then 1");
  });

  it("throws when a template references a param that was not provided", () => {
    expect(() => interpolate("Hello {name}", {})).toThrow(/name/);
  });
});

describe("ordered lists", () => {
  it("reads every declared list back in numeric order", () => {
    for (const prefix of CATALOG_LIST_PREFIXES) {
      for (const language of LANGUAGES) {
        const list = translateList(language, prefix);
        for (const line of list) expect(line.trim(), `${language}:${prefix}`).not.toBe("");
      }
    }
  });

  it("keeps the greeting lines in order in both languages", () => {
    expect(translateList("en", "onboarding.script.greeting")).toEqual([
      "Initializing...",
      "Systems online.",
      "I'm your open-source AI super app: one workspace for tools, files, memory, agents, and automation.",
    ]);
    expect(translateList("es-ES", "onboarding.script.greeting")).toEqual([
      "Inicializando...",
      "Sistemas en línea.",
      "Soy tu superapp de IA de código abierto: un solo espacio de trabajo para herramientas, archivos, memoria, agentes y automatización.",
    ]);
  });

  it("keeps flow-indexed lists the same length in both languages", () => {
    for (const prefix of CATALOG_LIST_PREFIXES) {
      if ((VARIABLE_LENGTH_LIST_PREFIXES as readonly string[]).includes(prefix)) continue;
      expect(translateList("es-ES", prefix).length, prefix).toBe(
        translateList("en", prefix).length,
      );
    }
  });
});

describe("former function entries keep their exact visible output", () => {
  const resolve = (language: (typeof LANGUAGES)[number], ref: CatalogRef) =>
    resolveRef(language, ref);

  it("saveMoreReferences interpolates the count", () => {
    for (const [count, enText, esText] of [
      [1, "Save 1 more", "Guarda 1 más"],
      [3, "Save 3 more", "Guarda 3 más"],
      [0, "Save 0 more", "Guarda 0 más"],
    ] as const) {
      expect(translate("en", "onboarding.controls.saveMoreReferences", { count })).toBe(enText);
      expect(translate("es-ES", "onboarding.controls.saveMoreReferences", { count })).toBe(esText);
    }
  });

  it("confirmName picks the named or fallback variant", () => {
    expect(resolve("en", confirmNameRef("Nova"))).toBe(
      "Nova. Great choice. I'll carry that into every conversation.",
    );
    expect(resolve("en", confirmNameRef(""))).toBe("I'll go by CoWork. Ready when you are.");
    expect(resolve("es-ES", confirmNameRef("Nova"))).toBe(
      "Nova. Buena elección. Lo tendré en cuenta en cada conversación.",
    );
    expect(resolve("es-ES", confirmNameRef(""))).toBe("Me llamo CoWork. Listo cuando tú lo estés.");
  });

  it("importOffer handles empty, one and many detected names per language", () => {
    const cases: [readonly string[], string, string][] = [
      [
        [],
        "I found another agent on this Mac. Want to bring your instructions, memory and skills along?",
        "He encontrado otro agente en este Mac. ¿Quieres traer tus instrucciones, memoria y skills?",
      ],
      [
        ["Hermes Agent"],
        "I found Hermes Agent on this Mac. Want to bring your instructions, memory and skills along?",
        "He encontrado Hermes Agent en este Mac. ¿Quieres traer tus instrucciones, memoria y skills?",
      ],
      [
        ["Hermes Agent", "Cursor"],
        "I found Hermes Agent and Cursor on this Mac. Want to bring your instructions, memory and skills along?",
        "He encontrado Hermes Agent y Cursor en este Mac. ¿Quieres traer tus instrucciones, memoria y skills?",
      ],
      [
        ["A", "B", "C"],
        "I found A, B and C on this Mac. Want to bring your instructions, memory and skills along?",
        "He encontrado A, B y C en este Mac. ¿Quieres traer tus instrucciones, memoria y skills?",
      ],
    ];
    for (const [names, enText, esText] of cases) {
      expect(resolve("en", importOfferRef(names))).toBe(enText);
      expect(resolve("es-ES", importOfferRef(names))).toBe(esText);
    }
  });

  it("llmSelected answers every known provider and falls back for unknown ones", () => {
    const providers = [
      "anthropic",
      "openai",
      "gemini",
      "ollama",
      "openai-compatible",
      "openrouter",
      "bedrock",
      "groq",
      "xai",
      "deepseek",
      "kimi",
      "nano-gpt",
      "opencode-go",
      "zai",
      "minimax",
    ];
    for (const language of LANGUAGES) {
      const fallback = llmSelectedLine(language, "__unknown__");
      expect(fallback.trim()).not.toBe("");
      for (const provider of providers) {
        const line = llmSelectedLine(language, provider);
        expect(line.trim(), `${language}:${provider}`).not.toBe("");
        expect(line, `${language}:${provider} must not hit the fallback`).not.toBe(fallback);
      }
    }
    expect(llmSelectedLine("en", "anthropic")).toBe("Claude. That's a good match for us.");
    expect(llmSelectedLine("en", "__unknown__")).toBe("Good choice.");
    expect(llmSelectedLine("es-ES", "anthropic")).toBe(
      "Claude. Es una buena combinación para nosotros.",
    );
    expect(llmSelectedLine("es-ES", "__unknown__")).toBe("Buena elección.");
  });

  it("accountSignin and signInFailed interpolate the label", () => {
    expect(translate("en", "onboarding.script.accountSignin", { label: "OpenRouter" })).toBe(
      "Finish signing in to OpenRouter in your browser...",
    );
    expect(translate("es-ES", "onboarding.script.accountSignin", { label: "OpenRouter" })).toBe(
      "Termina de iniciar sesión en OpenRouter en tu navegador...",
    );
    expect(translate("en", "onboarding.script.signInFailed", { label: "OpenRouter" })).toBe(
      "OpenRouter sign-in failed",
    );
    expect(translate("es-ES", "onboarding.script.signInFailed", { label: "OpenRouter" })).toBe(
      "Error al iniciar sesión en OpenRouter",
    );
  });

  it("recapIntro, finalTryPrompt and completion pick variants by name", () => {
    expect(resolve("en", recapIntroRef("Nova"))).toBe("Quick recap, Nova, before we begin.");
    expect(resolve("en", recapIntroRef(""))).toBe("Quick recap, before we begin.");
    expect(resolve("es-ES", recapIntroRef("Nova"))).toBe("Resumen rápido, Nova, antes de empezar.");
    expect(resolve("es-ES", recapIntroRef(""))).toBe("Resumen rápido, antes de empezar.");

    expect(resolve("en", finalTryPromptRef("Nova"))).toBe(
      "Nova is ready. Give me one quick prompt by voice or text.",
    );
    expect(resolve("en", finalTryPromptRef(""))).toBe(
      "CoWork is ready. Give me one quick prompt by voice or text.",
    );
    expect(resolve("es-ES", finalTryPromptRef(""))).toBe(
      "CoWork está listo. Dame un prompt rápido por voz o por texto.",
    );

    expect(resolve("en", completionRef("Nova"))).toBe(
      "All set, Nova. Tell me what you want done, or just talk with me.",
    );
    expect(resolve("en", completionRef(""))).toBe(
      "All set. Tell me what you want done, or just talk with me.",
    );
    expect(resolve("es-ES", completionRef("Nova"))).toBe(
      "Todo listo, Nova. Dime qué quieres hacer, o simplemente habla conmigo.",
    );
    expect(resolve("es-ES", completionRef(""))).toBe(
      "Todo listo. Dime qué quieres hacer, o simplemente habla conmigo.",
    );
  });

  it("continuingIn and useModelOnThisComputer interpolate", () => {
    expect(translate("en", "onboarding.steps.styleImplications.continuingIn", { seconds: 4 })).toBe(
      "Continuing in 4s...",
    );
    expect(
      translate("es-ES", "onboarding.steps.styleImplications.continuingIn", { seconds: 1 }),
    ).toBe("Continuando en 1s...");
    expect(translate("en", "onboarding.providers.useModelOnThisComputer", { model: "qwen3" })).toBe(
      "Use qwen3 on this computer",
    );
    expect(
      translate("es-ES", "onboarding.providers.useModelOnThisComputer", { model: "qwen3" }),
    ).toBe("Usar qwen3 en este ordenador");
  });

  it("recap summaries interpolate and join lists like before", () => {
    expect(
      translate("en", "onboarding.recap.providerBadgeAriaLabel", { name: "Claude", access: "API" }),
    ).toBe("Model access: Claude, API");
    expect(
      translate("es-ES", "onboarding.recap.providerBadgeAriaLabel", {
        name: "Claude",
        access: "API",
      }),
    ).toBe("Acceso al modelo: Claude, API");
    expect(translate("en", "onboarding.recap.modelAccessDescription", { access: "API" })).toBe(
      "API. This route powers the same CoWork tools, memory, and workflows.",
    );
    expect(translate("es-ES", "onboarding.recap.modelAccessDescription", { access: "API" })).toBe(
      "API. Esta ruta potencia las mismas herramientas, memoria y flujos de trabajo de CoWork.",
    );

    // timeDrainsSummary joins with a plain ", " in both languages, including the empty list.
    expect(translate("en", "onboarding.recap.timeDrainsSummary", { drains: [].join(", ") })).toBe(
      "Time drains: ",
    );
    expect(
      translate("en", "onboarding.recap.timeDrainsSummary", {
        drains: ["Research", "Writing"].join(", "),
      }),
    ).toBe("Time drains: Research, Writing");
    expect(
      translate("es-ES", "onboarding.recap.timeDrainsSummary", {
        drains: ["Research", "Writing"].join(", "),
      }),
    ).toBe("Drenajes de tiempo: Research, Writing");

    expect(
      translate("en", "onboarding.recap.workStyleSummary", { label: "Structured planning" }),
    ).toBe("Work style: Structured planning");
    expect(
      translate("es-ES", "onboarding.recap.workStyleSummary", { label: "Structured planning" }),
    ).toBe("Estilo de trabajo: Structured planning");
    expect(translate("en", "onboarding.recap.voiceSummary", { label: "Enabled" })).toBe(
      "Voice: Enabled",
    );
    expect(translate("es-ES", "onboarding.recap.voiceSummary", { label: "Enabled" })).toBe(
      "Voz: Enabled",
    );
  });

  it("assistantTraitsSummary keeps the 0/1/2/many variants and per-language joining", () => {
    const cases: [readonly string[], string, string][] = [
      [[], "Direct, capable, and adaptive to the work.", "Directo, capaz y adaptable al trabajo."],
      [["A"], "A.", "A."],
      [["A", "B"], "A and B.", "A y B."],
      [["A", "B", "C"], "A, B, and C.", "A, B y C."],
      [["A", "B", "C", "D"], "A, B, C, and D.", "A, B, C y D."],
    ];
    for (const [labels, enText, esText] of cases) {
      expect(assistantTraitsSummaryText("en", labels)).toBe(enText);
      expect(assistantTraitsSummaryText("es-ES", labels)).toBe(esText);
    }
  });

  it("setupWizardCompletedOn and composerOtherShortcut interpolate", () => {
    expect(
      translate("en", "settings.appearance.setupWizardCompletedOn", { date: "January 1, 2026" }),
    ).toBe("Completed on January 1, 2026.");
    expect(
      translate("es-ES", "settings.appearance.setupWizardCompletedOn", { date: "January 1, 2026" }),
    ).toBe("Completado el January 1, 2026.");
    expect(
      translate("en", "settings.appearance.composerOtherShortcut", { shortcut: "Ctrl+Enter" }),
    ).toBe("Ctrl+Enter does the other one. Queued messages can be edited until they start.");
    expect(
      translate("en", "settings.appearance.composerOtherShortcut", { shortcut: "⌘Enter" }),
    ).toBe("⌘Enter does the other one. Queued messages can be edited until they start.");
    expect(
      translate("es-ES", "settings.appearance.composerOtherShortcut", { shortcut: "Ctrl+Enter" }),
    ).toBe(
      "Ctrl+Enter hace lo contrario. Los mensajes en cola se pueden editar hasta que empiecen a ejecutarse.",
    );
  });

  it("keeps rich-text markers for the components to render", () => {
    for (const language of LANGUAGES) {
      const template = getCatalog(language)["settings.appearance.developerDesktop"];
      expect(paramNames(template)).toEqual(["command", "logsDir"]);
      expect(paramNames(getCatalog(language)["conversationPanel.saveSkill.saved"])).toEqual([
        "command",
        "version",
      ]);
    }
  });
});

describe("verbatim English and data preservation", () => {
  it("pins the migrated English copy", () => {
    expect(translate("en", "onboarding.controls.back")).toBe("Back");
    expect(translate("en", "onboarding.script.askName")).toBe(
      "Before we start, what should I call myself?",
    );
    expect(translate("en", "onboarding.script.startingYourTask")).toBe("Starting your task…");
    expect(translate("en", "onboarding.finalTry.inputPlaceholder")).toBe(
      "Describe a task for your workspace…",
    );
    expect(translate("en", "onboarding.firstTask.workspaceChanged")).toBe(
      "The workspace changed. Review your request before starting it in this workspace.",
    );
    expect(translate("en", "settings.appearance.appearanceHeading")).toBe("Appearance");
    expect(translate("en", "settings.navigation.heading")).toBe("Settings");
    expect(translate("en", "settings.navigation.searchPlaceholder")).toBe("Search settings...");
    expect(translate("en", "settings.navigation.tabs.appearance")).toBe("Appearance");
    expect(translate("en", "settings.navigation.tabs.system")).toBe("System & Security");
    expect(translate("en", "settings.navigation.groups.AI & Models")).toBe("AI & Models");
  });

  it("keeps interpolated data, commands and protocol values untouched in both languages", () => {
    for (const language of LANGUAGES) {
      expect(translate(language, "onboarding.script.ollamaNotRunning")).toContain(
        "`ollama pull qwen3`",
      );
      expect(
        translateList(language, "onboarding.voice.microphonePermissionHelp").join(" "),
      ).toContain("`npm run dev`");
      expect(
        translate(language, "onboarding.providers.useModelOnThisComputer", { model: "qwen3" }),
      ).toContain("qwen3");
    }
  });
});

describe("catalog registry and helpers", () => {
  it("serves both supported languages and falls back to English", () => {
    expect(Object.keys(catalogs).sort()).toEqual(["en", "es-ES"]);
    expect(getCatalog("en")).toBe(catalogs.en);
    expect(getCatalog("es-ES")).toBe(catalogs["es-ES"]);
    expect(getCatalog("fr-FR" as never)).toBe(catalogs.en);
  });

  it("reports the Appearance section labels used as search terms", () => {
    const labels = appearanceSectionLabels("en");
    expect(labels).toHaveLength(13);
    expect(labels[0]).toBe("Setup Wizard");
    expect(labels).toContain("Language");
    expect(appearanceSectionLabels("es-ES")).toContain("Idioma");
  });
});
