import { defineMessages } from "../messages";

/** Settings > Automations > Queue: QueueSettings.tsx and WatchdogSettingsSection.tsx. */
export const queue = defineMessages("queue", {
  loading: "Loading queue settings...",
  loadFailed: "Queue settings could not be loaded.",
  loadFailedWithMessage: "Could not load queue settings: {message}",
  retry: "Retry",
  saveFailed: "Queue settings could not be saved.",
  saveNotConfirmed: "The host did not confirm the queue settings save.",
  saveMismatch: "The saved queue settings did not match the values you entered.",
  saved: "Queue settings saved.",

  parallel: "Parallel Task Execution",
  parallelHint:
    "Control how many tasks can run simultaneously. Higher values allow more parallel work but use more system resources.",
  maxConcurrent: "Maximum concurrent tasks:",
  maxConcurrentHint:
    "Default: {count}. Tasks beyond this limit will be queued and start automatically when a slot becomes available.",

  sessionWatchdog: "Task Session Watchdog",
  sessionWatchdogHint:
    "This timeout is a last-resort watchdog for genuinely stuck task sessions. It is not a per-step or per-message limit.",
  watchdogTimeout: "Watchdog timeout:",
  timeoutHours: { one: "{count} hour", other: "{count} hours" },
  watchdogTimeoutHint: {
    one: "Default: {count} hour. Long-running interactive tasks can continue across multiple follow-ups without being cut off by the old 60-minute timeout.",
    other:
      "Default: {count} hours. Long-running interactive tasks can continue across multiple follow-ups without being cut off by the old 60-minute timeout.",
  },

  progressWatchdog: "Progress Watchdog",
  progressWatchdogHint: {
    one: "A separate check that runs every {count} minute. It recovers tasks stalled by infrastructure problems (lost executors, stuck retries, provider outages) and asks your cheapest model whether long-running tasks still make progress. A task that drifts gets a steering note first; if it keeps drifting, it is paused and you are notified. Every decision is written to the task's activity log.",
    other:
      "A separate check that runs every {count} minutes. It recovers tasks stalled by infrastructure problems (lost executors, stuck retries, provider outages) and asks your cheapest model whether long-running tasks still make progress. A task that drifts gets a steering note first; if it keeps drifting, it is paused and you are notified. Every decision is written to the task's activity log.",
  },
  watchRunning: "Watch running tasks",
  watchRunningHint:
    "Off by default. Checks start {progressMinutes} minutes into a task; a task silent for {stallMinutes} minutes counts as stalled.",
  allowCancelling: "Allow cancelling a task that keeps drifting",
  allowCancellingHint:
    "Without this, the watchdog only nudges and pauses. With it, a task that drifts again after being paused once is cancelled.",
  watchdogLoadFailed: "Watchdog settings could not be loaded.",
  watchdogSaveFailed: "Watchdog settings could not be saved.",
  watchdogSaveNotConfirmed: "The host did not confirm the watchdog settings save.",

  behavior: "Queue Behavior",
  behaviorHint:
    "When you create more tasks than the concurrency limit allows, extra tasks are placed in a queue.",
  fifoLabel: "FIFO Order:",
  fifo: "{label} Tasks are processed in the order they were created (first-in, first-out).",
  autoStartLabel: "Auto-Start:",
  autoStart: "{label} Queued tasks automatically start when a running task completes.",
  persistenceLabel: "Persistence:",
  persistence: "{label} Queued tasks are saved and will resume after app restart.",
  cancelAnytimeLabel: "Cancel Anytime:",
  cancelAnytime: "{label} You can cancel queued tasks from the queue panel before they start.",
  stuckRecoveryLabel: "Stuck-Task Recovery:",
  stuckRecovery:
    "{label} The session watchdog only exists to clean up runs that hang for an unusually long time.",

  reset: "Reset to Default",
  saving: "Saving...",
  save: "Save Settings",
});
