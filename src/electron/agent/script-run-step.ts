/**
 * Plan steps that run a script or command which already exists: "Run check_totals.py on the
 * spreadsheet", "Execute scripts/build.sh", "Verify the totals with the check script". The script
 * and the files it is given are inputs. Without this, naming the script made its file the step's
 * required output, and the model was told to edit the user's own script.
 */
import { isLikelyCommandSnippet, requestAsksForWorkspaceChange } from "./step-contract";

const SCRIPT_FILE = String.raw`[\w./~-]*[\w-]\.(?:py|sh|bash|zsh|jsx?|mjs|cjs|tsx?|rb|php|pl|ps1|bat|go|swift|sql)\b`;
// "the check script", "the validation script in scripts/validate.py", "check_totals.py"
const SCRIPT =
  String.raw`(?:(?:scripts?|commands?|programs?|checkers?|linters?|validators?|tests?)(?![\w/-]|\.\w)` +
  String.raw`(?:\s+(?:(?:in|at|named|called)\s+)?["'\x60(]?${SCRIPT_FILE})?|["'\x60(]?${SCRIPT_FILE})`;
// Words between the verb and the script. A joining word starts something else ("run it on a.py").
const WORDS_BEFORE = String.raw`(?:(?!(?:and|then|or|of|on|against|in|to|for|with|over|from|into|it|them)\b)[\w'-]+\s+){0,4}?`;
const CHECK_VERB = "(?:verify|validate|confirm|check|test)";

const RUN_INSTRUCTIONS = [
  // Not a noun: "polish the run script".
  String.raw`(?<!\b(?:the|a|an|this|that|your|our|its|my|each|every|last|first)\s+)\b(?:re-?)?(?:run|execute)\s+${WORDS_BEFORE}${SCRIPT}`,
  // What is checked stays in the text: "check the data and create charts using plot.py".
  String.raw`(\b${CHECK_VERB}\b[^.;:,\n]{0,80}?\s)(?:with|using|via)\s+${WORDS_BEFORE}${SCRIPT}`,
  String.raw`\buse\s+${WORDS_BEFORE}${SCRIPT}\s+to\s+${CHECK_VERB}\b`,
].map((pattern) => new RegExp(pattern, "gi"));

// "python3 export.py > totals.csv", "--output totals.csv": the command itself names a new file.
const COMMAND_OUTPUT_REGEX =
  /(?:(?<![-=\d])>>?|\s(?:-o|--out(?:put)?(?:-?file)?)[\s=])\s*(?!\/dev\/)[\w./~-]*[\w-]\.[a-z0-9]{1,8}\b/i;

// What the script is given: "on vendor-totals.xlsx", "against `data.csv`".
const INPUT_FILE_REGEX =
  /\b(?:on|against|over|from)\s+(?:the\s+)?(?:file\s+)?["'`]?[\w./~-]*[\w-]\.[a-z0-9]{1,8}\b/gi;

// Verbs that name something here instead of asking for it: "the spreadsheet created in step 2",
// "make sure the totals match", "confirm the fix".
const NOT_A_CHANGE_REGEX =
  /\b(?:created|saved|written|generated|produced|updated|edited|stored)\s+(?:in|at|by|during)\s+(?:the\s+)?(?:(?:previous|prior|earlier|last|first)\s+)?steps?\b|\bmake\s+(?:sure|certain)\b|\b(?:the|this|these|those|your|our|its|any|each|every)\s+(?:build|change|draft|edit|fix|format|patch|update)\b/gi;

/** The script files a step names, as written: "scripts/build.sh". */
export function namedScriptFiles(description: string): string[] {
  return String(description || "").match(new RegExp(SCRIPT_FILE, "gi")) ?? [];
}

// Commands that change files themselves, and code given on the command line instead of in a script.
const DIRECT_FILE_CHANGE_REGEX =
  /(?:^|[\s;&|(])(?:(?:sed|perl|ruby)\s[^|;&\n]*?-[a-z]*i|(?:tee|cp|mv|rm|touch|truncate|patch|dd|install|ln)\s|\S*(?:python[\d.]*|node|ruby|perl|php|(?:ba|z)?sh)\s+-(?:l?c|e|\s))|<<|(?<![-=\d&])>>?\s*(?!\/dev\/|[&\s])/i;

/** Whether a command changes files itself, so that the change is not the work of a script it runs. */
export function commandChangesFilesDirectly(command: string): boolean {
  return DIRECT_FILE_CHANGE_REGEX.test(command);
}

/**
 * What a script step says besides running the script on its inputs, or null when the step does not
 * run one or also asks for a file to be created or changed. A file that is still named in the
 * rest may be an output, so the caller has to check that it exists.
 */
export function restOfScriptRunStep(description: string): string | null {
  const text = String(description || "");
  if (COMMAND_OUTPUT_REGEX.test(text)) return null;

  let runsCommand = false;
  let rest = text.replace(
    /(?<!\w)(run|execute)\s+`([^`\n]+)`/gi,
    (instruction, _verb: string, command: string) => {
      if (!isLikelyCommandSnippet(command)) return instruction;
      runsCommand = true;
      return " ";
    },
  );
  for (const instruction of RUN_INSTRUCTIONS) {
    rest = rest.replace(instruction, (_match, kept: unknown) => {
      runsCommand = true;
      return typeof kept === "string" ? kept : " ";
    });
  }
  if (!runsCommand) return null;

  rest = rest
    .replace(/`([^`\n]+)`/g, (snippet, command: string) =>
      isLikelyCommandSnippet(command) ? " " : snippet,
    )
    .replace(INPUT_FILE_REGEX, " ")
    .replace(NOT_A_CHANGE_REGEX, " ");
  return requestAsksForWorkspaceChange(rest) ? null : rest.trim();
}
