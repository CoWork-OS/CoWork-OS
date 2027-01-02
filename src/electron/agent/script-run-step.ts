/**
 * Plan steps that run a script or command which already exists: "Run check_totals.py on the
 * spreadsheet", "Execute scripts/build.sh", "Verify the totals with the check script". The script
 * and the files it is given are inputs. Without this, naming the script made its file the step's
 * required output, and the model was told to edit the user's own script.
 */
import {
  extractArtifactPathCandidates,
  isLikelyCommandSnippet,
  requestAsksForWorkspaceChange,
  stripNegatedClauses,
} from "./step-contract";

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
  String.raw`(\b${CHECK_VERB}\b(?:[^.;:,\n]|\.(?=\w)){0,80}?\s)(?:with|using|via|by\s+(?:running|executing))\s+${WORDS_BEFORE}${SCRIPT}`,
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

// Stands where the instruction to run the script was, so that its inputs are told from other work.
const SCRIPT_RUN = "\u0000";

// Where one instruction of a step ends and the next may begin.
const CLAUSE_BOUNDARY_REGEX =
  /[\0;:,()\n]|\.(?=\s|$)|(?<![^\s\0])(?:and|then|or|but|so|to|that|which|before|after|while)(?!\S)/gi;
const LEADING_ADVERBS_REGEX =
  /^(?:(?:also|again|once|now|next|finally|just|only|please|first|afterwards|carefully|directly|manually|automatically|immediately|quickly)\s+)+/i;
// The clause goes on with what was named before it: "with the totals", "in data.csv", "a.csv".
const NO_VERB_REGEX =
  /^(?:(?:the|an?|any|all|each|every|both|its?|their|this|these|those|your|our|my|not?|with|without|using|via|for|in|into|inside|on|onto|at|of|from|against|over|across|under|by|as|if|when|once|until|unless|where|whether|because|since|per|is|are|was|were|has|have|should|must|can|will|during|same|given)\b|[^a-z]|\S*\.\w)/i;
// Verbs that leave the file they name as it is, by their stems.
const LEAVES_FILE_ALONE_REGEX =
  /^(?:analy[sz]|assess|attach|audit|calculat|check|commit|compar|comput|confirm|count|deliver|describ|detect|determin|diff|discuss|display|e?mail|ensur|evaluat|examin|explain|explor|feed|find|giv|identif|inspect|interpret|investigat|list|load|locat|look|measur|open|pars|pass|point|present|print|push|quer|read|report|retriev|return|review|scan|search|send|share|show|stud|submit|summar|suppl|tall(?:y|i)|tell|test|upload|validat|verif|view|watch|(?:see|use|using)\b)/i;
// Verbs that change a file even when the step doesn't name it: "and correct the totals".
const CHANGES_FILE_REGEX =
  /^(?:amend|annotat|bold|colou?r|combin|convert|correct|enter|export|fill|highlight|mark|merg|overwrit|populat|repair|resolv|revis|round|shad|split)/i;
const RESULT_IN_FILE_REGEX = /\b(?:results?|outputs?|findings)\s+(?:in|into|to|as)\b|^into\b/i;

/**
 * Whether a clause asks to change a file. Verbs for changing one can't all be listed, so a file
 * named after a verb that isn't known to leave it alone counts as one to change.
 */
function asksToChangeNamedFile(text: string): boolean {
  let changes = false;
  let boundary = "";
  let start = 0;
  const clauses: Array<{ boundary: string; clause: string }> = [];
  for (const match of [...text.matchAll(CLAUSE_BOUNDARY_REGEX), undefined]) {
    clauses.push({ boundary, clause: text.slice(start, match?.index).trim() });
    if (!match) break;
    boundary = match[0].toLowerCase();
    start = match.index + match[0].length;
  }
  for (const { boundary: before, clause: raw } of clauses) {
    const clause = raw.replace(LEADING_ADVERBS_REGEX, "");
    const verb = /^[a-z]+/i.exec(clause)?.[0] ?? "";
    const describesScript = before === "to" || before === "that" || before === "which";
    // "totals and amounts in data.csv" lists nouns; "that converts data.csv" has a verb in -s.
    const isNoun = !describesScript && /[^s]s$/i.test(verb);
    if (before === SCRIPT_RUN) changes = /ing$/i.test(verb) && !LEAVES_FILE_ALONE_REGEX.test(verb);
    else if (LEAVES_FILE_ALONE_REGEX.test(clause)) changes = false;
    else if (verb && !NO_VERB_REGEX.test(clause) && !isNoun) {
      changes = true;
      // What the script itself does to a file nobody named needs only the script's run.
      if (!describesScript && CHANGES_FILE_REGEX.test(verb)) return true;
    }
    const writesResult = !LEAVES_FILE_ALONE_REGEX.test(clause) && RESULT_IN_FILE_REGEX.test(clause);
    if ((changes || writesResult) && extractArtifactPathCandidates(clause).length > 0) return true;
  }
  return false;
}

/** The script files a step names, as written: "scripts/build.sh". */
export function namedScriptFiles(description: string): string[] {
  return String(description || "").match(new RegExp(SCRIPT_FILE, "gi")) ?? [];
}

// Commands that change files themselves, and code given on the command line instead of in a script.
const DIRECT_FILE_CHANGE_REGEX =
  /(?:^|[\s;&|(])(?:(?:sed|perl|ruby)\s[^|;&\n]*?-[a-z]*i|(?:tee|cp|mv|rm|touch|truncate|patch|dd|install|ln)\s|\S*(?:python[\d.]*|py(?:\s+-3[\d.]*)?|node|ruby|perl|php|(?:ba|z)?sh)\s+-(?:l?c|e|\s))|<<|(?<![-=\d&])>>?\s*(?!\/dev\/|[&\s])/i;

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
      return SCRIPT_RUN;
    },
  );
  for (const instruction of RUN_INSTRUCTIONS) {
    rest = rest.replace(instruction, (_match, kept: unknown) => {
      runsCommand = true;
      return (typeof kept === "string" ? kept : "") + SCRIPT_RUN;
    });
  }
  if (!runsCommand) return null;

  rest = rest
    .replace(/`([^`\n]+)`/g, (snippet, command: string) =>
      isLikelyCommandSnippet(command) ? " " : snippet,
    )
    .replace(NOT_A_CHANGE_REGEX, " ");
  if (asksToChangeNamedFile(stripNegatedClauses(rest))) return null;

  rest = rest.replaceAll(SCRIPT_RUN, " ").replace(INPUT_FILE_REGEX, " ");
  return requestAsksForWorkspaceChange(rest) ? null : rest.trim();
}

/**
 * Whether a script step can only be done in the shell. Tests may run in a browser, AppleScript has
 * its own tool, and a database connector runs SQL.
 */
export function scriptRunNeedsShell(description: string): boolean {
  const text = String(description || "");
  if (/\bapplescript\b/i.test(text)) return false;
  const files = namedScriptFiles(text);
  if (files.length > 0) return files.some((file) => !/\.sql$/i.test(file));
  return (
    /\bscripts?\b/i.test(text) ||
    Array.from(text.matchAll(/`([^`\n]+)`/g)).some(([, command]) => isLikelyCommandSnippet(command))
  );
}
