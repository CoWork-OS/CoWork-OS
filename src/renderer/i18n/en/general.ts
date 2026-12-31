import { defineMessages } from "../messages";

/** Settings > General: GeneralSettings.tsx and TodayPrepSetting.tsx. */
export const general = defineMessages("general", {
  messages: "Messages",
  runningSend: "Enter while the agent works",
  runningSendHint:
    "{shortcut} does the other one. You can edit a waiting message until it is sent.",
  runningSendSteer: "Steers it now",
  runningSendQueue: "Sends after this run",
  predictions: "Composer predictions",
  predictionsHint:
    "Suggests your next message; Tab accepts it. Finishing or reopening a conversation can send its first prompt and up to 12 recent messages to the session’s provider, or your default provider if none is set. Suggestions can cost tokens even when ignored.",
  language: "Language",

  sessions: "Sessions",
  commandOutput: "Command output",
  commandOutputHint:
    "What opens when you click a command: a full terminal with scrollback, or a compact card.",
  commandOutputTerminal: "Terminal",
  commandOutputMinimal: "Minimal",
  codeEditor: "Code editor",
  codeEditorHint: "Where “Open in …” shows files, sessions and projects.",
  codeEditorNone: "No code editor found on this computer.",
  codeEditorLastUsed: "Last used",
  codeEditorLastUsedNow: "Last used ({editor})",
  codeEditorAutomatic: "Automatic",
  codeEditorAutomaticNow: "Automatic ({editor})",
  openNewFiles: "Open new files when a turn finishes",
  openNewFilesHint: "Shows a new document, sheet, deck or page beside the conversation.",
  costReceipt: "Show cost receipt",
  costReceiptHint: "What a session cost, in the task panel.",
  subAgentStats: "Show sub-agent stats",
  subAgentStatsHint: "Time and tokens of each sub-agent, in the task panel.",

  home: "Home",
  todayFeed: "Fuller Today list",
  todayFeedHint:
    "Preview, in the Calm style. Shows what was checked and everything that waits, lets you start work from the list and rate suggestions.",
  morning: "Morning suggestions",
  morningHint:
    "Prepares up to 3 each morning, read-only and with your model: nothing is changed or sent. Start still runs the prompt shown on the card.",
  morningTime: "Prepare morning suggestions at",
  morningReadFailed: "Morning prep settings couldn't be read.",
  morningSaveFailed: "That didn't save. Try again.",
  researchVault: "Show research vault",
  nextActions: "Show next actions",
  homeWidgetHint: "A workspace widget near the message box.",

  appWindow: "App window",

  setupAndSupport: "Setup and support",
  setup: "Setup wizard",
  setupHint: "Set up your AI provider and messaging channels again.",
  setupHintCompleted: "Set up your AI provider and messaging channels again. Completed on {date}.",
  setupOpen: "Open setup",
  developerLogging: "Developer logging",
  developerLoggingHint: "{command} writes redacted logs to {folder} and cleans up old ones.",
  developerLoggingHintBrowser: "Change this in the desktop app.",
});
