import { defineMessages } from "../messages";

/**
 * TraySettings.tsx: the app window rows of Settings > General, all of Notifications, and the
 * keys that work in any app under Keyboard shortcuts.
 */
export const tray = defineMessages("tray", {
  unavailable: "These settings aren't available on this system yet.",
  readFailed: "These settings couldn't be read. Close and reopen Settings to try again.",
  saveFailed: "That didn't save. Try again.",

  menuBarIcon: "Show menu bar icon",
  trayIcon: "Show system tray icon",
  "iconHint.mac":
    "Adds the CoWork OS leopard to the menu bar, with your channels, workspaces and a quick task. Quick Task works without it.",
  "iconHint.windows":
    "Adds the CoWork OS leopard to the system tray, with your channels, workspaces and a quick task. Quick Task works without it.",
  "iconHint.linux":
    "Adds the CoWork OS leopard to the system tray, with your channels, workspaces and a quick task. Quick Task works without it. GNOME shows it only with the AppIndicator extension, which Ubuntu includes.",
  dockIcon: "Show Dock icon",
  dockIconHint:
    "Turn off to work from the menu bar only. The icon can still appear briefly when you open the app.",
  dockIconHintLocked:
    "Stays on while the menu bar icon is off, so you can always reopen CoWork OS.",
  startClosed: "Start with window closed",
  "startClosedHint.mac":
    "CoWork OS starts in the background. Open its window from the menu bar or the Dock.",
  "startClosedHint.windows":
    "CoWork OS starts in the background. Open its window from the system tray.",
  "startClosedHint.linux":
    "CoWork OS starts in the background. Open its window from the system tray, or by opening CoWork OS again.",
  closeHides: "Close button hides, does not quit",
  closeHidesHint: "Closing the window keeps CoWork OS running in the background.",
  closeHidesHintLocked: "Needs the system tray icon, which is how you reopen a hidden window.",
  confirmQuit: "Ask before quitting while tasks run",
  confirmQuitHint: "Quitting stops any task that is still running.",
  keepAwake: "Keep the computer awake while tasks run",
  keepAwakeHint:
    "The display can still sleep, and closing the lid still puts the computer to sleep.",

  banners: "Banner notifications",
  bannersHint: "Short alerts for task updates, finished work and things that need you.",
  completion: "When a task finishes",
  completionHint:
    "For tasks you start. Scheduled tasks and bots have their own notification settings.",
  "completion.never": "Never",
  "completion.unfocused": "When CoWork OS is in the background",
  "completion.always": "Always",
  approvalAlerts: "Approval alerts",
  approvalAlertsHint:
    "When a task waits for your approval. The request stays in your inbox either way.",
  questionAlerts: "Question alerts",
  questionAlertsHint:
    "When a task asks you something. The question stays in your inbox either way.",
  approvalSaved: "Approval saved notifications",
  approvalSavedHint: "When an approval is saved for reuse, for example after “Always allow”.",
  sound: "Alert sound",
  soundHintMac: "System default follows your macOS notification settings.",
  soundHint: "Whether an alert plays the system notification sound.",
  soundDefault: "System default",
  soundNone: "None",

  windowCapture: "Capture the window in front with ⌘⇧2",
  windowCaptureHint:
    "Attaches a picture of the window, its title and page address to your message. Nothing is sent until you send the message. Needs Screen Recording permission.",
  dictation: "Dictate into any app with ⌃⇧Space",
  dictationHint:
    "Press it, speak, and press it again: CoWork OS pastes what you said where your cursor is. Esc cancels. Your speech goes to the speech-to-text provider in Settings > Voice Mode, even when voice mode is off. Needs Microphone and Accessibility permission; without Accessibility the text is copied for you to paste.",
  voiceTask: "Start or steer a session by voice with ⌃⇧Return",
  voiceTaskHint:
    "Say what you want done. After 3 seconds (Esc cancels) CoWork OS starts a session in the background, in your most recent workspace; click the pill's “To:” chip to send your words to a running session instead. Spoken requests can't change CoWork OS's own settings or personality. Speech goes to the provider in Settings > Voice Mode. Needs Microphone permission.",
});
