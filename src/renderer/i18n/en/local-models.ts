import { defineMessages } from "../messages";

/** LocalModels.tsx: "Run a model on this computer", on the first screen and in Settings. */
export const localModels = defineMessages("local-models", {
  title: "Run a model on this computer",
  about:
    "CoWork OS downloads a model and runs it here. No account and nothing else to install. What you write is not sent to an AI provider.",
  desktopOnly:
    "Set this up in the CoWork OS desktop app on the computer that should run the model.",
  readFailed: "This couldn't be read. Close and reopen Settings to try again.",
  nothingFits:
    "None of the models we tested fits this computer. The smallest needs a computer with more than {memory} of memory.",
  noneTested: "There is no tested model to offer yet.",

  named: "{name} · {status}",
  offer: "{size} download",
  inUse: "New sessions use it",
  onDisk: "On this computer",
  needsUpdate: "Needs a small update before it can run",
  paused: "Paused at {done} of {size}",
  downloading: "{done} of {size}",
  downloadingTime: "{done} of {size} · {time} left",
  checking: "Checking the file…",
  starting: "Starting it for the first time…",
  progress: "Download of {name}",
  problemNamed: "{name}: {problem}",
  goOn: "You can go on while it downloads.",

  download: "Download",
  pause: "Pause",
  resume: "Resume",
  cancel: "Cancel",
  use: "Use",
  update: "Update",
  ready: "Ready",
  options: "Options",

  facts: "{maker} · {size} download · {memory} of memory · {context} tokens of context",
  tooLarge: "Needs {memory} of memory for itself, more than this computer can give it.",
  recommended: "Recommended",
  passed: "Passed {passed} of {total} of our tool tests",
  source: "Source",
  remove: "Remove",
  downloadNamed: "Download {name}",
  useNamed: "Use {name}",
  updateNamed: "Update {name}",
  resumeNamed: "Resume the download of {name}",
  cancelNamed: "Cancel the download of {name}",
  removeNamed: "Remove {name}",
  inMemory: "In memory now. It leaves by itself after {minutes} minutes without work.",
  unload: "Free the memory",
  oldModels: "{size} on the disk belong to models that are no longer offered.",
  removeOld: "Remove them",
  minutes: { one: "about {count} minute", other: "about {count} minutes" },
  hours: { one: "about {count} hour", other: "about {count} hours" },
});
