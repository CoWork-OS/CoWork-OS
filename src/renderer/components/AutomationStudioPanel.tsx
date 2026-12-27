import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  RoutineWorkflowDefinition,
  RoutineWorkflowNode,
  RoutineWorkflowRunRecord,
  RoutineWorkflowStepRecord,
  RoutineWorkflowTemplate,
  WorkflowCapabilities,
  WorkflowFieldDefinition,
  WorkflowInputValue,
  WorkflowOperationDefinition,
  WorkflowValidationResult,
} from "../../shared/routine-workflow";
import { ROUTINE_WORKFLOW_VERSION } from "../../shared/routine-workflow";
import type { CronJob, CronRunHistoryEntry } from "../../electron/cron/types";
import type { EventTrigger, TriggerHistoryEntry } from "../../electron/triggers/types";
import type { Routine, RoutineRun } from "../../electron/routines/types";
import type { HookMappingData } from "../../shared/types";
import {
  buildAutomationActivity,
  buildAutomationLibrary,
  hookMappingRevision,
  type AutomationKind,
  type AutomationLibraryItem,
  type AutomationOwner,
} from "./automation-library";
import {
  AlertTriangleIcon,
  BotIcon,
  CalendarIcon,
  CheckIcon,
  CodeIcon,
  FileIcon,
  MessageIcon,
  PlayIcon,
  SearchIcon,
  SlidersIcon,
  TrashIcon,
  ZapIcon,
} from "./LineIcons";
import {
  builderFlowSignature,
  keepUnsavedBuilderDraft,
  takeUnsavedBuilderDraft,
} from "./automation-builder-draft";
import {
  createTranslator,
  resolveRef,
  translate,
  type CatalogRef,
  type CatalogStringKey,
  type Translator,
} from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { getLanguage, type SupportedLanguage } from "../i18n";
import "./automation-studio.css";

type StudioView = "discover" | "library" | "builder" | "activity";
type UnavailableSource =
  | "routineActivity"
  | "scheduledTasks"
  | "eventTriggers"
  | "webhooks"
  | "activeProfile";
export type PendingConnection = { sourceNodeId: string; sourcePort: "true" | "false" };

type RoutineSummary = {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  workspaceId: string;
  workflow?: RoutineWorkflowDefinition;
  activeWorkflowVersionId?: string;
  updatedAt: number;
};

type WorkspaceSummary = { id: string; name: string; path?: string };

type WorkflowSecretSummary = {
  id: string;
  name: string;
  configured: true;
  createdAt: number;
  updatedAt: number;
};

type TestResult = {
  run: RoutineWorkflowRunRecord;
  steps: RoutineWorkflowStepRecord[];
};

type SelectedRoutineDetail = {
  id: string;
  routine: Routine;
} | null;

type WorkflowRunSteps = {
  runId: string;
  steps: RoutineWorkflowStepRecord[];
  error?: string;
};

const STARTER_OUTPUT_HINTS: Record<string, string[]> = {
  "starter.manual": ["timestamp", "source"],
  "starter.schedule": ["timestamp", "scheduledAt", "jobId"],
  "starter.gmail_message": [
    "messageId",
    "threadId",
    "subject",
    "from",
    "to",
    "body",
    "attachments",
  ],
  "starter.chat_message": ["spaceName", "sender", "text", "messageId"],
  "starter.chat_mention": ["spaceName", "sender", "text", "messageId"],
  "starter.chat_reaction": ["spaceName", "sender", "reaction", "messageId"],
  "starter.chat_member_joined": ["spaceName", "member"],
  "starter.sheet_changed": ["spreadsheetId", "spreadsheetName", "range", "actor", "values"],
  "starter.drive_item_added": ["id", "name", "mimeType", "webViewLink", "folderId"],
  "starter.drive_file_edited": ["id", "name", "modifiedTime", "webViewLink"],
  "starter.drive_folder_item_edited": ["id", "name", "modifiedTime", "folderId"],
  "starter.meeting_relative": ["summary", "description", "attendees", "organizer", "start", "end"],
  "starter.meeting_outputs_ready": ["meetingTitle", "content", "notesUrl", "transcriptUrl"],
  "starter.form_response": ["formId", "responseId", "answers", "respondentEmail"],
};

const CATEGORY_ICON: Record<string, typeof ZapIcon> = {
  Starters: ZapIcon,
  AI: BotIcon,
  "AI actions": BotIcon,
  Tools: SlidersIcon,
  NotebookLM: FileIcon,
  Gmail: MessageIcon,
  Chat: MessageIcon,
  Sheets: CodeIcon,
  Drive: FileIcon,
  Calendar: CalendarIcon,
  Docs: FileIcon,
  Tasks: CheckIcon,
  CoWork: BotIcon,
  Integrations: CodeIcon,
};

const VIEW_LABEL_KEY: Record<StudioView, CatalogStringKey> = {
  discover: "settings.automationStudio.viewLabels.discover",
  library: "settings.automationStudio.viewLabels.library",
  builder: "settings.automationStudio.viewLabels.builder",
  activity: "settings.automationStudio.viewLabels.activity",
};

const KIND_LABEL_KEY: Record<AutomationKind, CatalogStringKey> = {
  prompt: "settings.automationStudio.kindLabels.prompt",
  structured: "settings.automationStudio.kindLabels.structured",
  cron: "settings.automationStudio.kindLabels.cron",
  event: "settings.automationStudio.kindLabels.event",
  webhook: "settings.automationStudio.kindLabels.webhook",
};

const SOURCE_LABEL_KEY: Record<UnavailableSource, CatalogStringKey> = {
  routineActivity: "settings.automationStudio.sourceLabels.routineActivity",
  scheduledTasks: "settings.automationStudio.sourceLabels.scheduledTasks",
  eventTriggers: "settings.automationStudio.sourceLabels.eventTriggers",
  webhooks: "settings.automationStudio.sourceLabels.webhooks",
  activeProfile: "settings.automationStudio.sourceLabels.activeProfile",
};

// Run/execution statuses with a catalog label; anything else keeps its raw
// identifier with underscores read as spaces (the old fallback in both languages).
const STATUS_LABEL_KEY: Record<string, CatalogStringKey> = {
  queued: "settings.automationStudio.status.queued",
  running: "settings.automationStudio.status.running",
  waiting_for_approval: "settings.automationStudio.status.waitingForApproval",
  completed: "settings.automationStudio.status.completed",
  partial_success: "settings.automationStudio.status.partialSuccess",
  failed: "settings.automationStudio.status.failed",
  cancelled: "settings.automationStudio.status.cancelled",
  canceled: "settings.automationStudio.status.canceled",
  pending: "settings.automationStudio.status.pending",
  ready: "settings.automationStudio.status.ready",
  retrying: "settings.automationStudio.status.retrying",
  skipped: "settings.automationStudio.status.skipped",
  needs_user_action: "settings.automationStudio.status.needsUserAction",
  ok: "settings.automationStudio.status.ok",
  error: "settings.automationStudio.status.error",
  timeout: "settings.automationStudio.status.timeout",
  unknown: "settings.automationStudio.status.unknown",
  success: "settings.automationStudio.status.success",
  none: "settings.automationStudio.status.none",
  sent: "settings.automationStudio.status.sent",
  responded: "settings.automationStudio.status.responded",
  dead_letter: "settings.automationStudio.status.deadLetter",
  fired: "settings.automationStudio.status.fired",
  needs_attention: "settings.automationStudio.status.needsAttention",
};

const NODE_KIND_KEY: Record<string, CatalogStringKey> = {
  starter: "settings.automationStudio.nodeKind.starter",
  action: "settings.automationStudio.nodeKind.action",
  ai: "settings.automationStudio.nodeKind.ai",
  condition: "settings.automationStudio.nodeKind.condition",
  filter: "settings.automationStudio.nodeKind.filter",
  foreach: "settings.automationStudio.nodeKind.foreach",
  agent: "settings.automationStudio.nodeKind.agent",
  custom: "settings.automationStudio.nodeKind.custom",
};

// English presentation text coming from the workflow template/operation catalog
// (src/electron/routines/workflow/templates.ts and catalog.ts) mapped to its
// catalog key; unknown text stays verbatim (the old fallback in both languages).
const CATALOG_TEXT_KEY: Record<string, CatalogStringKey> = {
  "Email boosters": "settings.automationStudio.catalogText.category.emailBoosters",
  "Better meetings": "settings.automationStudio.catalogText.category.betterMeetings",
  "Tasks and action items": "settings.automationStudio.catalogText.category.tasksAndActionItems",
  "Customer connections": "settings.automationStudio.catalogText.category.customerConnections",
  "Daily unread email recap":
    "settings.automationStudio.catalogText.template.dailyUnreadEmailRecap.name",
  "Summarize unread Gmail messages each weekday. Review the recap before it is sent to Google Chat.":
    "settings.automationStudio.catalogText.template.dailyUnreadEmailRecap.description",
  "Save email attachments to Drive":
    "settings.automationStudio.catalogText.template.saveEmailAttachmentsToDrive.name",
  "Store attachments from matching Gmail messages in a Drive folder.":
    "settings.automationStudio.catalogText.template.saveEmailAttachmentsToDrive.description",
  "Meeting pre-brief": "settings.automationStudio.catalogText.template.meetingPrebrief.name",
  "Prepare a concise brief before a calendar meeting.":
    "settings.automationStudio.catalogText.template.meetingPrebrief.description",
  "Meeting follow-up and action items":
    "settings.automationStudio.catalogText.template.meetingFollowUp.name",
  "Summarize meeting outputs, create a document, and create a task.":
    "settings.automationStudio.catalogText.template.meetingFollowUp.description",
  "Create tasks from email":
    "settings.automationStudio.catalogText.template.createTasksFromEmail.name",
  "Decide whether an email contains an action and create a task when it does.":
    "settings.automationStudio.catalogText.template.createTasksFromEmail.description",
  "Notify Chat when a sheet changes":
    "settings.automationStudio.catalogText.template.notifyChatOnSheetChange.name",
  "Send a structured Chat notification for changes in a selected range.":
    "settings.automationStudio.catalogText.template.notifyChatOnSheetChange.description",
  "Notify when a file is added":
    "settings.automationStudio.catalogText.template.notifyWhenFileAdded.name",
  "Notify Chat when a new item appears in a Drive folder.":
    "settings.automationStudio.catalogText.template.notifyWhenFileAdded.description",
  "Draft replies using a reference document":
    "settings.automationStudio.catalogText.template.draftRepliesFromDocument.name",
  "Use a Drive document as context and create a Gmail draft reply.":
    "settings.automationStudio.catalogText.template.draftRepliesFromDocument.description",
  Starters: "settings.automationStudio.catalogText.operationCategory.starters",
  AI: "settings.automationStudio.catalogText.operationCategory.ai",
  "AI actions": "settings.automationStudio.catalogText.operationCategory.aiActions",
  Tools: "settings.automationStudio.catalogText.operationCategory.tools",
  Integrations: "settings.automationStudio.catalogText.operationCategory.integrations",
  Manual: "settings.automationStudio.catalogText.starter.manual.name",
  "Run on demand from CoWork.": "settings.automationStudio.catalogText.starter.manual.description",
  "On a schedule": "settings.automationStudio.catalogText.starter.onSchedule.name",
  "Run at a specific time or cadence.":
    "settings.automationStudio.catalogText.starter.onSchedule.description",
  "When I get an email": "settings.automationStudio.catalogText.starter.emailReceived.name",
  "Start when a matching Gmail message arrives.":
    "settings.automationStudio.catalogText.starter.emailReceived.description",
  "When I get a chat message": "settings.automationStudio.catalogText.starter.chatMessage.name",
  "Start for a Google Chat message.":
    "settings.automationStudio.catalogText.starter.chatMessage.description",
  "When I am mentioned": "settings.automationStudio.catalogText.starter.mentioned.name",
  "Start when the connected user is mentioned.":
    "settings.automationStudio.catalogText.starter.mentioned.description",
  "When an emoji reaction is added":
    "settings.automationStudio.catalogText.starter.emojiReaction.name",
  "Start when a matching reaction is added.":
    "settings.automationStudio.catalogText.starter.emojiReaction.description",
  "When someone joins a space": "settings.automationStudio.catalogText.starter.spaceJoin.name",
  "Start when a member joins a Chat space.":
    "settings.automationStudio.catalogText.starter.spaceJoin.description",
  "When a sheet changes": "settings.automationStudio.catalogText.starter.sheetChange.name",
  "Start when cells or rows change.":
    "settings.automationStudio.catalogText.starter.sheetChange.description",
  "When an item is added to a folder":
    "settings.automationStudio.catalogText.starter.folderItemAdded.name",
  "Start for a new Drive item.":
    "settings.automationStudio.catalogText.starter.folderItemAdded.description",
  "When a file is edited": "settings.automationStudio.catalogText.starter.fileEdited.name",
  "Start when a Drive file changes.":
    "settings.automationStudio.catalogText.starter.fileEdited.description",
  "When an item in a folder is edited":
    "settings.automationStudio.catalogText.starter.folderItemEdited.name",
  "Start when a direct child changes.":
    "settings.automationStudio.catalogText.starter.folderItemEdited.description",
  "Based on a meeting": "settings.automationStudio.catalogText.starter.meetingBased.name",
  "Run before or after a matching meeting.":
    "settings.automationStudio.catalogText.starter.meetingBased.description",
  "When meeting outputs are ready":
    "settings.automationStudio.catalogText.starter.meetingOutputsReady.name",
  "Start when notes or a transcript is ready.":
    "settings.automationStudio.catalogText.starter.meetingOutputsReady.description",
  "When a form response comes in":
    "settings.automationStudio.catalogText.starter.formResponse.name",
  "Start from a linked response sheet or signed webhook.":
    "settings.automationStudio.catalogText.starter.formResponse.description",
  "Ask Gemini": "settings.automationStudio.catalogText.operation.askGemini.name",
  "Generate a schema-bound answer using the selected model and sources.":
    "settings.automationStudio.catalogText.operation.askGemini.description",
  "Ask a Gem": "settings.automationStudio.catalogText.operation.askGem.name",
  "Run a saved specialist prompt with typed inputs.":
    "settings.automationStudio.catalogText.operation.askGem.description",
  "Recap unread emails": "settings.automationStudio.catalogText.operation.recapUnreadEmails.name",
  "Summarize unread Gmail messages.":
    "settings.automationStudio.catalogText.operation.recapUnreadEmails.description",
  Extract: "settings.automationStudio.catalogText.operation.extract.name",
  "Extract structured fields from text or files.":
    "settings.automationStudio.catalogText.operation.extract.description",
  Decide: "settings.automationStudio.catalogText.operation.decide.name",
  "Return a true or false decision with a reason.":
    "settings.automationStudio.catalogText.operation.decide.description",
  Summarize: "settings.automationStudio.catalogText.operation.summarize.name",
  "Create a concise summary of supplied content.":
    "settings.automationStudio.catalogText.operation.summarize.description",
  "Check if": "settings.automationStudio.catalogText.operation.checkIf.name",
  "Route execution through true or false branches.":
    "settings.automationStudio.catalogText.operation.checkIf.description",
  Filter: "settings.automationStudio.catalogText.operation.filter.name",
  "Keep list items matching a condition.":
    "settings.automationStudio.catalogText.operation.filter.description",
  "Repeat for each": "settings.automationStudio.catalogText.operation.repeatForEach.name",
  "Run nested actions for a bounded list.":
    "settings.automationStudio.catalogText.operation.repeatForEach.description",
  "Ask NotebookLM": "settings.automationStudio.catalogText.operation.askNotebooklm.name",
  "Ask a selected notebook when a supported connector is installed.":
    "settings.automationStudio.catalogText.operation.askNotebooklm.description",
  "Notify me by email": "settings.automationStudio.catalogText.operation.notifyMeByEmail.name",
  "Send an email notification.":
    "settings.automationStudio.catalogText.operation.notifyMeByEmail.description",
  Archive: "settings.automationStudio.catalogText.operation.archive.name",
  "Archive a Gmail thread.": "settings.automationStudio.catalogText.operation.archive.description",
  "Draft email": "settings.automationStudio.catalogText.operation.draftEmail.name",
  "Create a Gmail draft.": "settings.automationStudio.catalogText.operation.draftEmail.description",
  "Draft reply": "settings.automationStudio.catalogText.operation.draftReply.name",
  "Create a draft reply in a thread.":
    "settings.automationStudio.catalogText.operation.draftReply.description",
  "Add labels with Gemini":
    "settings.automationStudio.catalogText.operation.addLabelsWithGemini.name",
  "Classify and apply Gmail labels.":
    "settings.automationStudio.catalogText.operation.addLabelsWithGemini.description",
  "Remove labels": "settings.automationStudio.catalogText.operation.removeLabels.name",
  "Remove labels from Gmail messages.":
    "settings.automationStudio.catalogText.operation.removeLabels.description",
  "Mark read or unread": "settings.automationStudio.catalogText.operation.markReadOrUnread.name",
  "Set Gmail read state.":
    "settings.automationStudio.catalogText.operation.markReadOrUnread.description",
  "Star or remove star": "settings.automationStudio.catalogText.operation.starOrRemoveStar.name",
  "Set Gmail starred state.":
    "settings.automationStudio.catalogText.operation.starOrRemoveStar.description",
  "Add email attachments to Drive":
    "settings.automationStudio.catalogText.operation.addEmailAttachmentsToDrive.name",
  "Save selected Gmail attachments to Drive.":
    "settings.automationStudio.catalogText.operation.addEmailAttachmentsToDrive.description",
  "Notify me in Chat": "settings.automationStudio.catalogText.operation.notifyMeInChat.name",
  "Send a message to a Google Chat space.":
    "settings.automationStudio.catalogText.operation.notifyMeInChat.description",
  "Add a row": "settings.automationStudio.catalogText.operation.addRow.name",
  "Append a row to a spreadsheet.":
    "settings.automationStudio.catalogText.operation.addRow.description",
  "Update rows": "settings.automationStudio.catalogText.operation.updateRows.name",
  "Write values to a spreadsheet range.":
    "settings.automationStudio.catalogText.operation.updateRows.description",
  "Clear rows": "settings.automationStudio.catalogText.operation.clearRows.name",
  "Clear a spreadsheet range.":
    "settings.automationStudio.catalogText.operation.clearRows.description",
  "Get sheet contents": "settings.automationStudio.catalogText.operation.getSheetContents.name",
  "Read a spreadsheet range.":
    "settings.automationStudio.catalogText.operation.getSheetContents.description",
  "Create a folder": "settings.automationStudio.catalogText.operation.createFolder.name",
  "Create a Drive folder.":
    "settings.automationStudio.catalogText.operation.createFolder.description",
  "Block time": "settings.automationStudio.catalogText.operation.blockTime.name",
  "Create a calendar event.":
    "settings.automationStudio.catalogText.operation.blockTime.description",
  "Create a Google doc": "settings.automationStudio.catalogText.operation.createGoogleDoc.name",
  "Create a document with optional content.":
    "settings.automationStudio.catalogText.operation.createGoogleDoc.description",
  "Add to a doc": "settings.automationStudio.catalogText.operation.addToDoc.name",
  "Append text to a document.":
    "settings.automationStudio.catalogText.operation.addToDoc.description",
  "Create a task": "settings.automationStudio.catalogText.operation.createTask.name",
  "Create a Google Task.": "settings.automationStudio.catalogText.operation.createTask.description",
  "Run an agent": "settings.automationStudio.catalogText.operation.runAgent.name",
  "Delegate a bounded step to a CoWork agent.":
    "settings.automationStudio.catalogText.operation.runAgent.description",
  "Asana integration": "settings.automationStudio.catalogText.operation.asanaIntegration.name",
  "Create a task in Asana.":
    "settings.automationStudio.catalogText.operation.asanaIntegration.description",
  "Jira integration": "settings.automationStudio.catalogText.operation.jiraIntegration.name",
  "Create an issue in Jira.":
    "settings.automationStudio.catalogText.operation.jiraIntegration.description",
  "Slack integration": "settings.automationStudio.catalogText.operation.slackIntegration.name",
  "Post a message through an installed Slack connector.":
    "settings.automationStudio.catalogText.operation.slackIntegration.description",
  "Confluence integration":
    "settings.automationStudio.catalogText.operation.confluenceIntegration.name",
  "Create a page when a compatible connector is installed.":
    "settings.automationStudio.catalogText.operation.confluenceIntegration.description",
  "Mailchimp integration":
    "settings.automationStudio.catalogText.operation.mailchimpIntegration.name",
  "Add or update a contact when a compatible connector is installed.":
    "settings.automationStudio.catalogText.operation.mailchimpIntegration.description",
  "Call a connector tool": "settings.automationStudio.catalogText.operation.callConnectorTool.name",
  "Call an installed MCP tool with validated JSON arguments.":
    "settings.automationStudio.catalogText.operation.callConnectorTool.description",
  "Call a signed webhook": "settings.automationStudio.catalogText.operation.callSignedWebhook.name",
  "Send an HMAC-signed HTTPS request through CoWork network policy.":
    "settings.automationStudio.catalogText.operation.callSignedWebhook.description",
  "Schedule type": "settings.automationStudio.catalogText.field.scheduleType",
  every: "settings.automationStudio.catalogText.fieldOption.every",
  at: "settings.automationStudio.catalogText.fieldOption.at",
  Schedule: "settings.automationStudio.catalogText.field.schedule",
  Timezone: "settings.automationStudio.catalogText.field.timezone",
  "Gmail search": "settings.automationStudio.catalogText.field.gmailSearch",
  From: "settings.automationStudio.catalogText.field.from",
  "Subject contains": "settings.automationStudio.catalogText.field.subjectContains",
  "Include flow-generated email":
    "settings.automationStudio.catalogText.field.includeFlowGeneratedEmail",
  Space: "settings.automationStudio.catalogText.field.space",
  Sender: "settings.automationStudio.catalogText.field.sender",
  "Text or regular expression":
    "settings.automationStudio.catalogText.field.textOrRegularExpression",
  "Reaction name": "settings.automationStudio.catalogText.field.reactionName",
  "Spreadsheet ID": "settings.automationStudio.catalogText.field.spreadsheetId",
  Range: "settings.automationStudio.catalogText.field.range",
  "Folder ID": "settings.automationStudio.catalogText.field.folderId",
  "File ID": "settings.automationStudio.catalogText.field.fileId",
  Timing: "settings.automationStudio.catalogText.field.timing",
  before: "settings.automationStudio.catalogText.fieldOption.before",
  after: "settings.automationStudio.catalogText.fieldOption.after",
  "Offset in minutes": "settings.automationStudio.catalogText.field.offsetInMinutes",
  "Calendar ID": "settings.automationStudio.catalogText.field.calendarId",
  "Meeting title contains": "settings.automationStudio.catalogText.field.meetingTitleContains",
  Output: "settings.automationStudio.catalogText.field.output",
  notes: "settings.automationStudio.catalogText.fieldOption.notes",
  transcript: "settings.automationStudio.catalogText.fieldOption.transcript",
  either: "settings.automationStudio.catalogText.fieldOption.either",
  "Form ID": "settings.automationStudio.catalogText.field.formId",
  "Linked response spreadsheet ID":
    "settings.automationStudio.catalogText.field.linkedResponseSpreadsheetId",
  Prompt: "settings.automationStudio.catalogText.field.prompt",
  text: "settings.automationStudio.catalogText.fieldOption.text",
  list: "settings.automationStudio.catalogText.fieldOption.list",
  "Gem or agent ID": "settings.automationStudio.catalogText.field.gemOrAgentId",
  Input: "settings.automationStudio.catalogText.field.input",
  Value: "settings.automationStudio.catalogText.field.value",
  Operator: "settings.automationStudio.catalogText.field.operator",
  equals: "settings.automationStudio.catalogText.fieldOption.equals",
  "not equals": "settings.automationStudio.catalogText.fieldOption.notEquals",
  contains: "settings.automationStudio.catalogText.fieldOption.contains",
  "not contains": "settings.automationStudio.catalogText.fieldOption.notContains",
  matches: "settings.automationStudio.catalogText.fieldOption.matches",
  gt: "settings.automationStudio.catalogText.fieldOption.gt",
  gte: "settings.automationStudio.catalogText.fieldOption.gte",
  lt: "settings.automationStudio.catalogText.fieldOption.lt",
  lte: "settings.automationStudio.catalogText.fieldOption.lte",
  "is empty": "settings.automationStudio.catalogText.fieldOption.isEmpty",
  "is not empty": "settings.automationStudio.catalogText.fieldOption.isNotEmpty",
  "Compare with": "settings.automationStudio.catalogText.field.compareWith",
  Items: "settings.automationStudio.catalogText.field.items",
  "Item field": "settings.automationStudio.catalogText.field.itemField",
  "Maximum items": "settings.automationStudio.catalogText.field.maximumItems",
  Notebook: "settings.automationStudio.catalogText.field.notebook",
  Question: "settings.automationStudio.catalogText.field.question",
  To: "settings.automationStudio.catalogText.field.to",
  Subject: "settings.automationStudio.catalogText.field.subject",
  Message: "settings.automationStudio.catalogText.field.message",
  "Thread ID": "settings.automationStudio.catalogText.field.threadId",
  Body: "settings.automationStudio.catalogText.field.body",
  "Message ID": "settings.automationStudio.catalogText.field.messageId",
  "Message IDs": "settings.automationStudio.catalogText.field.messageIds",
  Labels: "settings.automationStudio.catalogText.field.labels",
  "Mark as read": "settings.automationStudio.catalogText.field.markAsRead",
  Starred: "settings.automationStudio.catalogText.field.starred",
  Values: "settings.automationStudio.catalogText.field.values",
  Rows: "settings.automationStudio.catalogText.field.rows",
  Name: "settings.automationStudio.catalogText.field.name",
  "Parent folder ID": "settings.automationStudio.catalogText.field.parentFolderId",
  Title: "settings.automationStudio.catalogText.field.title",
  Start: "settings.automationStudio.catalogText.field.start",
  End: "settings.automationStudio.catalogText.field.end",
  Content: "settings.automationStudio.catalogText.field.content",
  "Document ID": "settings.automationStudio.catalogText.field.documentId",
  Text: "settings.automationStudio.catalogText.field.text",
  "Task list ID": "settings.automationStudio.catalogText.field.taskListId",
  Notes: "settings.automationStudio.catalogText.field.notes",
  "Due date": "settings.automationStudio.catalogText.field.dueDate",
  Instructions: "settings.automationStudio.catalogText.field.instructions",
  "Task fields": "settings.automationStudio.catalogText.field.taskFields",
  "Project key": "settings.automationStudio.catalogText.field.projectKey",
  "Issue type": "settings.automationStudio.catalogText.field.issueType",
  "Issue fields": "settings.automationStudio.catalogText.field.issueFields",
  Channel: "settings.automationStudio.catalogText.field.channel",
  "Space key": "settings.automationStudio.catalogText.field.spaceKey",
  "Audience ID": "settings.automationStudio.catalogText.field.audienceId",
  Email: "settings.automationStudio.catalogText.field.email",
  "Contact fields": "settings.automationStudio.catalogText.field.contactFields",
  "Tool name": "settings.automationStudio.catalogText.field.toolName",
  Arguments: "settings.automationStudio.catalogText.field.arguments",
  URL: "settings.automationStudio.catalogText.field.url",
  Method: "settings.automationStudio.catalogText.field.method",
  "Signing secret": "settings.automationStudio.catalogText.field.signingSecret",
  "Stored encrypted; the secret value is never saved in the flow.":
    "settings.automationStudio.catalogText.field.signingSecretStorageHint",
};

function automationKindLabel(kind: AutomationKind, t: Translator): string {
  return t(KIND_LABEL_KEY[kind]);
}

function statusLabel(status: string | null | undefined, t: Translator): string {
  const raw = status ?? "";
  const key = STATUS_LABEL_KEY[raw];
  return key ? t(key) : raw.replace(/_/g, " ");
}

function nodeKindLabel(kind: string, t: Translator): string {
  const key = NODE_KIND_KEY[kind];
  return key ? t(key) : kind;
}

function catalogText(text: string, t: Translator): string {
  const key = CATALOG_TEXT_KEY[text];
  return key ? t(key) : text;
}

// System labels are translated only when the code knows their origin: the value carries the
// catalog key that produced it (tracked in component state when the code itself writes the
// label). Names and descriptions loaded from persistence or written by the user have no
// known origin and keep their text exactly as-is, even when they match a label verbatim or
// start with a generated-description prefix. Persisted data always keeps base values.

/** Base (English) value persisted when the routine name is empty. */
export const BASE_UNTITLED_FLOW = translate("en", "automation.studio.untitledFlow");

export function displaySystemLabel(
  text: string,
  systemKey: CatalogStringKey | null | undefined,
  t: Translator,
): string {
  return systemKey ? t(systemKey) : text;
}

// Reads a tracked node-name origin only through an own property: node ids come from
// persisted workflows, and an id like "constructor" would otherwise read an inherited
// Object.prototype member as if it were a catalog key.
export function systemNodeNameKey(
  systemNodeNameKeys: Record<string, CatalogStringKey>,
  nodeId: string,
): CatalogStringKey | undefined {
  return Object.hasOwn(systemNodeNameKeys, nodeId) ? systemNodeNameKeys[nodeId] : undefined;
}

export function displayGeneratedDescription(
  text: string,
  systemPrompt: string | null,
  t: Translator,
): string {
  return systemPrompt === null
    ? text
    : t("automation.studio.generatedFrom", { prompt: systemPrompt });
}

/** Name persisted for a routine; the fallback is the base value, never a translation. */
export function routineSaveName(routineName: string): string {
  return routineName.trim() || BASE_UNTITLED_FLOW;
}

/** Agent-bound instructions kept in English; only the embedded name is user data. */
export function routineSaveInstructions(routineName: string): string {
  return `Execute the deterministic workflow named ${routineSaveName(routineName)}.`;
}

function templateStepsLabel(count: number, t: Translator): string {
  return t(
    count === 1
      ? "settings.automationStudio.templateSteps.one"
      : "settings.automationStudio.templateSteps.many",
    { count },
  );
}

function automationsCountLabel(count: number, t: Translator): string {
  return t(
    count === 1
      ? "settings.automationStudio.automationsCount.one"
      : "settings.automationStudio.automationsCount.many",
  );
}

function attemptsLabel(count: number, t: Translator): string {
  return t(
    count === 1
      ? "settings.automationStudio.attempts.one"
      : "settings.automationStudio.attempts.many",
    { count },
  );
}

function nextActionBranchLabel(port: "true" | "false", t: Translator): string {
  return t(
    port === "true"
      ? "settings.automationStudio.nextActionBranch.yes"
      : "settings.automationStudio.nextActionBranch.no",
  );
}

function actionDetailsSummaryLabel(hasDigest: boolean, t: Translator): string {
  return t(
    hasDigest
      ? "settings.automationStudio.actionDetailsSummary.bound"
      : "settings.automationStudio.actionDetailsSummary.refreshRequired",
  );
}

/** Sentence-case label for a Library row's latest run, e.g. "Needs attention". */
export function libraryRunStateLabel(
  execution?: string | null,
  language: SupportedLanguage = "en",
): string {
  const t = createTranslator(language);
  const raw = (execution ?? "").trim();
  if (!raw) return t("settings.automationStudio.runStateNoRecentRun");
  const label = statusLabel(raw, t);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function taskIdFromSavedDeepLink(value: string): string | null {
  try {
    const link = new URL(value);
    if (link.protocol !== "cowork:" || !["tasks", "task"].includes(link.hostname)) return null;
    return link.pathname.split("/").filter(Boolean)[0] || null;
  } catch {
    return null;
  }
}

/**
 * Inline success/error banner. Notices are stored as catalog refs and resolved against the
 * language current at render time, so a notice emitted while an async operation was pending
 * (or already on screen) reads in the language the user has now, not the one at click time.
 */
export function StudioInlineMessage({
  error,
  notice,
  language,
  onDismiss,
}: {
  error: string | null;
  notice: CatalogRef | null;
  language: SupportedLanguage;
  onDismiss: () => void;
}) {
  const noticeText = notice ? resolveRef(language, notice) : null;
  if (!error && !noticeText) return null;
  const t = createTranslator(language);
  return (
    <div
      className={`studio-inline-message ${error ? "error" : "success"}`}
      role={error ? "alert" : "status"}
    >
      {error ? <AlertTriangleIcon size={17} /> : <CheckIcon size={17} />}
      <span>{error || noticeText}</span>
      <button
        onClick={onDismiss}
        aria-label={t("settings.automationStudio.dismissMessageAriaLabel")}
      >
        {t("settings.automationStudio.dismiss")}
      </button>
    </div>
  );
}

export default function AutomationStudioPanel({
  workspaceId,
  onOpenTask,
  focusRoutine,
  onOpenAdvanced,
}: {
  workspaceId?: string;
  onOpenTask?: (taskId: string) => void;
  focusRoutine?: { id: string } | null;
  onOpenAdvanced?: (owner: AutomationOwner, id?: string) => void;
}) {
  const { t, language } = useTranslation();
  // An unsaved flow kept from the last visit comes back in the Builder.
  const [restoredDraft] = useState(takeUnsavedBuilderDraft);
  const [view, setView] = useState<StudioView>(restoredDraft ? "builder" : "library");
  const [capabilities, setCapabilities] = useState<WorkflowCapabilities | null>(null);
  const [routines, setRoutines] = useState<RoutineSummary[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [googleAccounts, setGoogleAccounts] = useState<string[]>([]);
  const [workflowSecrets, setWorkflowSecrets] = useState<WorkflowSecretSummary[]>([]);
  const [runs, setRuns] = useState<RoutineWorkflowRunRecord[]>([]);
  const [routineRuns, setRoutineRuns] = useState<RoutineRun[]>([]);
  const [cronJobs, setCronJobs] = useState<CronJob[]>([]);
  const [eventTriggers, setEventTriggers] = useState<EventTrigger[]>([]);
  const [hookMappings, setHookMappings] = useState<HookMappingData[]>([]);
  const [cronHistory, setCronHistory] = useState<Record<string, CronRunHistoryEntry[]>>({});
  const [eventHistory, setEventHistory] = useState<Record<string, TriggerHistoryEntry[]>>({});
  const [profileScope, setProfileScope] = useState("unknown");
  const [profileLabel, setProfileLabel] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<UnavailableSource[]>([]);
  const [selectedLibraryKey, setSelectedLibraryKey] = useState<string | null>(null);
  const [selectedRoutineDetail, setSelectedRoutineDetail] = useState<SelectedRoutineDetail>(null);
  const [routineDetailLoading, setRoutineDetailLoading] = useState(false);
  const [routineDetailError, setRoutineDetailError] = useState<string | null>(null);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [selectedActivityKey, setSelectedActivityKey] = useState<string | null>(null);
  const [selectedActivityOwnerKey, setSelectedActivityOwnerKey] = useState<string | null>(null);
  const [activityHistoryOwnerKey, setActivityHistoryOwnerKey] = useState<string | null>(null);
  const [activityHistoryLoading, setActivityHistoryLoading] = useState(false);
  const [activityHistoryError, setActivityHistoryError] = useState<string | null>(null);
  const [pendingActivityOwnerKey, setPendingActivityOwnerKey] = useState<string | null>(null);
  const [activityNeedsAttention, setActivityNeedsAttention] = useState(false);
  const [runSteps, setRunSteps] = useState<WorkflowRunSteps | null>(null);
  const [workflowRunRefresh, setWorkflowRunRefresh] = useState<{ runId: string } | null>(null);
  const [selectedRoutineId, setSelectedRoutineId] = useState<string | null>(
    restoredDraft?.selectedRoutineId ?? null,
  );
  const [initialWorkflow] = useState(() => restoredDraft?.workflow ?? createBlankWorkflow());
  const [workflow, setWorkflow] = useState<RoutineWorkflowDefinition>(initialWorkflow);
  // Node names whose system origin the code knows (written by createBlankWorkflow this
  // session). Loaded or user-edited names keep their text exactly as-is.
  const [systemNodeNameKeys, setSystemNodeNameKeys] = useState<Record<string, CatalogStringKey>>(
    restoredDraft
      ? (restoredDraft.systemNodeNameKeys ?? {})
      : { [initialWorkflow.starterNodeId]: "automation.studio.runManually" },
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    restoredDraft?.selectedNodeId ?? null,
  );
  const [routineName, setRoutineName] = useState(restoredDraft?.routineName ?? BASE_UNTITLED_FLOW);
  // Set only when the code itself wrote a system label; any user edit clears it, and data
  // loaded from persistence or old drafts has no known origin and displays as-is.
  const [routineNameSystemKey, setRoutineNameSystemKey] = useState<CatalogStringKey | null>(
    restoredDraft ? (restoredDraft.routineNameSystemKey ?? null) : "automation.studio.untitledFlow",
  );
  const [routineDescription, setRoutineDescription] = useState(
    restoredDraft?.routineDescription ?? "",
  );
  // Prompt embedded when the code itself generated the description; user edits clear it.
  const [routineDescriptionSystemPrompt, setRoutineDescriptionSystemPrompt] = useState<
    string | null
  >(restoredDraft ? (restoredDraft.routineDescriptionSystemPrompt ?? null) : null);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(
    restoredDraft?.selectedWorkspaceId ?? (workspaceId || ""),
  );
  const [prompt, setPrompt] = useState("");
  const [sampleJson, setSampleJson] = useState(
    '{\n  "source": "test",\n  "subject": "Quarterly review",\n  "body": "Please prepare the action list."\n}',
  );
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [validation, setValidation] = useState<WorkflowValidationResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<CatalogRef | null>(
    restoredDraft ? { key: "settings.automationStudio.unsavedDraftNotice" } : null,
  );
  const [catalogQuery, setCatalogQuery] = useState("");
  const [inspectorField, setInspectorField] = useState<string | null>(null);
  const [newSecretName, setNewSecretName] = useState("");
  const [newSecretValue, setNewSecretValue] = useState("");
  const [pendingConnection, setPendingConnection] = useState<PendingConnection | null>(null);
  const activityHistoryQueueRef = useRef<Promise<void>>(Promise.resolve());

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [
        nextCapabilities,
        nextRoutines,
        nextWorkspaces,
        nextRuns,
        googleSettings,
        nextSecrets,
        profiles,
      ] = await Promise.all([
        window.electronAPI.getRoutineWorkflowCapabilities(),
        window.electronAPI.listRoutines(),
        window.electronAPI.listWorkspaces(),
        window.electronAPI.listRoutineWorkflowRuns(undefined, 60),
        window.electronAPI.getGoogleWorkspaceSettings().catch(() => null),
        window.electronAPI.listRoutineWorkflowSecrets().catch(() => []),
        window.electronAPI.listProfiles().catch(() => []),
      ]);
      setCapabilities(nextCapabilities as WorkflowCapabilities);
      setRoutines(nextRoutines as RoutineSummary[]);
      setWorkspaces(nextWorkspaces as WorkspaceSummary[]);
      setRuns(nextRuns as RoutineWorkflowRunRecord[]);
      setWorkflowSecrets(nextSecrets as WorkflowSecretSummary[]);
      const activeProfiles = profiles.filter((profile) => profile.isActive);
      const activeProfile = activeProfiles.length === 1 ? activeProfiles[0] : null;
      setProfileScope(activeProfile?.id || "unknown");
      setProfileLabel(activeProfile?.label || null);
      setGoogleAccounts(
        Array.from(
          new Set(
            ((googleSettings as Any)?.accounts || [])
              .map((account: Any) => String(account.email || "").trim())
              .filter(Boolean),
          ),
        ),
      );
      setSelectedWorkspaceId((current) => current || workspaceId || nextWorkspaces[0]?.id || "");
      const eventTriggerApi = window.electronAPI as typeof window.electronAPI & {
        listTriggers: (workspaceId: string) => Promise<EventTrigger[]>;
        getTriggerHistory: (triggerId: string) => Promise<TriggerHistoryEntry[]>;
      };
      const ownerResults = await Promise.allSettled([
        window.electronAPI.listRoutineRuns(undefined, 200),
        window.electronAPI.listCronJobs({ includeDisabled: true }),
        eventTriggerApi.listTriggers(""),
        window.electronAPI.getHooksSettings(),
      ]);
      const labels: UnavailableSource[] = [
        "routineActivity",
        "scheduledTasks",
        "eventTriggers",
        "webhooks",
      ];
      setUnavailable([
        ...ownerResults.flatMap((result, index) =>
          result.status === "rejected" ? [labels[index]] : [],
        ),
        ...(activeProfile ? [] : ["activeProfile" as const]),
      ]);
      const value = <T,>(index: number, fallback: T): T =>
        ownerResults[index].status === "fulfilled"
          ? (ownerResults[index] as PromiseFulfilledResult<T>).value
          : fallback;
      setRoutineRuns(value<RoutineRun[]>(0, []));
      const jobs = value<CronJob[]>(1, []);
      const triggers = value<EventTrigger[]>(2, []);
      const hooks = value<{ mappings?: HookMappingData[] }>(3, { mappings: [] });
      setCronJobs(jobs);
      setEventTriggers(triggers);
      setHookMappings(hooks.mappings || []);
      setCronHistory({});
      setEventHistory({});
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : translate(getLanguage(), "settings.automationStudio.automationLoadFailed"),
      );
    } finally {
      setLoading(false);
    }
  }, [workspaceId, t]);

  const libraryItems = useMemo(
    () =>
      buildAutomationLibrary(
        {
          profileScope,
          routines: routines as Routine[],
          cronJobs,
          eventTriggers,
          hookMappings,
          hookRevision: hookMappingRevision(hookMappings),
        },
        language,
      ),
    [profileScope, routines, cronJobs, eventTriggers, hookMappings, language],
  );
  const activityItems = useMemo(
    () =>
      buildAutomationActivity(
        {
          items: libraryItems,
          routineRuns,
          workflowRuns: runs,
          cronHistory,
          eventHistory,
        },
        language,
      ),
    [libraryItems, routineRuns, runs, cronHistory, eventHistory, language],
  );
  const ownerActivityItems = useMemo(
    () =>
      activityItems.filter((item) =>
        selectedActivityOwnerKey
          ? item.ownerKey === selectedActivityOwnerKey
          : item.owner === "routines",
      ),
    [activityItems, selectedActivityOwnerKey],
  );
  const visibleActivityItems = activityNeedsAttention
    ? ownerActivityItems.filter((item) => item.needsAttention)
    : ownerActivityItems;
  const selectedActivityItem =
    visibleActivityItems.find((item) => item.key === selectedActivityKey) || null;
  const selectedRunId = view === "activity" ? selectedActivityItem?.workflowRunId : undefined;
  const selectedRun = runs.find((run) => run.id === selectedRunId);
  const refreshSelectedRun =
    workflowRunRefresh?.runId === selectedRunId ? workflowRunRefresh : null;
  const selectedRunSteps = runSteps?.runId === selectedRunId ? runSteps : null;
  const steps = selectedRunSteps?.steps ?? [];
  const selectedActivityOwner = libraryItems.find((item) => item.key === selectedActivityOwnerKey);
  const visibleLibraryItems = libraryItems.filter((item) => {
    const text = `${item.name} ${item.description} ${item.kind} ${item.triggerSummary}`;
    const searchable = language === "en" ? text : `${text} ${automationKindLabel(item.kind, t)}`;
    return searchable.toLocaleLowerCase().includes(libraryQuery.trim().toLocaleLowerCase());
  });
  const selectedLibraryItem =
    visibleLibraryItems.find((item) => item.key === selectedLibraryKey) ?? null;

  useEffect(() => {
    if (focusRoutine) setLibraryQuery("");
  }, [focusRoutine]);

  useEffect(() => {
    if (!focusRoutine || loading) return;
    const item = libraryItems.find(
      (entry) => entry.owner === "routines" && entry.id === focusRoutine.id,
    );
    setView("library");
    setSelectedLibraryKey(item?.key || null);
    if (!item)
      setError(t("settings.automationStudio.routineUnavailableInLibrary", { id: focusRoutine.id }));
  }, [focusRoutine, loading, libraryItems, t]);

  useEffect(() => {
    if (!selectedLibraryItem || selectedLibraryItem.owner !== "routines") {
      setSelectedRoutineDetail(null);
      setRoutineDetailError(null);
      setRoutineDetailLoading(false);
      return;
    }
    let cancelled = false;
    setRoutineDetailLoading(true);
    setRoutineDetailError(null);
    void window.electronAPI
      .getRoutine(selectedLibraryItem.id)
      .then((routine) => {
        if (cancelled) return;
        if (!routine) {
          setSelectedRoutineDetail(null);
          setRoutineDetailError(t("settings.automationStudio.routineDetailsNoLongerAvailable"));
          return;
        }
        setSelectedRoutineDetail({ id: selectedLibraryItem.id, routine: routine as Routine });
      })
      .catch((detailError: unknown) => {
        if (!cancelled) {
          setSelectedRoutineDetail(null);
          setRoutineDetailError(
            detailError instanceof Error
              ? detailError.message
              : translate(getLanguage(), "settings.automationStudio.routineDetailsLoadFailed"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setRoutineDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLibraryItem?.id, selectedLibraryItem?.owner, t]);

  useEffect(() => {
    if (view !== "activity" || !selectedActivityOwnerKey) {
      setActivityHistoryLoading(false);
      return;
    }
    const ownerItem = libraryItems.find((item) => item.key === selectedActivityOwnerKey);
    if (!ownerItem) return;

    let cancelled = false;
    setActivityHistoryLoading(true);
    setActivityHistoryError(null);
    setActivityHistoryOwnerKey(null);
    setCronHistory({});
    setEventHistory({});

    const request = activityHistoryQueueRef.current.then(async () => {
      if (cancelled) return;
      try {
        if (ownerItem.kind === "cron") {
          const result = await window.electronAPI.getCronRunHistory(ownerItem.id);
          const fallback = cronJobs.find((job) => job.id === ownerItem.id)?.state.runHistory || [];
          if (!cancelled) setCronHistory({ [ownerItem.id]: result?.entries || fallback });
        } else if (ownerItem.kind === "event") {
          const eventTriggerApi = window.electronAPI as typeof window.electronAPI & {
            getTriggerHistory: (triggerId: string) => Promise<TriggerHistoryEntry[]>;
          };
          const history = await eventTriggerApi.getTriggerHistory(ownerItem.id);
          if (!cancelled) setEventHistory({ [ownerItem.id]: history || [] });
        }
        if (!cancelled) setActivityHistoryOwnerKey(ownerItem.key);
      } catch (historyError) {
        if (!cancelled) {
          if (ownerItem.kind === "cron") {
            const fallback =
              cronJobs.find((job) => job.id === ownerItem.id)?.state.runHistory || [];
            setCronHistory({ [ownerItem.id]: fallback });
          }
          setActivityHistoryError(
            historyError instanceof Error
              ? historyError.message
              : translate(getLanguage(), "settings.automationStudio.ownerHistoryLoadFailed", {
                  name: ownerItem.name,
                }),
          );
        }
      } finally {
        if (!cancelled) setActivityHistoryLoading(false);
      }
    });
    activityHistoryQueueRef.current = request.catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [view, selectedActivityOwnerKey, libraryItems, cronJobs, t]);

  useEffect(() => {
    if (
      selectedActivityOwnerKey &&
      !libraryItems.some((item) => item.key === selectedActivityOwnerKey)
    ) {
      setSelectedActivityOwnerKey(null);
      setSelectedActivityKey(null);
    }
  }, [selectedActivityOwnerKey, libraryItems]);

  useEffect(() => {
    if (!pendingActivityOwnerKey) return;
    const latest = visibleActivityItems.find((item) => item.ownerKey === pendingActivityOwnerKey);
    if (
      !latest &&
      !activityHistoryLoading &&
      (activityHistoryOwnerKey === pendingActivityOwnerKey ||
        (activityHistoryError && selectedActivityOwnerKey === pendingActivityOwnerKey))
    ) {
      setPendingActivityOwnerKey(null);
      setSelectedActivityKey(null);
      return;
    }
    if (!latest) return;
    setSelectedActivityKey(latest.key);
    setPendingActivityOwnerKey(null);
  }, [
    pendingActivityOwnerKey,
    visibleActivityItems,
    activityHistoryLoading,
    activityHistoryOwnerKey,
    activityHistoryError,
    selectedActivityOwnerKey,
  ]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    setRunSteps(null);
    if (!selectedRunId) return;
    let cancelled = false;
    void window.electronAPI
      .listRoutineWorkflowRunSteps(selectedRunId)
      .then((nextSteps) => {
        if (!cancelled) {
          setRunSteps({ runId: selectedRunId, steps: nextSteps as RoutineWorkflowStepRecord[] });
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setRunSteps({
            runId: selectedRunId,
            steps: [],
            error:
              loadError instanceof Error
                ? loadError.message
                : translate(getLanguage(), "settings.automationStudio.runStepsLoadFailed"),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedRunId, refreshSelectedRun, t]);

  const selectedNode = useMemo(
    () => workflow.nodes.find((node) => node.id === selectedNodeId) || null,
    [selectedNodeId, workflow.nodes],
  );
  const selectedOperation = useMemo(
    () =>
      capabilities?.operations.find((operation) => operation.id === selectedNode?.operation) ||
      null,
    [capabilities?.operations, selectedNode?.operation],
  );
  const orderedNodes = useMemo(() => orderWorkflowNodes(workflow), [workflow]);
  const filteredOperations = useMemo(() => {
    const query = catalogQuery.trim().toLocaleLowerCase();
    const actions =
      capabilities?.operations.filter((operation) => operation.kind !== "starter") || [];
    if (!query) return actions;
    return actions.filter((operation) => {
      const { name, description, category, provider } = operation;
      const text = `${name} ${description} ${category} ${provider}`;
      const searchable =
        language === "en"
          ? text
          : `${text} ${catalogText(name, t)} ${catalogText(description, t)} ${catalogText(category, t)}`;
      return searchable.toLocaleLowerCase().includes(query);
    });
  }, [capabilities?.operations, catalogQuery, t, language]);
  const groupedOperations = useMemo(
    () => groupBy(filteredOperations, (operation) => operation.category),
    [filteredOperations],
  );
  const requiredScopes = useMemo(() => {
    if (!capabilities) return [];
    const scopes = new Set<string>();
    for (const node of flattenNodes(workflow.nodes)) {
      const operation = capabilities.operations.find(
        (candidate) => candidate.id === node.operation,
      );
      operation?.requiredScopes.forEach((scope) => scopes.add(scope));
    }
    return Array.from(scopes).sort();
  }, [capabilities, workflow.nodes]);
  const availableVariables = useMemo(
    () => buildVariableOptions(workflow, capabilities, selectedNodeId),
    [workflow, capabilities, selectedNodeId],
  );

  // Unsaved changes: the flow differs from how it was last loaded or saved. Leaving
  // Automations keeps such a flow for the next visit instead of dropping it.
  const flowSignature = useMemo(
    () => builderFlowSignature({ workflow, routineName, routineDescription, selectedWorkspaceId }),
    [workflow, routineName, routineDescription, selectedWorkspaceId],
  );
  const flowBaselineRef = useRef(restoredDraft?.baseline ?? "");
  const resetFlowBaselineRef = useRef(!restoredDraft);
  useEffect(() => {
    if (!resetFlowBaselineRef.current) return;
    resetFlowBaselineRef.current = false;
    flowBaselineRef.current = flowSignature;
  }, [flowSignature]);
  const latestFlowRef = useRef({
    workflow,
    routineName,
    routineNameSystemKey,
    routineDescription,
    routineDescriptionSystemPrompt,
    systemNodeNameKeys,
    selectedWorkspaceId,
    selectedRoutineId,
    selectedNodeId,
    flowSignature,
  });
  latestFlowRef.current = {
    workflow,
    routineName,
    routineNameSystemKey,
    routineDescription,
    routineDescriptionSystemPrompt,
    systemNodeNameKeys,
    selectedWorkspaceId,
    selectedRoutineId,
    selectedNodeId,
    flowSignature,
  };
  useEffect(
    () => () => {
      const { flowSignature: signature, ...flow } = latestFlowRef.current;
      if (signature !== flowBaselineRef.current) {
        keepUnsavedBuilderDraft({ ...flow, baseline: flowBaselineRef.current });
      }
    },
    [],
  );

  function openWorkflow(routine: RoutineSummary) {
    if (!routine.workflow) return;
    resetFlowBaselineRef.current = true;
    setSelectedRoutineId(routine.id);
    setWorkflow(structuredClone(routine.workflow));
    setSystemNodeNameKeys({});
    setRoutineName(routine.name);
    setRoutineNameSystemKey(null);
    setRoutineDescription(routine.description || "");
    setRoutineDescriptionSystemPrompt(null);
    setSelectedWorkspaceId(routine.workspaceId);
    setSelectedNodeId(routine.workflow.starterNodeId);
    setValidation(null);
    setTestResult(null);
    setPendingConnection(null);
    setView("builder");
  }

  async function openAdvanced(item: AutomationLibraryItem) {
    if (item.legacyHookRevision) {
      const latest = await window.electronAPI.getHooksSettings();
      if (hookMappingRevision(latest.mappings || []) !== item.legacyHookRevision) {
        setError(translate(getLanguage(), "settings.automationStudio.webhookRulesChanged"));
        await loadOverview();
        return;
      }
    }
    if (!onOpenAdvanced) {
      setNotice({
        key: "settings.automationStudio.openSettingsToManageItem",
        params: { owner: item.owner },
      });
      return;
    }
    onOpenAdvanced(item.owner, item.id);
  }

  async function runLibraryItem(item: AutomationLibraryItem) {
    if (!item.actions.run.supported) return;
    setBusy(`run:${item.key}`);
    setNotice(null);
    setError(null);
    try {
      if (item.kind === "prompt" || item.kind === "structured") {
        const latest = (await window.electronAPI.getRoutine(item.id)) as Routine | null;
        if (!latest)
          throw new Error(
            translate(getLanguage(), "settings.automationStudio.routineNoLongerExists"),
          );
        if (item.kind === "structured" && !latest.activeWorkflowVersionId)
          throw new Error(
            translate(getLanguage(), "settings.automationStudio.structuredFlowNoActiveVersion"),
          );
        const run = await window.electronAPI.runRoutineNow(item.id);
        if (!run)
          throw new Error(
            "The routine did not start. Check that its triggers are on, then try again.",
          );
      } else if (item.kind === "cron") {
        const result = await window.electronAPI.runCronJob(item.id, "force");
        if (!result.ok || !result.ran)
          throw new Error(
            translate(getLanguage(), "settings.automationStudio.scheduledTaskNotStarted"),
          );
      }
      setNotice({
        key: "settings.automationStudio.runRequested",
        params: { name: item.name },
      });
      await loadOverview();
      setSelectedActivityOwnerKey(item.key);
      setPendingActivityOwnerKey(item.key);
      setSelectedActivityKey(null);
      setActivityNeedsAttention(false);
      setView("activity");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : translate(getLanguage(), "settings.automationStudio.runRequestFailed"),
      );
    } finally {
      setBusy(null);
    }
  }

  async function setLibraryEnabled(item: AutomationLibraryItem, enabled: boolean) {
    if (!item.actions.pause.supported) return;
    setBusy(`toggle:${item.key}`);
    setError(null);
    try {
      if (item.kind === "prompt" || item.kind === "structured") {
        const latest = (await window.electronAPI.getRoutine(item.id)) as Routine | null;
        if (!latest || latest.updatedAt !== item.updatedAt)
          throw new Error(
            translate(getLanguage(), "settings.automationStudio.routineChangedElsewhere"),
          );
        await window.electronAPI.updateRoutine(item.id, { enabled });
        const confirmed = (await window.electronAPI.getRoutine(item.id)) as Routine | null;
        if (!confirmed || confirmed.enabled !== enabled)
          throw new Error(
            translate(getLanguage(), "settings.automationStudio.triggerChangeIncomplete"),
          );
      } else if (item.kind === "cron") {
        const latest = await window.electronAPI.getCronJob(item.id);
        if (!latest || latest.updatedAtMs !== item.updatedAt)
          throw new Error(
            translate(getLanguage(), "settings.automationStudio.scheduledTaskChangedElsewhere"),
          );
        const result = await window.electronAPI.updateCronJob(item.id, { enabled });
        if (!result.ok || result.job.enabled !== enabled)
          throw new Error(
            translate(
              getLanguage(),
              "settings.automationStudio.scheduledTaskTriggerChangeIncomplete",
            ),
          );
      }
      setNotice({
        key: enabled
          ? "settings.automationStudio.triggersNotice.on"
          : "settings.automationStudio.triggersNotice.off",
        params: { name: item.name },
      });
      await loadOverview();
      setSelectedLibraryKey(item.key);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : translate(getLanguage(), "settings.automationStudio.triggerChangeFailed"),
      );
    } finally {
      setBusy(null);
    }
  }

  function openTemplate(template: RoutineWorkflowTemplate) {
    resetFlowBaselineRef.current = true;
    const draft = structuredClone(template.workflow);
    setSelectedRoutineId(null);
    setWorkflow(draft);
    setSystemNodeNameKeys({});
    setRoutineName(template.name);
    setRoutineNameSystemKey(null);
    setRoutineDescription(template.description);
    setRoutineDescriptionSystemPrompt(null);
    setSelectedNodeId(draft.starterNodeId);
    setValidation(null);
    setTestResult(null);
    setPendingConnection(null);
    setView("builder");
  }

  function newBlankWorkflow() {
    resetFlowBaselineRef.current = true;
    const draft = createBlankWorkflow();
    setSelectedRoutineId(null);
    setWorkflow(draft);
    setSystemNodeNameKeys({ [draft.starterNodeId]: "automation.studio.runManually" });
    setRoutineName(BASE_UNTITLED_FLOW);
    setRoutineNameSystemKey("automation.studio.untitledFlow");
    setRoutineDescription("");
    setRoutineDescriptionSystemPrompt(null);
    setSelectedNodeId(draft.starterNodeId);
    setValidation(null);
    setTestResult(null);
    setPendingConnection(null);
    setView("builder");
  }

  async function generateFromPrompt() {
    if (!prompt.trim()) return;
    setBusy("generate");
    setError(null);
    setNotice(null);
    try {
      const generated = await window.electronAPI.generateRoutineWorkflow(prompt.trim());
      const draft = generated.workflow as RoutineWorkflowDefinition;
      setWorkflow(draft);
      setSystemNodeNameKeys({});
      setSelectedRoutineId(null);
      setRoutineName(
        generated.matchedTemplateId
          ? capabilities?.templates.find((template) => template.id === generated.matchedTemplateId)
              ?.name || translate("en", "automation.studio.generatedFlow")
          : deriveNameFromPrompt(prompt),
      );
      setRoutineNameSystemKey(null);
      setRoutineDescription(
        translate("en", "automation.studio.generatedFrom", { prompt: prompt.trim() }),
      );
      setRoutineDescriptionSystemPrompt(prompt.trim());
      setSelectedNodeId(draft.starterNodeId);
      setValidation(null);
      setTestResult(null);
      setNotice({
        key: generated.matchedTemplateId
          ? "settings.automationStudio.templateMatchedNotice"
          : "settings.automationStudio.editableDraftNotice",
      });
      setView("builder");
    } catch (generationError) {
      setError(
        generationError instanceof Error
          ? generationError.message
          : translate(getLanguage(), "settings.automationStudio.workflowDraftGenerateFailed"),
      );
    } finally {
      setBusy(null);
    }
  }

  function selectStarter(operation: WorkflowOperationDefinition) {
    const starter = workflow.nodes.find((node) => node.id === workflow.starterNodeId);
    if (!starter) return;
    setWorkflow((current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === starter.id
          ? {
              ...node,
              operation: operation.id,
              name: operation.name,
              config: defaultOperationConfig(operation),
            }
          : node,
      ),
      updatedAt: Date.now(),
    }));
    setSelectedNodeId(starter.id);
  }

  function addOperation(operation: WorkflowOperationDefinition) {
    const result = appendWorkflowOperation(workflow, operation, pendingConnection || undefined);
    setWorkflow(result.workflow);
    setSelectedNodeId(result.nodeId);
    setPendingConnection(null);
  }

  function removeNode(nodeId: string) {
    if (nodeId === workflow.starterNodeId) return;
    setWorkflow((current) => {
      const incoming = current.edges.find((edge) => edge.targetNodeId === nodeId);
      const outgoing = current.edges.filter((edge) => edge.sourceNodeId === nodeId);
      const retainedEdges = current.edges.filter(
        (edge) => edge.sourceNodeId !== nodeId && edge.targetNodeId !== nodeId,
      );
      if (incoming && outgoing.length === 1) {
        retainedEdges.push({
          id: `${incoming.sourceNodeId}:${incoming.sourcePort || "success"}:${outgoing[0].targetNodeId}`,
          sourceNodeId: incoming.sourceNodeId,
          targetNodeId: outgoing[0].targetNodeId,
          sourcePort: incoming.sourcePort,
        });
      }
      return {
        ...current,
        nodes: current.nodes.filter((node) => node.id !== nodeId),
        edges: retainedEdges,
        updatedAt: Date.now(),
      };
    });
    setSelectedNodeId(workflow.starterNodeId);
    setPendingConnection((current) => (current?.sourceNodeId === nodeId ? null : current));
  }

  function updateSelectedNode(patch: Partial<RoutineWorkflowNode>) {
    if (!selectedNodeId) return;
    setWorkflow((current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === selectedNodeId ? { ...node, ...patch } : node,
      ),
      updatedAt: Date.now(),
    }));
  }

  function updateNodeField(field: WorkflowFieldDefinition, raw: string | boolean) {
    if (!selectedNode) return;
    try {
      const nextValue = parseFieldValue(field, raw);
      updateSelectedNode({ config: { ...selectedNode.config, [field.key]: nextValue } });
      setInspectorField(field.key);
      setError(null);
    } catch (parseError) {
      setError(
        parseError instanceof Error
          ? parseError.message
          : t("settings.automationStudio.invalidField", { label: catalogText(field.label, t) }),
      );
    }
  }

  function insertVariable(path: string) {
    if (!selectedNode || !inspectorField) return;
    updateSelectedNode({
      config: {
        ...selectedNode.config,
        [inspectorField]: { $ref: path },
      },
    });
  }

  async function persistDraft(): Promise<{ routineId: string; versionId: string }> {
    setError(null);
    const result = (await window.electronAPI.validateRoutineWorkflow(
      workflow,
      true,
    )) as WorkflowValidationResult;
    setValidation(result);
    if (result.issues.some((issue) => issue.severity === "error")) {
      throw new Error(translate(getLanguage(), "settings.automationStudio.resolveWorkflowErrors"));
    }
    if (selectedRoutineId) {
      await window.electronAPI.updateRoutine(selectedRoutineId, {
        name: routineSaveName(routineName),
        description: routineDescription.trim(),
        workspaceId: selectedWorkspaceId,
      });
      const saved = await window.electronAPI.saveRoutineWorkflowDraft(selectedRoutineId, workflow);
      flowBaselineRef.current = flowSignature;
      return { routineId: selectedRoutineId, versionId: saved.version.id };
    }
    const created = (await window.electronAPI.createRoutine({
      name: routineSaveName(routineName),
      description: routineDescription.trim(),
      enabled: false,
      workspaceId: selectedWorkspaceId,
      instructions: routineSaveInstructions(routineName),
      executionTarget: { kind: "workspace" },
      contextBindings: {},
      outputs: [{ kind: "task_only" }],
      approvalPolicy: { mode: "confirm_external" },
      connectorPolicy: { mode: "prefer", connectorIds: [] },
      workflow,
    })) as RoutineSummary;
    const versions = await window.electronAPI.listRoutineWorkflowVersions(created.id);
    const draftVersion = versions.find((version: Any) => version.status === "draft") || versions[0];
    if (!draftVersion)
      throw new Error(translate(getLanguage(), "settings.automationStudio.draftVersionNotCreated"));
    setSelectedRoutineId(created.id);
    flowBaselineRef.current = flowSignature;
    return { routineId: created.id, versionId: draftVersion.id };
  }

  async function saveDraft() {
    setBusy("save");
    setNotice(null);
    try {
      await persistDraft();
      setNotice({ key: "settings.automationStudio.draftSavedNotice" });
      await loadOverview();
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : translate(getLanguage(), "settings.automationStudio.draftSaveFailed"),
      );
    } finally {
      setBusy(null);
    }
  }

  async function activateFlow() {
    setBusy("activate");
    setNotice(null);
    try {
      const strictValidation = (await window.electronAPI.validateRoutineWorkflow(
        workflow,
        false,
      )) as WorkflowValidationResult;
      setValidation(strictValidation);
      if (!strictValidation.valid)
        throw new Error(
          translate(getLanguage(), "settings.automationStudio.requiredFieldsBeforeTurningOn"),
        );
      const saved = await persistDraft();
      await window.electronAPI.activateRoutineWorkflowVersion(saved.routineId, saved.versionId);
      setNotice({ key: "settings.automationStudio.flowTurnedOnNotice" });
      await loadOverview();
    } catch (activationError) {
      setError(
        activationError instanceof Error
          ? activationError.message
          : translate(getLanguage(), "settings.automationStudio.flowActivateFailed"),
      );
    } finally {
      setBusy(null);
    }
  }

  async function testFlow() {
    setBusy("test");
    setError(null);
    setNotice(null);
    setTestResult(null);
    try {
      const sample = JSON.parse(sampleJson) as Record<string, unknown>;
      const result = (await window.electronAPI.testRoutineWorkflow({
        routineId: selectedRoutineId || undefined,
        workflow,
        sampleEvent: sample,
        dryRun: true,
      })) as TestResult;
      setTestResult(result);
      setNotice({ key: "settings.automationStudio.dryRunCompletedNotice" });
    } catch (testError) {
      setError(
        testError instanceof Error
          ? testError.message
          : translate(getLanguage(), "settings.automationStudio.testRunFailed"),
      );
    } finally {
      setBusy(null);
    }
  }

  async function runNow() {
    if (!selectedRoutineId) return;
    setBusy("run");
    try {
      const run = await window.electronAPI.runRoutineNow(selectedRoutineId);
      setNotice({
        key: run
          ? "settings.automationStudio.workflowRunStartedNotice"
          : "settings.automationStudio.turnOnFlowBeforeRunningNotice",
      });
      await loadOverview();
      const ownerKey = libraryItems.find(
        (item) => item.owner === "routines" && item.id === selectedRoutineId,
      )?.key;
      if (ownerKey) {
        setSelectedActivityOwnerKey(ownerKey);
        setPendingActivityOwnerKey(ownerKey);
      }
      setActivityNeedsAttention(false);
      setView("activity");
    } catch (runError) {
      setError(
        runError instanceof Error
          ? runError.message
          : translate(getLanguage(), "settings.automationStudio.workflowStartFailed"),
      );
    } finally {
      setBusy(null);
    }
  }

  async function deactivateFlow() {
    if (!selectedRoutineId) return;
    setBusy("deactivate");
    setError(null);
    setNotice(null);
    try {
      await window.electronAPI.updateRoutine(selectedRoutineId, { enabled: false });
      setNotice({ key: "settings.automationStudio.flowTurnedOffNotice" });
      await loadOverview();
    } catch (deactivationError) {
      setError(
        deactivationError instanceof Error
          ? deactivationError.message
          : translate(getLanguage(), "settings.automationStudio.flowTurnOffFailed"),
      );
    } finally {
      setBusy(null);
    }
  }

  async function updateWorkflowRun(
    runId: string,
    action: () => Promise<unknown>,
    errorRef: CatalogRef,
  ) {
    if (busy || runId !== selectedRunId) return;
    setBusy("workflow-run");
    setError(null);
    try {
      await action();
    } catch (actionError) {
      setError(
        actionError instanceof Error ? actionError.message : resolveRef(getLanguage(), errorRef),
      );
    }
    try {
      const [nextRuns, nextRoutineRuns] = await Promise.allSettled([
        window.electronAPI.listRoutineWorkflowRuns(undefined, 60),
        window.electronAPI.listRoutineRuns(undefined, 200),
      ]);
      if (nextRuns.status === "fulfilled") setRuns(nextRuns.value as RoutineWorkflowRunRecord[]);
      if (nextRoutineRuns.status === "fulfilled")
        setRoutineRuns(nextRoutineRuns.value as RoutineRun[]);
      if (nextRuns.status === "rejected" || nextRoutineRuns.status === "rejected")
        setError(
          (current) =>
            current || translate(getLanguage(), "settings.automationStudio.activityRefreshFailed"),
        );
    } finally {
      setRunSteps((current) => (current?.runId === runId ? null : current));
      setWorkflowRunRefresh({ runId });
      setBusy(null);
    }
  }

  function respondToApproval(step: RoutineWorkflowStepRecord, approved: boolean) {
    return updateWorkflowRun(
      step.runId,
      () =>
        window.electronAPI.respondToRoutineWorkflowApproval({
          runId: step.runId,
          stepId: step.id,
          approved,
          approvalId: step.approvalId,
          reviewDigest: step.reviewDigest,
        }),
      { key: "settings.automationStudio.approvalRecordFailed" },
    );
  }

  async function createWorkflowSecret() {
    if (!newSecretName.trim() || !newSecretValue) return;
    setBusy("secret");
    setError(null);
    try {
      const saved = (await window.electronAPI.upsertRoutineWorkflowSecret({
        name: newSecretName.trim(),
        value: newSecretValue,
      })) as WorkflowSecretSummary;
      setWorkflowSecrets((current) => [
        ...current.filter((secret) => secret.id !== saved.id),
        saved,
      ]);
      if (selectedNode?.operation === "custom.webhook") {
        updateSelectedNode({ config: { ...selectedNode.config, secretRef: saved.id } });
      }
      setNewSecretName("");
      setNewSecretValue("");
      setNotice({ key: "settings.automationStudio.signingSecretStoredNotice" });
    } catch (secretError) {
      setError(
        secretError instanceof Error
          ? secretError.message
          : translate(getLanguage(), "settings.automationStudio.signingSecretStoreFailed"),
      );
    } finally {
      setBusy(null);
    }
  }

  async function removeWorkflowSecret(id: string) {
    setBusy(`secret:${id}`);
    setError(null);
    try {
      await window.electronAPI.removeRoutineWorkflowSecret(id);
      setWorkflowSecrets((current) => current.filter((secret) => secret.id !== id));
      setWorkflow((current) => ({
        ...current,
        nodes: current.nodes.map((node) =>
          node.config.secretRef === id
            ? { ...node, config: { ...node.config, secretRef: "" } }
            : node,
        ),
        updatedAt: Date.now(),
      }));
      setNotice({ key: "settings.automationStudio.signingSecretRemovedNotice" });
    } catch (secretError) {
      setError(
        secretError instanceof Error
          ? secretError.message
          : translate(getLanguage(), "settings.automationStudio.signingSecretRemoveFailed"),
      );
    } finally {
      setBusy(null);
    }
  }

  if (loading) return <StudioSkeleton />;

  return (
    <section
      className="automation-studio"
      aria-label={t("settings.automationStudio.studioTitle")}
      lang={language}
    >
      <header className="studio-topbar">
        <div>
          <span className="studio-eyebrow">{t("settings.automationStudio.studioTitle")}</span>
          <h2>{t("settings.automationStudio.studioTagline")}</h2>
        </div>
        <nav
          className="studio-view-tabs"
          aria-label={t("settings.automationStudio.studioViewsAriaLabel")}
        >
          {(["discover", "library", "builder", "activity"] as StudioView[]).map((item) => (
            <button
              key={item}
              className={view === item ? "active" : ""}
              onClick={() => setView(item)}
            >
              {t(VIEW_LABEL_KEY[item])}
            </button>
          ))}
        </nav>
      </header>

      <StudioInlineMessage
        error={error}
        notice={notice}
        language={language}
        onDismiss={() => {
          setError(null);
          setNotice(null);
        }}
      />

      {view === "discover" && capabilities && (
        <div className="studio-discover">
          <div className="studio-prompt-block">
            <div>
              <span className="studio-section-index">01</span>
              <h3>{t("settings.automationStudio.describeOutcomeHeading")}</h3>
              <p>{t("settings.automationStudio.describeOutcomeBody")}</p>
            </div>
            <div className="studio-prompt-input">
              <textarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder={t("settings.automationStudio.promptPlaceholder")}
                rows={4}
              />
              <button
                className="studio-primary"
                disabled={!prompt.trim() || busy === "generate"}
                onClick={() => void generateFromPrompt()}
              >
                {busy === "generate"
                  ? t("settings.automationStudio.creatingDraft")
                  : t("settings.automationStudio.createDraft")}
              </button>
            </div>
          </div>

          <div className="studio-template-heading">
            <div>
              <span className="studio-section-index">02</span>
              <h3>{t("settings.automationStudio.provenPatternHeading")}</h3>
            </div>
            <button className="studio-secondary" onClick={newBlankWorkflow}>
              {t("settings.automationStudio.blankFlow")}
            </button>
          </div>
          <div className="studio-template-grid">
            {capabilities.templates.map((template, index) => (
              <button
                key={template.id}
                className="studio-template"
                onClick={() => openTemplate(template)}
                style={{ "--studio-order": index } as React.CSSProperties}
              >
                <span>{catalogText(template.category, t)}</span>
                <strong>{catalogText(template.name, t)}</strong>
                <p>{catalogText(template.description, t)}</p>
                <small>{templateStepsLabel(template.workflow.nodes.length, t)}</small>
              </button>
            ))}
          </div>
        </div>
      )}

      {view === "library" && (
        <div className="studio-library">
          <div className="studio-library-summary">
            <div>
              <strong>{libraryItems.length}</strong>
              <span>{automationsCountLabel(libraryItems.length, t)}</span>
            </div>
            <div>
              <strong>{libraryItems.filter((item) => item.enabled).length}</strong>
              <span>{t("settings.automationStudio.withTriggersOn")}</span>
            </div>
            <button className="studio-primary" onClick={newBlankWorkflow}>
              {t("settings.automationStudio.newFlow")}
            </button>
          </div>
          {unavailable.some((source) => source !== "activeProfile") && (
            <div className="studio-source-warning" role="status">
              {t("settings.automationStudio.someSourcesCouldNotLoad", {
                sources: unavailable
                  .filter((source) => source !== "activeProfile")
                  .map((source) => t(SOURCE_LABEL_KEY[source]))
                  .join(", "),
              })}
            </div>
          )}
          {profileScope === "unknown" && (
            <div className="studio-source-warning" role="status">
              {t("settings.automationStudio.profileIdentityWarning")}
            </div>
          )}
          <div className="studio-library-search">
            <label className="studio-library-search-field">
              <SearchIcon size={15} />
              <input
                type="search"
                value={libraryQuery}
                onChange={(event) => setLibraryQuery(event.target.value)}
                placeholder={t("settings.automationStudio.findAutomationPlaceholder")}
                aria-label={t("settings.automationStudio.findAutomationAriaLabel")}
                aria-describedby="studio-library-search-hint"
              />
            </label>
            <span id="studio-library-search-hint">
              {t("settings.automationStudio.librarySearchHint")}
            </span>
          </div>
          {libraryItems.length === 0 ? (
            <StudioEmpty
              title={t("settings.automationStudio.noAutomationsTitle")}
              body={t("settings.automationStudio.noAutomationsBody")}
              action={t("settings.automationStudio.browseTemplates")}
              onAction={() => setView("discover")}
            />
          ) : (
            <div className="studio-library-layout">
              <div className="studio-flow-list">
                {visibleLibraryItems.map((item) => {
                  const recent = activityItems.find((run) => run.ownerKey === item.key);
                  return (
                    <button
                      key={item.key}
                      className={`studio-flow-row ${selectedLibraryKey === item.key ? "selected" : ""}`}
                      aria-pressed={selectedLibraryKey === item.key}
                      onClick={() => setSelectedLibraryKey(item.key)}
                    >
                      <span className={`studio-status-dot ${item.enabled ? "on" : "draft"}`} />
                      <div>
                        <strong>{item.name}</strong>
                        <p>{item.description}</p>
                      </div>
                      <span className="studio-kind-label">{automationKindLabel(item.kind, t)}</span>
                      <span className={`studio-run-state state-${recent?.execution || "idle"}`}>
                        {libraryRunStateLabel(recent?.execution, language)}
                      </span>
                      <time>{item.updatedAt ? formatRelativeTime(item.updatedAt, t) : ""}</time>
                    </button>
                  );
                })}
                {visibleLibraryItems.length === 0 && (
                  <p className="studio-muted">{t("settings.automationStudio.noSearchMatches")}</p>
                )}
              </div>
              <aside className="studio-library-detail">
                {!selectedLibraryItem ? (
                  <StudioEmpty
                    title={t("settings.automationStudio.selectAutomationTitle")}
                    body={t("settings.automationStudio.selectAutomationBody")}
                  />
                ) : (
                  <>
                    <span className="studio-eyebrow">
                      {automationKindLabel(selectedLibraryItem.kind, t)}
                    </span>
                    <h3>{selectedLibraryItem.name}</h3>
                    <p>{selectedLibraryItem.description}</p>
                    {selectedLibraryItem.owner === "routines" && (
                      <section
                        className="studio-routine-source-details"
                        aria-label={t("settings.automationStudio.routineDetailsAriaLabel")}
                      >
                        {routineDetailLoading && (
                          <p className="studio-muted">
                            {t("settings.automationStudio.loadingRoutineDetails")}
                          </p>
                        )}
                        {routineDetailError && (
                          <p className="studio-source-warning">{routineDetailError}</p>
                        )}
                        {selectedRoutineDetail?.id === selectedLibraryItem.id &&
                          (() => {
                            const detail = selectedRoutineDetail.routine;
                            const metadata = detail.contextBindings?.metadata || {};
                            const sourceTaskId = metadata.sourceTaskId;
                            const sourceTaskTitle = metadata.sourceTaskTitle;
                            const sourceSessionId = metadata.sourceSessionId;
                            const sourceLink = metadata.sourceLink;
                            const knownBindings = [
                              [
                                t("settings.automationStudio.bindingLabels.source"),
                                metadata.source,
                              ],
                              [
                                t("settings.automationStudio.bindingLabels.runMode"),
                                metadata.automationRunMode || metadata.runMode,
                              ],
                              [
                                t("settings.automationStudio.bindingLabels.threadFollowUp"),
                                metadata.threadAutomation,
                              ],
                              [
                                t("settings.automationStudio.bindingLabels.assignedAgentRole"),
                                metadata.assignedAgentRoleId,
                              ],
                              [
                                t("settings.automationStudio.bindingLabels.targetTask"),
                                metadata.targetTaskId,
                              ],
                            ].filter((entry): entry is [string, string] => Boolean(entry[1]));
                            return (
                              <>
                                <details className="studio-routine-instructions">
                                  <summary>
                                    {t("settings.automationStudio.savedInstructions")}
                                  </summary>
                                  <pre>
                                    {detail.instructions ||
                                      detail.prompt ||
                                      t("settings.automationStudio.noSavedInstructions")}
                                  </pre>
                                </details>
                                <div className="studio-routine-context">
                                  <strong>{t("settings.automationStudio.contextBindings")}</strong>
                                  {detail.contextBindings?.chatContext ? (
                                    <div>
                                      <span>{t("settings.automationStudio.chat")}</span>
                                      <code>
                                        {detail.contextBindings.chatContext.channelType} ·{" "}
                                        {detail.contextBindings.chatContext.channelId}
                                      </code>
                                    </div>
                                  ) : (
                                    <p>{t("settings.automationStudio.noChatContextBinding")}</p>
                                  )}
                                  {knownBindings.map(([label, value]) => (
                                    <div key={label}>
                                      <span>{label}</span>
                                      <code>{value}</code>
                                    </div>
                                  ))}
                                  {Object.keys(metadata).length >
                                    knownBindings.length +
                                      Number(Boolean(sourceTaskId)) +
                                      Number(Boolean(sourceSessionId)) +
                                      Number(Boolean(sourceLink)) && (
                                    <small>
                                      {t("settings.automationStudio.moreMetadataInRoutineEditor")}
                                    </small>
                                  )}
                                </div>
                                <div className="studio-routine-provenance">
                                  <strong>{t("settings.automationStudio.sourceProvenance")}</strong>
                                  {sourceTaskId ? (
                                    <div>
                                      <span>{t("settings.automationStudio.sourceTask")}</span>
                                      <code>{sourceTaskId}</code>
                                      {sourceTaskTitle && <small>{sourceTaskTitle}</small>}
                                      {onOpenTask && (
                                        <button
                                          className="studio-secondary"
                                          onClick={() => onOpenTask(sourceTaskId)}
                                        >
                                          {t("settings.automationStudio.openSourceTask")}
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <div>
                                      <span>{t("settings.automationStudio.sourceTask")}</span>
                                      <small>{t("settings.automationStudio.noSourceTaskId")}</small>
                                    </div>
                                  )}
                                  {sourceSessionId ? (
                                    <div>
                                      <span>{t("settings.automationStudio.sourceSession")}</span>
                                      <code>{sourceSessionId}</code>
                                    </div>
                                  ) : (
                                    <div>
                                      <span>{t("settings.automationStudio.sourceSession")}</span>
                                      <small>
                                        {t("settings.automationStudio.noSourceSessionId")}
                                      </small>
                                    </div>
                                  )}
                                  {sourceLink ? (
                                    <div>
                                      <span>{t("settings.automationStudio.savedDeepLink")}</span>
                                      <code>{sourceLink}</code>
                                      {(() => {
                                        const linkedTaskId = taskIdFromSavedDeepLink(sourceLink);
                                        const isWebLink = /^https?:\/\//i.test(sourceLink);
                                        const canOpen = Boolean(
                                          (linkedTaskId && onOpenTask) || isWebLink,
                                        );
                                        return (
                                          <button
                                            className="studio-secondary"
                                            disabled={!canOpen}
                                            title={
                                              canOpen
                                                ? undefined
                                                : t(
                                                    "settings.automationStudio.deepLinkSchemeUnavailable",
                                                  )
                                            }
                                            onClick={() => {
                                              if (linkedTaskId && onOpenTask) {
                                                onOpenTask(linkedTaskId);
                                              } else if (isWebLink) {
                                                void window.electronAPI
                                                  .openExternal(sourceLink)
                                                  .catch((linkError: unknown) =>
                                                    setError(
                                                      linkError instanceof Error
                                                        ? linkError.message
                                                        : t(
                                                            "settings.automationStudio.savedDeepLinkOpenFailed",
                                                          ),
                                                    ),
                                                  );
                                              }
                                            }}
                                          >
                                            {t("settings.automationStudio.openSavedDeepLink")}
                                          </button>
                                        );
                                      })()}
                                    </div>
                                  ) : (
                                    <div>
                                      <span>{t("settings.automationStudio.savedDeepLink")}</span>
                                      <small>
                                        {t("settings.automationStudio.noSourceDeepLink")}
                                      </small>
                                    </div>
                                  )}
                                </div>
                              </>
                            );
                          })()}
                      </section>
                    )}
                    <dl>
                      <div>
                        <dt>{t("settings.automationStudio.owner")}</dt>
                        <dd>{selectedLibraryItem.owner}</dd>
                      </div>
                      <div>
                        <dt>{t("settings.automationStudio.ownerId")}</dt>
                        <dd>
                          <code>{selectedLibraryItem.id}</code>
                        </dd>
                      </div>
                      <div>
                        <dt>{t("settings.automationStudio.currentProfile")}</dt>
                        <dd>
                          {profileLabel ||
                            (profileScope === "unknown"
                              ? t("settings.automationStudio.unavailable")
                              : t("settings.automationStudio.currentProfile"))}
                          {profileScope !== "unknown" && <code> {profileScope}</code>}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("settings.automationStudio.triggers")}</dt>
                        <dd>{selectedLibraryItem.triggerSummary}</dd>
                      </div>
                      <div>
                        <dt>{t("settings.automationStudio.state")}</dt>
                        <dd>
                          {selectedLibraryItem.enabled === null
                            ? t("settings.automationStudio.dependsOnSharedListener")
                            : selectedLibraryItem.enabled
                              ? t("settings.automationStudio.triggersOn")
                              : t("settings.automationStudio.triggersOff")}
                        </dd>
                      </div>
                      {selectedLibraryItem.activeVersionId && (
                        <div>
                          <dt>{t("settings.automationStudio.activeVersion")}</dt>
                          <dd>
                            <code>{selectedLibraryItem.activeVersionId}</code>
                          </dd>
                        </div>
                      )}
                      {selectedLibraryItem.workTarget && (
                        <div>
                          <dt>{t("settings.automationStudio.workTarget")}</dt>
                          <dd>{selectedLibraryItem.workTarget}</dd>
                        </div>
                      )}
                      {selectedLibraryItem.schedulerOwner && (
                        <div>
                          <dt>{t("settings.automationStudio.scheduler")}</dt>
                          <dd>{selectedLibraryItem.schedulerOwner}</dd>
                        </div>
                      )}
                      {selectedLibraryItem.timezone && (
                        <div>
                          <dt>{t("settings.automationStudio.timezone")}</dt>
                          <dd>{selectedLibraryItem.timezone}</dd>
                        </div>
                      )}
                      <div>
                        <dt>{t("settings.automationStudio.behavior")}</dt>
                        <dd>{selectedLibraryItem.detail}</dd>
                      </div>
                    </dl>
                    {selectedLibraryItem.linkedChildren.length > 0 && (
                      <div className="studio-linked-children">
                        <strong>{t("settings.automationStudio.compiledEngineResources")}</strong>
                        {selectedLibraryItem.linkedChildren.map((child) => (
                          <code key={child}>{child}</code>
                        ))}
                      </div>
                    )}
                    {selectedLibraryItem.linkageWarning && (
                      <p className="studio-source-warning">{selectedLibraryItem.linkageWarning}</p>
                    )}
                    {selectedLibraryItem.legacyHookRevision && (
                      <p className="studio-source-warning">
                        {t("settings.automationStudio.legacyRuleWarning", {
                          index: (selectedLibraryItem.legacyHookIndex || 0) + 1,
                        })}
                      </p>
                    )}
                    <div className="studio-library-actions">
                      <button
                        className="studio-primary"
                        disabled={!selectedLibraryItem.actions.run.supported || !!busy}
                        title={selectedLibraryItem.actions.run.reason}
                        onClick={() => void runLibraryItem(selectedLibraryItem)}
                      >
                        {t("settings.automationStudio.runNow")}
                      </button>
                      {selectedLibraryItem.enabled !== null && (
                        <button
                          className="studio-secondary"
                          disabled={!selectedLibraryItem.actions.pause.supported || !!busy}
                          title={selectedLibraryItem.actions.pause.reason}
                          onClick={() =>
                            void setLibraryEnabled(
                              selectedLibraryItem,
                              !selectedLibraryItem.enabled,
                            )
                          }
                        >
                          {selectedLibraryItem.enabled
                            ? t("settings.automationStudio.turnTriggersOff")
                            : t("settings.automationStudio.turnTriggersOn")}
                        </button>
                      )}
                      {selectedLibraryItem.kind === "structured" && (
                        <button
                          className="studio-secondary"
                          onClick={() => {
                            const routine = routines.find(
                              (entry) => entry.id === selectedLibraryItem.id,
                            );
                            if (routine) openWorkflow(routine);
                          }}
                        >
                          {t("settings.automationStudio.openBuilder")}
                        </button>
                      )}
                      <button
                        className="studio-secondary"
                        onClick={() => void openAdvanced(selectedLibraryItem)}
                      >
                        {selectedLibraryItem.actions.edit.supported
                          ? t("settings.automationStudio.editInOwner")
                          : t("settings.automationStudio.openOwner")}
                      </button>
                      <button
                        className="studio-secondary"
                        onClick={() => {
                          setSelectedActivityOwnerKey(selectedLibraryItem.key);
                          setPendingActivityOwnerKey(selectedLibraryItem.key);
                          setSelectedActivityKey(null);
                          setActivityNeedsAttention(false);
                          setView("activity");
                        }}
                      >
                        {t("settings.automationStudio.reviewActivity")}
                      </button>
                    </div>
                    {!selectedLibraryItem.actions.run.supported && (
                      <small>{selectedLibraryItem.actions.run.reason}</small>
                    )}
                    {!selectedLibraryItem.actions.pause.supported && (
                      <small>{selectedLibraryItem.actions.pause.reason}</small>
                    )}
                    {!selectedLibraryItem.actions.edit.supported && (
                      <small>{selectedLibraryItem.actions.edit.reason}</small>
                    )}
                  </>
                )}
              </aside>
            </div>
          )}
        </div>
      )}

      {view === "builder" && capabilities && (
        <div className="studio-builder-shell">
          <aside className="studio-catalog">
            <div className="studio-pane-heading">
              <span>{t("settings.automationStudio.actions")}</span>
              <small>{filteredOperations.length}</small>
            </div>
            {pendingConnection && (
              <div className={`studio-branch-target branch-${pendingConnection.sourcePort}`}>
                <span>{nextActionBranchLabel(pendingConnection.sourcePort, t)}</span>
                <button type="button" onClick={() => setPendingConnection(null)}>
                  {t("settings.automationStudio.clear")}
                </button>
              </div>
            )}
            <input
              value={catalogQuery}
              onChange={(event) => setCatalogQuery(event.target.value)}
              placeholder={t("settings.automationStudio.findActionPlaceholder")}
              aria-label={t("settings.automationStudio.findActionAriaLabel")}
            />
            <div className="studio-catalog-scroll">
              {Object.entries(groupedOperations).map(([category, operations]) => {
                const Icon = CATEGORY_ICON[category] || CodeIcon;
                return (
                  <section key={category}>
                    <h4>
                      <Icon size={15} />
                      {catalogText(category, t)}
                    </h4>
                    {operations.map((operation) => (
                      <button key={operation.id} onClick={() => addOperation(operation)}>
                        <span>{catalogText(operation.name, t)}</span>
                        <small>
                          {operation.availability === "preview"
                            ? t("settings.automationStudio.preview")
                            : operation.provider}
                        </small>
                      </button>
                    ))}
                  </section>
                );
              })}
            </div>
          </aside>

          <main className="studio-canvas">
            <div className="studio-flow-meta">
              <div>
                <input
                  value={displaySystemLabel(routineName, routineNameSystemKey, t)}
                  onChange={(event) => {
                    setRoutineName(event.target.value);
                    setRoutineNameSystemKey(null);
                  }}
                  aria-label={t("settings.automationStudio.flowNameAriaLabel")}
                />
                <input
                  value={displayGeneratedDescription(
                    routineDescription,
                    routineDescriptionSystemPrompt,
                    t,
                  )}
                  onChange={(event) => {
                    setRoutineDescription(event.target.value);
                    setRoutineDescriptionSystemPrompt(null);
                  }}
                  placeholder={t("settings.automationStudio.flowDescriptionPlaceholder")}
                  aria-label={t("settings.automationStudio.flowDescriptionAriaLabel")}
                />
                <select
                  value={selectedWorkspaceId}
                  onChange={(event) => setSelectedWorkspaceId(event.target.value)}
                  aria-label={t("settings.automationStudio.flowWorkspaceAriaLabel")}
                >
                  {workspaces.map((workspace) => (
                    <option value={workspace.id} key={workspace.id}>
                      {workspace.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="studio-builder-actions">
                <button
                  className="studio-secondary"
                  disabled={Boolean(busy)}
                  onClick={() => void testFlow()}
                >
                  <PlayIcon size={15} />
                  {t("settings.automationStudio.test")}
                </button>
                <button
                  className="studio-secondary"
                  disabled={Boolean(busy)}
                  onClick={() => void saveDraft()}
                >
                  {busy === "save"
                    ? t("settings.automationStudio.saving")
                    : t("settings.automationStudio.saveDraft")}
                </button>
                {selectedRoutineId &&
                  routines.find((routine) => routine.id === selectedRoutineId)?.enabled && (
                    <>
                      <button
                        className="studio-secondary studio-danger-action"
                        disabled={Boolean(busy)}
                        onClick={() => void deactivateFlow()}
                      >
                        {busy === "deactivate"
                          ? t("settings.automationStudio.turningOff")
                          : t("settings.automationStudio.turnOff")}
                      </button>
                      <button
                        className="studio-secondary"
                        disabled={Boolean(busy)}
                        onClick={() => void runNow()}
                      >
                        {t("settings.automationStudio.runNow")}
                      </button>
                    </>
                  )}
                <button
                  className="studio-primary"
                  disabled={Boolean(busy)}
                  onClick={() => void activateFlow()}
                >
                  {busy === "activate"
                    ? t("settings.automationStudio.turningOn")
                    : t("settings.automationStudio.turnOn")}
                </button>
              </div>
            </div>

            <div className="studio-canvas-workspace">
              <div className="studio-starter-picker">
                <span>{t("settings.automationStudio.starter")}</span>
                <select
                  value={
                    workflow.nodes.find((node) => node.id === workflow.starterNodeId)?.operation ||
                    "starter.manual"
                  }
                  onChange={(event) => {
                    const operation = capabilities.operations.find(
                      (candidate) => candidate.id === event.target.value,
                    );
                    if (operation) selectStarter(operation);
                  }}
                >
                  {capabilities.operations
                    .filter((operation) => operation.kind === "starter")
                    .map((operation) => (
                      <option value={operation.id} key={operation.id}>
                        {catalogText(operation.name, t)}
                        {operation.availability === "preview"
                          ? t("settings.automationStudio.previewSuffix")
                          : ""}
                      </option>
                    ))}
                </select>
              </div>

              <div className="studio-node-flow">
                {orderedNodes.map((node, index) => {
                  const operation = capabilities.operations.find(
                    (candidate) => candidate.id === node.operation,
                  );
                  const Icon = CATEGORY_ICON[operation?.category || ""] || CodeIcon;
                  const incomingEdge = workflow.edges.find((edge) => edge.targetNodeId === node.id);
                  return (
                    <div key={node.id} className="studio-node-wrap">
                      {index > 0 && <span className="studio-connector-line" />}
                      <button
                        className={`studio-node ${selectedNodeId === node.id ? "selected" : ""}`}
                        onClick={() => setSelectedNodeId(node.id)}
                      >
                        <span className="studio-node-icon">
                          <Icon size={18} />
                        </span>
                        <span>
                          <small>{nodeKindLabel(node.kind, t)}</small>
                          <strong>
                            {displaySystemLabel(
                              node.name,
                              systemNodeNameKey(systemNodeNameKeys, node.id),
                              t,
                            )}
                          </strong>
                          <em>{operation?.provider || "CoWork"}</em>
                          {incomingEdge?.sourcePort === "true" && (
                            <b className="studio-branch-label branch-true">
                              {t("settings.automationStudio.yesBranch")}
                            </b>
                          )}
                          {incomingEdge?.sourcePort === "false" && (
                            <b className="studio-branch-label branch-false">
                              {t("settings.automationStudio.noBranch")}
                            </b>
                          )}
                        </span>
                        <span className={`studio-risk risk-${operation?.risk || "read"}`}>
                          {formatRisk(operation?.risk, t)}
                        </span>
                      </button>
                    </div>
                  );
                })}
                <button
                  className="studio-add-step"
                  onClick={() =>
                    document.querySelector<HTMLInputElement>(".studio-catalog > input")?.focus()
                  }
                >
                  {t("settings.automationStudio.addNextAction")}
                </button>
              </div>
            </div>
          </main>

          <aside className="studio-inspector">
            {selectedNode && selectedOperation ? (
              <>
                <div className="studio-pane-heading">
                  <span>{t("settings.automationStudio.configure")}</span>
                  <small>{selectedOperation.provider}</small>
                </div>
                <div className="studio-inspector-title">
                  <input
                    value={displaySystemLabel(
                      selectedNode.name,
                      systemNodeNameKey(systemNodeNameKeys, selectedNode.id),
                      t,
                    )}
                    onChange={(event) => {
                      updateSelectedNode({ name: event.target.value });
                      setSystemNodeNameKeys((current) => {
                        if (!Object.hasOwn(current, selectedNode.id)) return current;
                        const next = { ...current };
                        delete next[selectedNode.id];
                        return next;
                      });
                    }}
                    aria-label={t("settings.automationStudio.stepNameAriaLabel")}
                  />
                  {selectedNode.id !== workflow.starterNodeId && (
                    <button
                      onClick={() => removeNode(selectedNode.id)}
                      aria-label={t("settings.automationStudio.removeStepAriaLabel")}
                    >
                      <TrashIcon size={16} />
                    </button>
                  )}
                </div>
                <p>{catalogText(selectedOperation.description, t)}</p>
                {selectedNode.kind === "condition" && (
                  <div className="studio-branch-builder">
                    <span>{t("settings.automationStudio.addNextActionTo")}</span>
                    <div>
                      <button
                        type="button"
                        className={
                          pendingConnection?.sourceNodeId === selectedNode.id &&
                          pendingConnection.sourcePort === "true"
                            ? "selected"
                            : ""
                        }
                        onClick={() => {
                          setPendingConnection({
                            sourceNodeId: selectedNode.id,
                            sourcePort: "true",
                          });
                          document
                            .querySelector<HTMLInputElement>(".studio-catalog > input")
                            ?.focus();
                        }}
                      >
                        {t("settings.automationStudio.yesBranch")}
                      </button>
                      <button
                        type="button"
                        className={
                          pendingConnection?.sourceNodeId === selectedNode.id &&
                          pendingConnection.sourcePort === "false"
                            ? "selected"
                            : ""
                        }
                        onClick={() => {
                          setPendingConnection({
                            sourceNodeId: selectedNode.id,
                            sourcePort: "false",
                          });
                          document
                            .querySelector<HTMLInputElement>(".studio-catalog > input")
                            ?.focus();
                        }}
                      >
                        {t("settings.automationStudio.noBranch")}
                      </button>
                    </div>
                    <small>{t("settings.automationStudio.selectBranchThenAction")}</small>
                  </div>
                )}
                <div className="studio-field-list">
                  {selectedOperation.fields.map((field) => (
                    <StudioField
                      key={field.key}
                      field={field}
                      value={selectedNode.config[field.key]}
                      onFocus={() => setInspectorField(field.key)}
                      onChange={(value) => updateNodeField(field, value)}
                      optionsOverride={
                        field.key === "secretRef"
                          ? workflowSecrets.map((secret) => ({
                              value: secret.id,
                              label: secret.name,
                            }))
                          : undefined
                      }
                    />
                  ))}
                </div>
                {selectedNode.operation === "custom.webhook" && (
                  <details className="studio-secret-manager" open={workflowSecrets.length === 0}>
                    <summary>{t("settings.automationStudio.signingSecrets")}</summary>
                    <p>{t("settings.automationStudio.signingSecretsHint")}</p>
                    {workflowSecrets.map((secret) => (
                      <div className="studio-secret-row" key={secret.id}>
                        <span>
                          <strong>{secret.name}</strong>
                          <small>{t("settings.automationStudio.configured")}</small>
                        </span>
                        <button
                          type="button"
                          disabled={busy === `secret:${secret.id}`}
                          onClick={() => void removeWorkflowSecret(secret.id)}
                        >
                          {t("settings.automationStudio.remove")}
                        </button>
                      </div>
                    ))}
                    <label>
                      {t("settings.automationStudio.name")}
                      <input
                        value={newSecretName}
                        onChange={(event) => setNewSecretName(event.target.value)}
                        placeholder={t("settings.automationStudio.secretNamePlaceholder")}
                      />
                    </label>
                    <label>
                      {t("settings.automationStudio.secretValue")}
                      <input
                        type="password"
                        value={newSecretValue}
                        onChange={(event) => setNewSecretValue(event.target.value)}
                        autoComplete="new-password"
                      />
                    </label>
                    <button
                      className="studio-secondary"
                      type="button"
                      disabled={!newSecretName.trim() || !newSecretValue || busy === "secret"}
                      onClick={() => void createWorkflowSecret()}
                    >
                      {busy === "secret"
                        ? t("settings.automationStudio.storing")
                        : t("settings.automationStudio.storeAndSelect")}
                    </button>
                  </details>
                )}
                <div className="studio-variable-picker">
                  <h4>{t("settings.automationStudio.variables")}</h4>
                  <p>{t("settings.automationStudio.variablesHint")}</p>
                  <div>
                    {availableVariables.map((variable) => (
                      <button
                        key={variable.path}
                        disabled={!inspectorField}
                        onClick={() => insertVariable(variable.path)}
                      >
                        {variable.label}
                      </button>
                    ))}
                  </div>
                </div>
                <details className="studio-advanced-settings">
                  <summary>{t("settings.automationStudio.reliabilityAndApprovals")}</summary>
                  <label>
                    {t("settings.automationStudio.failureBehavior")}
                    <select
                      value={selectedNode.onError || "fail"}
                      onChange={(event) =>
                        updateSelectedNode({ onError: event.target.value as "fail" | "continue" })
                      }
                    >
                      <option value="fail">{t("settings.automationStudio.stopFlow")}</option>
                      <option value="continue">{t("settings.automationStudio.continue")}</option>
                    </select>
                  </label>
                  <label>
                    {t("settings.automationStudio.approval")}
                    <select
                      value={selectedNode.approvalMode || "inherit"}
                      onChange={(event) =>
                        updateSelectedNode({
                          approvalMode: event.target.value as RoutineWorkflowNode["approvalMode"],
                        })
                      }
                    >
                      <option value="inherit">
                        {t("settings.automationStudio.useFlowPolicy")}
                      </option>
                      <option value="always_confirm">
                        {t("settings.automationStudio.alwaysConfirm")}
                      </option>
                      <option value="never_confirm_safe">
                        {t("settings.automationStudio.skipForSafeActions")}
                      </option>
                    </select>
                  </label>
                  <label>
                    {t("settings.automationStudio.retryAttempts")}
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={selectedNode.retry?.maxAttempts || 1}
                      onChange={(event) =>
                        updateSelectedNode({
                          retry: { ...selectedNode.retry, maxAttempts: Number(event.target.value) },
                        })
                      }
                    />
                  </label>
                </details>
              </>
            ) : (
              <StudioEmpty
                title={t("settings.automationStudio.selectStepTitle")}
                body={t("settings.automationStudio.selectStepBody")}
              />
            )}
          </aside>

          <section className="studio-test-drawer">
            <div className="studio-pane-heading">
              <span>{t("settings.automationStudio.testAndScopeReview")}</span>
              <small>{t("settings.automationStudio.dryRun")}</small>
            </div>
            <div className="studio-test-grid">
              <label>
                {t("settings.automationStudio.sampleEvent")}
                <textarea
                  rows={7}
                  value={sampleJson}
                  onChange={(event) => setSampleJson(event.target.value)}
                  spellCheck={false}
                />
              </label>
              <div className="studio-scope-review">
                <h4>{t("settings.automationStudio.requiredGoogleScopes")}</h4>
                {googleAccounts.length > 0 && (
                  <label>
                    {t("settings.automationStudio.googleAccount")}
                    <select
                      value={workflow.accountBindings?.["google-workspace"] || ""}
                      onChange={(event) =>
                        setWorkflow((current) => ({
                          ...current,
                          accountBindings: {
                            ...current.accountBindings,
                            "google-workspace": event.target.value,
                          },
                          updatedAt: Date.now(),
                        }))
                      }
                    >
                      <option value="">
                        {workflow.nodes.some((node) => node.operation === "ai.recap_unread_emails")
                          ? t("settings.automationStudio.selectAccount")
                          : t("settings.automationStudio.currentActiveAccount")}
                      </option>
                      {googleAccounts.map((email) => (
                        <option value={email} key={email}>
                          {email}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {requiredScopes.length ? (
                  requiredScopes.map((scope) => (
                    <code key={scope}>{scope.replace("https://www.googleapis.com/auth/", "")}</code>
                  ))
                ) : (
                  <span>{t("settings.automationStudio.noGoogleScopesRequired")}</span>
                )}
                {validation?.issues.map((issue) => (
                  <p key={`${issue.code}:${issue.path}`} className={issue.severity}>
                    {issue.message}
                  </p>
                ))}
              </div>
              <div className="studio-test-result">
                <h4>{t("settings.automationStudio.latestTest")}</h4>
                {!testResult ? (
                  <span>{t("settings.automationStudio.noTestRunYet")}</span>
                ) : (
                  testResult.steps.map((step) => (
                    <div key={step.id}>
                      <span className={`studio-status-dot ${step.status}`} />
                      <strong>{step.operation}</strong>
                      <small>{statusLabel(step.status, t)}</small>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      {view === "activity" && (
        <div className="studio-activity">
          <aside>
            <div className="studio-pane-heading">
              <span>{t("settings.automationStudio.activity")}</span>
              <small>{visibleActivityItems.length}</small>
            </div>
            <label className="studio-activity-owner-filter">
              <span>{t("settings.automationStudio.automationHistory")}</span>
              <select
                value={selectedActivityOwnerKey || ""}
                onChange={(event) => {
                  setSelectedActivityOwnerKey(event.target.value || null);
                  setSelectedActivityKey(null);
                  setPendingActivityOwnerKey(null);
                }}
              >
                <option value="">{t("settings.automationStudio.promptAndWorkflowRuns")}</option>
                {libraryItems.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.name} · {automationKindLabel(item.kind, t)}
                  </option>
                ))}
              </select>
            </label>
            {activityHistoryLoading && (
              <p className="studio-muted">
                {t("settings.automationStudio.loadingSelectedAutomationHistory")}
              </p>
            )}
            {activityHistoryError && (
              <p className="studio-source-warning" role="status">
                {activityHistoryError}
              </p>
            )}
            {!selectedActivityOwnerKey && (
              <p className="studio-muted">{t("settings.automationStudio.activityOwnerHint")}</p>
            )}
            <label className="studio-activity-filter">
              <input
                type="checkbox"
                checked={activityNeedsAttention}
                onChange={(event) => setActivityNeedsAttention(event.target.checked)}
              />
              {t("settings.automationStudio.needsAttention")}
            </label>
            {visibleActivityItems.length === 0 && !activityHistoryLoading ? (
              <StudioEmpty
                title={
                  ownerActivityItems.length > 0
                    ? t("settings.automationStudio.nothingNeedsAttention")
                    : !selectedActivityOwnerKey
                      ? t("settings.automationStudio.noActivityYet")
                      : selectedActivityOwner?.kind === "webhook"
                        ? t("settings.automationStudio.ruleHistoryUnavailable")
                        : activityHistoryError
                          ? t("settings.automationStudio.historyCouldNotBeLoaded")
                          : t("settings.automationStudio.noRecordedActivity")
                }
                body={
                  ownerActivityItems.length > 0
                    ? t("settings.automationStudio.clearNeedsAttentionBody")
                    : !selectedActivityOwnerKey
                      ? t("settings.automationStudio.runOrSelectOwnerBody")
                      : selectedActivityOwner?.kind === "webhook"
                        ? t("settings.automationStudio.webhookHistoryUnavailableBody")
                        : activityHistoryError
                          ? t("settings.automationStudio.historyUnconfirmedBody")
                          : t("settings.automationStudio.noRetainedActivityBody")
                }
              />
            ) : (
              visibleActivityItems.map((item) => (
                <button
                  key={item.key}
                  className={selectedActivityKey === item.key ? "selected" : ""}
                  onClick={() => setSelectedActivityKey(item.key)}
                >
                  <span
                    className={`studio-status-dot ${item.needsAttention ? "failed" : item.execution}`}
                  />
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {item.source} · {formatRelativeTime(item.at, t)}
                    </small>
                  </span>
                  <em>{item.approval || statusLabel(item.execution, t)}</em>
                </button>
              ))
            )}
          </aside>
          <main>
            {unavailable.some((source) => source !== "activeProfile") && (
              <div className="studio-source-warning" role="status">
                {t("settings.automationStudio.someActivitySourcesCouldNotLoad", {
                  sources: unavailable
                    .filter((source) => source !== "activeProfile")
                    .map((source) => t(SOURCE_LABEL_KEY[source]))
                    .join(", "),
                })}
              </div>
            )}
            {!selectedActivityItem ? (
              <StudioEmpty
                title={t("settings.automationStudio.selectActivityItemTitle")}
                body={t("settings.automationStudio.selectActivityItemBody")}
              />
            ) : selectedRunId ? (
              <>
                <div className="studio-activity-header">
                  <div>
                    <span>{selectedActivityItem.source}</span>
                    <code>{selectedRunId}</code>
                  </div>
                  {["queued", "running", "waiting_for_approval"].includes(
                    selectedRun?.status ?? "",
                  ) && (
                    <button
                      className="studio-secondary"
                      disabled={Boolean(busy)}
                      onClick={() =>
                        void updateWorkflowRun(
                          selectedRunId,
                          () => window.electronAPI.cancelRoutineWorkflowRun(selectedRunId),
                          { key: "settings.automationStudio.cancelRunFailed" },
                        )
                      }
                    >
                      {t("settings.automationStudio.cancelRun")}
                    </button>
                  )}
                </div>
                {!selectedRunSteps ? (
                  <p className="studio-muted" role="status">
                    {t("settings.automationStudio.loadingRunSteps")}
                  </p>
                ) : selectedRunSteps.error ? (
                  <p className="studio-source-warning" role="alert">
                    {selectedRunSteps.error}
                  </p>
                ) : steps.length === 0 ? (
                  <p className="studio-muted">{t("settings.automationStudio.noStepsRecorded")}</p>
                ) : null}
                <div className="studio-step-timeline">
                  {steps.map((step) => (
                    <article key={step.id}>
                      <span className={`studio-status-dot ${step.status}`} />
                      <div>
                        <small>{step.operation}</small>
                        <strong>{statusLabel(step.status, t)}</strong>
                        {step.error && <p>{step.error}</p>}
                        <em>{attemptsLabel(step.attemptCount, t)}</em>
                      </div>
                      {step.status === "waiting_for_approval" && (
                        <details className="studio-step-review" open>
                          <summary>
                            {actionDetailsSummaryLabel(Boolean(step.reviewDigest), t)}
                          </summary>
                          <p className="studio-review-note">
                            {t("settings.automationStudio.approvalReviewNote")}
                          </p>
                          <pre>{JSON.stringify(step.input || {}, null, 2)}</pre>
                        </details>
                      )}
                      {step.status === "waiting_for_approval" && (
                        <div className="studio-approval-actions">
                          <button
                            className="studio-secondary"
                            disabled={Boolean(busy)}
                            onClick={() => void respondToApproval(step, false)}
                          >
                            {t("settings.automationStudio.reject")}
                          </button>
                          <button
                            className="studio-primary"
                            disabled={Boolean(busy)}
                            onClick={() => void respondToApproval(step, true)}
                          >
                            {step.reviewDigest
                              ? t("settings.automationStudio.approveOnce")
                              : t("settings.automationStudio.refreshReview")}
                          </button>
                        </div>
                      )}
                      {step.output && (
                        <details>
                          <summary>{t("settings.automationStudio.output")}</summary>
                          <pre>{JSON.stringify(step.output, null, 2)}</pre>
                        </details>
                      )}
                    </article>
                  ))}
                </div>
                {steps.some((step) => step.output?.taskId) && onOpenTask && (
                  <button
                    className="studio-secondary"
                    onClick={() => {
                      const taskId = steps.find((step) => typeof step.output?.taskId === "string")
                        ?.output?.taskId;
                      if (typeof taskId === "string") onOpenTask(taskId);
                    }}
                  >
                    {t("settings.automationStudio.openBackingTask")}
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="studio-activity-header">
                  <div>
                    <span>{selectedActivityItem.source}</span>
                    <code>{selectedActivityItem.runId}</code>
                  </div>
                </div>
                <dl className="studio-activity-facts">
                  <div>
                    <dt>{t("settings.automationStudio.execution")}</dt>
                    <dd>{statusLabel(selectedActivityItem.execution, t)}</dd>
                  </div>
                  {selectedActivityItem.delivery && (
                    <div>
                      <dt>{t("settings.automationStudio.delivery")}</dt>
                      <dd>{statusLabel(selectedActivityItem.delivery, t)}</dd>
                    </div>
                  )}
                  {selectedActivityItem.approval && (
                    <div>
                      <dt>{t("settings.automationStudio.approval")}</dt>
                      <dd>{selectedActivityItem.approval}</dd>
                    </div>
                  )}
                  <div>
                    <dt>{t("settings.automationStudio.recorded")}</dt>
                    <dd>{new Date(selectedActivityItem.at).toLocaleString()}</dd>
                  </div>
                  {selectedActivityItem.detail && (
                    <div>
                      <dt>{t("settings.automationStudio.nativeDetail")}</dt>
                      <dd>{selectedActivityItem.detail}</dd>
                    </div>
                  )}
                  {selectedActivityItem.retention && (
                    <div>
                      <dt>{t("settings.automationStudio.history")}</dt>
                      <dd>{selectedActivityItem.retention}</dd>
                    </div>
                  )}
                  {selectedActivityItem.workflowVersionId && (
                    <div>
                      <dt>{t("settings.automationStudio.workflowVersion")}</dt>
                      <dd>
                        <code>{selectedActivityItem.workflowVersionId}</code>
                      </dd>
                    </div>
                  )}
                  {!selectedActivityItem.workflowRunId &&
                    selectedActivityItem.owner === "routines" && (
                      <div>
                        <dt>{t("settings.automationStudio.linkage")}</dt>
                        <dd>{t("settings.automationStudio.routineHistoryNoWorkflowLink")}</dd>
                      </div>
                    )}
                </dl>
                {selectedActivityItem.taskId && onOpenTask && (
                  <button
                    className="studio-secondary"
                    onClick={() => onOpenTask(selectedActivityItem.taskId!)}
                  >
                    {t("settings.automationStudio.openBackingTask")}
                  </button>
                )}
                {libraryItems.find((item) => item.key === selectedActivityItem.ownerKey) && (
                  <button
                    className="studio-secondary"
                    onClick={() => {
                      const ownerItem = libraryItems.find(
                        (item) => item.key === selectedActivityItem.ownerKey,
                      );
                      if (ownerItem) void openAdvanced(ownerItem);
                    }}
                  >
                    {selectedActivityItem.needsAttention
                      ? t("settings.automationStudio.reviewInOwner")
                      : t("settings.automationStudio.openOwnerRecord")}
                  </button>
                )}
                {selectedActivityItem.needsAttention && !selectedActivityItem.approval && (
                  <p className="studio-source-warning">
                    {t("settings.automationStudio.needsReviewInOwner")}
                  </p>
                )}
              </>
            )}
          </main>
        </div>
      )}
    </section>
  );
}

function StudioField({
  field,
  value,
  onChange,
  onFocus,
  optionsOverride,
}: {
  field: WorkflowFieldDefinition;
  value: WorkflowInputValue | undefined;
  onChange: (value: string | boolean) => void;
  onFocus: () => void;
  optionsOverride?: Array<{ value: string; label: string }>;
}) {
  const { t } = useTranslation();
  const display = displayFieldValue(value);
  if (field.type === "boolean") {
    return (
      <label className="studio-toggle-field">
        <span>
          {catalogText(field.label, t)}
          {field.required && <sup>{t("settings.automationStudio.requiredField")}</sup>}
        </span>
        <input
          type="checkbox"
          checked={Boolean(value)}
          onFocus={onFocus}
          onChange={(event) => onChange(event.target.checked)}
        />
      </label>
    );
  }
  return (
    <label>
      <span>
        {catalogText(field.label, t)}
        {field.required && <sup>{t("settings.automationStudio.requiredField")}</sup>}
      </span>
      {field.type === "select" || optionsOverride ? (
        <select
          value={display}
          onFocus={onFocus}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">{t("settings.automationStudio.selectOption")}</option>
          {(optionsOverride || field.options)?.map((option) => (
            <option value={option.value} key={option.value}>
              {optionsOverride ? option.label : catalogText(option.label, t)}
            </option>
          ))}
        </select>
      ) : field.type === "json" ? (
        <textarea
          rows={5}
          value={display}
          onFocus={onFocus}
          onChange={(event) => onChange(event.target.value)}
          placeholder={field.placeholder}
        />
      ) : (
        <input
          type={field.type === "number" ? "number" : "text"}
          value={display}
          onFocus={onFocus}
          onChange={(event) => onChange(event.target.value)}
          placeholder={field.placeholder}
        />
      )}
      {field.description && <small>{catalogText(field.description, t)}</small>}
    </label>
  );
}

function StudioSkeleton() {
  const { t, language } = useTranslation();
  return (
    <section
      className="automation-studio studio-skeleton"
      aria-label={t("settings.automationStudio.loadingStudioAriaLabel")}
      lang={language}
    >
      <div />
      <div />
      <div className="studio-skeleton-grid">
        <span />
        <span />
        <span />
      </div>
    </section>
  );
}

function StudioEmpty({
  title,
  body,
  action,
  onAction,
}: {
  title: string;
  body: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="studio-empty">
      <span className="studio-empty-mark" />
      <strong>{title}</strong>
      <p>{body}</p>
      {action && onAction && (
        <button className="studio-secondary" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}

export function appendWorkflowOperation(
  workflow: RoutineWorkflowDefinition,
  operation: WorkflowOperationDefinition,
  connection?: PendingConnection,
  nodeId: string = crypto.randomUUID(),
): { workflow: RoutineWorkflowDefinition; nodeId: string } {
  const ordered = orderWorkflowNodes(workflow);
  const requestedSource = connection
    ? workflow.nodes.find((node) => node.id === connection.sourceNodeId)
    : undefined;
  const source = requestedSource || ordered.at(-1);
  const sourcePort = connection?.sourcePort || (source?.kind === "condition" ? "true" : "success");
  const nextNode: RoutineWorkflowNode = {
    id: nodeId,
    kind: operation.kind,
    operation: operation.id,
    name: operation.name,
    description: operation.description,
    config: defaultOperationConfig(operation),
    position: { x: 84, y: ordered.length * 132 + 80 },
    retry: {
      maxAttempts: operation.risk === "read" ? 2 : 1,
      initialDelayMs: 750,
      backoffMultiplier: 2,
    },
    onError: "fail",
  };
  return {
    nodeId,
    workflow: {
      ...workflow,
      nodes: [...workflow.nodes, nextNode],
      edges: source
        ? [
            ...workflow.edges,
            {
              id: `${source.id}:${sourcePort}:${nodeId}`,
              sourceNodeId: source.id,
              targetNodeId: nodeId,
              sourcePort,
            },
          ]
        : workflow.edges,
      updatedAt: Date.now(),
    },
  };
}

export function createBlankWorkflow(): RoutineWorkflowDefinition {
  const starterId = crypto.randomUUID();
  return {
    version: ROUTINE_WORKFLOW_VERSION,
    starterNodeId: starterId,
    nodes: [
      {
        id: starterId,
        kind: "starter",
        operation: "starter.manual",
        // Persisted data keeps the base value; the panel tracks this node's system origin
        name: translate("en", "automation.studio.runManually"),
        config: {},
        position: { x: 84, y: 80 },
      },
    ],
    edges: [],
    settings: {
      maxRunDurationMs: 1_800_000,
      maxStepCount: 100,
      maxForEachItems: 100,
      maxParallelSteps: 4,
      retainStepDataDays: 30,
    },
    updatedAt: Date.now(),
  };
}

function defaultOperationConfig(
  operation: WorkflowOperationDefinition,
): Record<string, WorkflowInputValue> {
  return Object.fromEntries(
    operation.fields
      .filter((field) => field.defaultValue !== undefined)
      .map((field) => [field.key, structuredClone(field.defaultValue!)]),
  );
}

function orderWorkflowNodes(workflow: RoutineWorkflowDefinition): RoutineWorkflowNode[] {
  const byId = new Map(workflow.nodes.map((node) => [node.id, node]));
  const ordered: RoutineWorkflowNode[] = [];
  const visited = new Set<string>();
  const queue = [workflow.starterNodeId];
  while (queue.length) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    const node = byId.get(id);
    if (!node) continue;
    visited.add(id);
    ordered.push(node);
    queue.push(
      ...workflow.edges.filter((edge) => edge.sourceNodeId === id).map((edge) => edge.targetNodeId),
    );
  }
  return [...ordered, ...workflow.nodes.filter((node) => !visited.has(node.id))];
}

function flattenNodes(nodes: RoutineWorkflowNode[]): RoutineWorkflowNode[] {
  return nodes.flatMap((node) => [node, ...flattenNodes(node.children || [])]);
}

export type WorkflowVariableOption = { path: string; label: string };

/**
 * The values a step can read: the starter's fields and the outputs of the steps that run
 * before it. A step's own outputs and those of later or parallel steps do not exist yet
 * when it runs. Paths reference steps by id, so labels use the step's name instead.
 */
export function buildVariableOptions(
  workflow: RoutineWorkflowDefinition,
  capabilities: WorkflowCapabilities | null,
  selectedNodeId: string | null,
): WorkflowVariableOption[] {
  const options = new Map<string, WorkflowVariableOption>();
  const starter = workflow.nodes.find((node) => node.id === workflow.starterNodeId);
  for (const field of STARTER_OUTPUT_HINTS[starter?.operation || "starter.manual"] || [])
    options.set(`trigger.${field}`, { path: `trigger.${field}`, label: `trigger.${field}` });
  const upstream = upstreamNodeIds(workflow, selectedNodeId);
  for (const node of orderWorkflowNodes(workflow)) {
    if (node.id === workflow.starterNodeId || !upstream.has(node.id)) continue;
    const operation = capabilities?.operations.find((candidate) => candidate.id === node.operation);
    const name = node.name.trim() || operation?.name || node.id;
    operation?.outputFields.forEach((field) =>
      options.set(`${node.id}.${field}`, {
        path: `${node.id}.${field}`,
        label: `${name}.${field}`,
      }),
    );
  }
  return Array.from(options.values());
}

/** Ids of the steps with a path to the given step. */
function upstreamNodeIds(workflow: RoutineWorkflowDefinition, nodeId: string | null): Set<string> {
  const upstream = new Set<string>();
  const queue = nodeId ? [nodeId] : [];
  while (queue.length) {
    const id = queue.shift()!;
    for (const edge of workflow.edges) {
      if (edge.targetNodeId !== id || upstream.has(edge.sourceNodeId)) continue;
      upstream.add(edge.sourceNodeId);
      queue.push(edge.sourceNodeId);
    }
  }
  upstream.delete(nodeId ?? "");
  return upstream;
}

function parseFieldValue(
  field: WorkflowFieldDefinition,
  raw: string | boolean,
): WorkflowInputValue {
  if (typeof raw === "boolean") return raw;
  if (field.type === "number") return Number(raw);
  if (field.type === "list")
    return raw
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  if (field.type === "json") return raw.trim() ? (JSON.parse(raw) as WorkflowInputValue) : {};
  const exactReference = raw.match(/^{{\s*([^{}]+?)\s*}}$/);
  if (exactReference) return { $ref: exactReference[1].trim() };
  if (/{{\s*[^{}]+?\s*}}/.test(raw)) return { $template: raw };
  return raw;
}

function displayFieldValue(value: WorkflowInputValue | undefined): string {
  if (value === undefined || value === null) return "";
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "object") {
    if ("$ref" in value) return `{{${value.$ref}}}`;
    if ("$template" in value && typeof value.$template === "string") return value.$template;
    return JSON.stringify(value, null, 2);
  }
  return String(value);
}

function groupBy<T>(items: T[], key: (item: T) => string): Record<string, T[]> {
  return items.reduce<Record<string, T[]>>((groups, item) => {
    const group = key(item);
    groups[group] = [...(groups[group] || []), item];
    return groups;
  }, {});
}

function formatRisk(risk: string | undefined, t: Translator): string {
  if (!risk || risk === "read") return t("settings.automationStudio.riskLabel.read");
  if (risk === "local_write") return t("settings.automationStudio.riskLabel.localWrite");
  if (risk === "external_write") return t("settings.automationStudio.riskLabel.externalWrite");
  return t("settings.automationStudio.riskLabel.export");
}

export function deriveNameFromPrompt(value: string): string {
  const words = value.trim().split(/\s+/).slice(0, 7).join(" ");
  return words
    ? words[0].toUpperCase() + words.slice(1)
    : translate("en", "automation.studio.generatedFlow");
}

function formatRelativeTime(timestamp: number, t: Translator): string {
  const delta = Date.now() - Number(timestamp || 0);
  if (delta < 60_000) return t("settings.automationStudio.justNow");
  if (delta < 3_600_000)
    return t("settings.automationStudio.minutesAgo", { minutes: Math.floor(delta / 60_000) });
  if (delta < 86_400_000)
    return t("settings.automationStudio.hoursAgo", { hours: Math.floor(delta / 3_600_000) });
  return new Date(timestamp).toLocaleDateString();
}
