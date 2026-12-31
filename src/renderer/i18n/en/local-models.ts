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

  offer: "{name} · {size} download",
  inUse: "{name} · New sessions use it",
  onDisk: "{name} · On this computer",
  paused: "{name} · Paused at {done} of {size}",
  downloading: "{name} · {done} of {size}",
  downloadingTime: "{name} · {done} of {size} · {time} left",
  checking: "{name} · Checking the file…",
  starting: "{name} · Starting it for the first time…",
  progress: "Download of {name}",
  goOn: "You can go on while it downloads.",

  download: "Download",
  pause: "Pause",
  resume: "Resume",
  cancel: "Cancel",
  use: "Use",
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
  resumeNamed: "Resume the download of {name}",
  removeNamed: "Remove {name}",
  inMemory: "In memory now. It leaves by itself after {minutes} minutes without work.",
  unload: "Free the memory",
  minutes: { one: "about {count} minute", other: "about {count} minutes" },
  hours: { one: "about {count} hour", other: "about {count} hours" },
});
