/**
 * English (source) catalog for the native desktop UI emitted by the main process:
 * application menu, tray, quick input, browser menus, dialogs and notifications.
 *
 * Flat module: one object literal of string values with `as const`. Dots are part
 * of the literal key; there are no nested objects, arrays, functions, imports or
 * logic. Dynamic text is a template with named parameters (`{name}`); both
 * languages use the same parameter names and the API inserts values literally.
 * Conditional copy (singular/plural) lives under separate flat keys (`.one` /
 * `.many`) and the consumer picks the key. `en` is the source of truth: key and
 * parameter types are derived from this catalog in `../catalog`.
 *
 * Values here must stay verbatim English: several are matched against the
 * shared run-outcome copy (see `../outcome-copy`) and existing tests assert
 * them exactly.
 */
export default {
  // Application menu (macOS menu bar). Role items are localized by macOS itself.
  "menu.app.checkForUpdates": "Check for Updates...",
  "menu.app.settings": "Settings...",
  "menu.file": "File",
  "menu.file.newTask": "New Task",
  "menu.edit": "Edit",
  "menu.view": "View",
  "menu.window": "Window",
  "menu.help.github": "CoWork OS on GitHub",

  // Tray menu and status line.
  "tray.quickTask": "Quick Task...",
  "tray.newTask": "New Task...",
  "tray.workspaces": "Workspaces",
  "tray.noWorkspaces": "No workspaces",
  "tray.channels": "Channels",
  "tray.noChannels": "No channels configured",
  "tray.hideWindow": "Hide Window",
  "tray.showWindow": "Show Window",
  "tray.settings": "Settings...",
  "tray.about": "About CoWork OS",
  "tray.checkForUpdates": "Check for Updates...",
  "tray.quit": "Quit CoWork OS",
  "tray.status.working.one": "Working on {count} task",
  "tray.status.working.many": "Working on {count} tasks",
  "tray.status.channelsConnected.one": "{count} channel connected",
  "tray.status.channelsConnected.many": "{count} channels connected",
  "tray.status.chroniclePausedPrefix": "Chronicle paused • ",
  "tray.status.chroniclePaused": "Chronicle paused",
  "tray.status.ready": "Ready",
  "tray.chronicle.resume": "Resume Chronicle",
  "tray.chronicle.pause": "Pause Chronicle",
  "tray.liveSession.title": "Live session",
  "tray.liveSession.unavailable": "Live session isn't available in this build.",

  // Quick input window (floating quick task box).
  "quickInput.windowTitle": "Quick Task",
  "quickInput.close": "Close",
  "quickInput.copyResponse": "Copy Response",
  "quickInput.openInMain": "Open in Main App",
  "quickInput.newTask": "New Task",
  "quickInput.send": "Send",
  "quickInput.placeholder": "Ask anything...",
  "quickInput.processing": "Processing...",
  "quickInput.thinking": "Thinking",
  "quickInput.you": "You:",
  "quickInput.step": "**Step {id}:**",
  "quickInput.plan": "**Plan:**",
  "quickInput.createTaskFailed": "Failed to create task: {error}",
  "quickInput.unknownError": "Unknown error",

  // In-app browser page context menu.
  "browser.context.noSpellingSuggestions": "No spelling suggestions",
  "browser.context.addToDictionary": "Add to Dictionary",
  "browser.context.openLinkInNewTab": "Open Link in New Tab",
  "browser.context.openLinkInBackgroundTab": "Open Link in Background Tab",
  "browser.context.openLinkInBrowser": "Open Link in Browser",
  "browser.context.copyLinkAddress": "Copy Link Address",
  "browser.context.copyImage": "Copy Image",
  "browser.context.copyImageAddress": "Copy Image Address",
  "browser.context.openImageInNewTab": "Open Image in New Tab",
  "browser.context.saveImageToWorkspace": "Save Image to Workspace",
  "browser.context.undo": "Undo",
  "browser.context.redo": "Redo",
  "browser.context.cut": "Cut",
  "browser.context.copy": "Copy",
  "browser.context.paste": "Paste",
  "browser.context.selectAll": "Select All",
  "browser.context.theWeb": "the web",
  "browser.context.searchFor": 'Search {engine} for "{text}"',
  "browser.context.askCowork": "Ask CoWork About This",
  "browser.context.back": "Back",
  "browser.context.forward": "Forward",
  "browser.context.reload": "Reload",
  "browser.context.annotate": "Annotate This Element",
  "browser.context.screenshot": "Take Screenshot",
  "browser.context.inspectElement": "Inspect Element",

  // In-app browser toolbar menu.
  "browser.toolbar.annotateScreenshot": "Annotate screenshot",
  "browser.toolbar.saveScreenshot": "Save screenshot",
  "browser.toolbar.openInSystemBrowser": "Open in system browser",
  "browser.toolbar.appearance": "Appearance",
  "browser.toolbar.matchApp": "Match app",
  "browser.toolbar.light": "Light",
  "browser.toolbar.dark": "Dark",
  "browser.toolbar.pageSize": "Page size",
  "browser.toolbar.fitToPanel": "Fit to panel",
  "browser.toolbar.elementOutlines": "Element outlines",
  "browser.toolbar.diagnostics": "Diagnostics",

  // Desktop notifications raised by the app itself.
  "notifications.completion.finished": "Finished",
  "notifications.completion.done": "The task is done.",
  "notifications.cron.scheduledTask": "Scheduled Task",
  // Run-outcome labels, keyed by their English form in `../outcome-copy`.
  "notifications.outcome.stopping": "Stopping",
  "notifications.outcome.cancelled": "Cancelled",
  "notifications.outcome.failed": "Failed",
  "notifications.outcome.interrupted": "Interrupted",
  "notifications.outcome.needsAttention": "Needs attention",
  "notifications.outcome.verifying": "Verifying",
  "notifications.outcome.waiting": "Waiting",
  "notifications.outcome.inProgress": "In progress",
  "notifications.outcome.verificationFailed": "Verification failed",
  "notifications.outcome.verificationUnavailable": "Verification unavailable",
  "notifications.outcome.partlyDone": "Partly done",
  "notifications.outcome.completed": "Completed",
  "notifications.outcome.unverified": "Unverified",
  "notifications.outcome.unknown": "Unknown outcome",
  // Outcome follow-up guidance, keyed by its English form in `../outcome-copy`.
  "notifications.followUp.legacy": "Review this older result before relying on it.",
  "notifications.followUp.reconcile": "Check whether the change took effect before trying again.",
  "notifications.followUp.retryVerification": "Review the evidence and retry verification.",
  "notifications.followUp.resume": "Review the last step before resuming.",
  "notifications.followUp.pendingApproval": "Review the pending approval.",
  "notifications.followUp.respond": "Respond in the task to continue.",
  "notifications.followUp.recordedChange":
    "A change was recorded before the task stopped. Check it, then send a follow-up for any remaining work.",
  "notifications.followUp.approvalClosed":
    "The approval is closed. Review the request before starting again.",
  "notifications.followUp.reviewWhatHappened": "Review what happened before continuing.",
  "notifications.followUp.providerRefusal": "Review the model's response before continuing.",
  "notifications.followUp.providerEmpty": "The model returned no answer. Check the last step.",
  "notifications.followUp.providerMalformed":
    "The model returned an invalid answer. Review the last step.",
  "notifications.followUp.providerTransport":
    "The provider connection failed. Check the last step before retrying.",
  "notifications.followUp.contractUnmet":
    "The required change was not confirmed. Check the target before retrying.",
  "notifications.followUp.budgetExhausted":
    "The run reached its limit. Review the available work before continuing.",
  "notifications.followUp.providerQuota": "Check the model provider's usage limit before retrying.",
  "notifications.followUp.dependencyUnavailable":
    "Check the unavailable dependency before retrying.",
  "notifications.followUp.missingRequirements": "Review the missing requirements.",
  "notifications.followUp.outstandingVerification": "Review the outstanding verification checks.",
  "notifications.followUp.availableWork": "Review the available work and remaining steps.",
  "notifications.followUp.taskDetails": "Review the task for details.",

  // Native dialogs shown by the main process.
  "dialog.quit.buttonQuit": "Quit",
  "dialog.quit.buttonCancel": "Cancel",
  "dialog.quit.message": "Quit CoWork OS while it is working?",
  "dialog.quit.detail.one":
    "1 task is still running and will stop. You can turn this question off in Settings > System & Security.",
  "dialog.quit.detail.many":
    "{count} tasks are still running and will stop. You can turn this question off in Settings > System & Security.",
  "dialog.leaveSite.message": "Leave site?",
  "dialog.leaveSite.detail": "Changes you made may not be saved.",
  "dialog.leaveSite.closeTab": "Close Tab",
  "dialog.leaveSite.leave": "Leave",
  "dialog.leaveSite.stay": "Stay",
  "dialog.page.ok": "OK",
  "dialog.page.cancel": "Cancel",
  "dialog.page.pageSays": "This page says",
  "dialog.page.hostSays": "{host} says",
  "dialog.mcpInstall.title": "Confirm MCP server installation",
  "dialog.mcpInstall.message": 'Install "{name}" from the online registry?',
  "dialog.mcpInstall.publisher": "Publisher: {publisher}",
  "dialog.mcpInstall.unknownPublisher": "unknown",
  "dialog.mcpInstall.transport": "Transport: {transport}",
  "dialog.mcpInstall.cancel": "Cancel",
  "dialog.mcpInstall.installAndRun": "Install and run",
  "dialog.mcpInstall.commandThatWillRun": "Command that will run:",
  "dialog.mcpInstall.endpoint": "Endpoint:",
  "dialog.mcpInstall.envVarsSet": "Environment variables set:",
  "dialog.mcpInstall.registryWarning":
    "This command comes from the online MCP registry, not from CoWork OS, and will run with the same privileges as the app.",
  "dialog.keychainMismatch.title": "Settings can't be saved",
  "dialog.keychainMismatch.message":
    "CoWork OS can't use the Keychain key that encrypted your settings, so changes won't be saved to avoid losing them. Allow CoWork OS access to \"CoWork OS Safe Storage\" in Keychain Access and relaunch. To start over with the current key, relaunch with COWORK_ACCEPT_NEW_KEYCHAIN_KEY=1; unreadable settings are archived, not deleted.",
  "dialog.profileError.title": "CoWork OS cannot open this profile",
  "dialog.dreamReview.title.one": "Memory: 1 change to review",
  "dialog.dreamReview.title.many": "Memory: {count} changes to review",
  "dialog.dreamReview.messageFallback":
    "Dreaming suggested changes to your memory folder. Accept or reject them in Settings > Memory > Review.",
  "dialog.migration.title": "Configuration Migrated",
  "dialog.migration.message": "Your API credentials have been migrated",
  "dialog.migration.detailIntro":
    "The following credentials were migrated from your .env file to secure Settings storage:",
  "dialog.migration.detailRenamed":
    "Your .env file has been renamed to .env.migrated. You can safely delete it after verifying your settings work correctly.",
  "dialog.migration.detailReview": "Open Settings (gear icon) to review your configuration.",
  "dialog.migration.ok": "OK",
  "dialog.keyRotation.createKey": "Create new key",
  "dialog.keyRotation.cancel": "Cancel",
  "dialog.keyRotation.message": "Create a new agent identity key?",
  "dialog.keyRotation.detail":
    "Sites verify CoWork's signatures with the key in your published directory. Publish the new directory before sites see the new key; the old key stays listed for 7 days.",
  "dialog.credentialFill.code": "Fill a verification code?",
  "dialog.credentialFill.payment": "Fill this payment card?",
  "dialog.credentialFill.address": "Fill this saved address?",
  "dialog.credentialFill.login": "Fill this saved login?",
  "dialog.credentialFill.detailDestination": "Destination: {origin}",
  "dialog.credentialFill.detailItem": "Saved item: {label}",
  "dialog.credentialFill.detailPayment":
    "This enters card details only. It does not approve placing an order.",
  "dialog.credentialFill.detailFields": "The saved fields will be entered on this site only.",
  "dialog.credentialFill.fill": "Fill",
  "dialog.credentialFill.cancel": "Cancel",
  "dialog.credentialFill.touchIdCode": "fill a verification code on {host}",
  "dialog.credentialFill.touchIdLogin": "fill a login on {host}",
  "dialog.pickPasswordExport": "Choose a password export",
  "dialog.pickCookiesFile": "Choose a cookies.txt file",
  "dialog.selectWorkspaceFolder": "Select Workspace Folder",
  "dialog.selectFilesToUpload": "Select Files to Upload",
  "dialog.confirmCancel": "Cancel",
} as const;
