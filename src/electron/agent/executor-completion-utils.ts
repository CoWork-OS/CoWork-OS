import * as path from "path";
import { isVerificationStepDescription } from "../../shared/plan-utils";
import { TOOL_GROUPS, type RuntimeToolResultKind } from "../../shared/types";
import type { CompletionContract } from "./executor-helpers";
import { stripEmbeddedAgentOutputs } from "./executor-prompt-heuristics-utils";
import {
  artifactRequestClauses,
  CANONICAL_ARTIFACT_PATH_REGEX,
  descriptionCreatesFormatArtifact,
  extractArtifactExtensionsFromText,
  SAMPLE_COMMAND_REDIRECT_REGEX,
} from "./step-contract";
import {
  canonicalizeToolName,
  isArtifactGenerationToolName,
  isCanonicalWriteToolName,
  isFileMutationToolName,
} from "./tool-semantics";
import { getDefaultRuntimeToolMetadata } from "./tools/runtime-tool-definition";
import type { NativeObservation } from "./native-app-observation";

const hasNativeObservation = (entry: { tool: string; nativeObservation?: NativeObservation }) =>
  entry.tool === "native_app" &&
  Number.isInteger(entry.nativeObservation?.pid) &&
  Number.isInteger(entry.nativeObservation?.windowId) &&
  entry.nativeObservation!.pid > 0 &&
  entry.nativeObservation!.windowId > 0;

const ARTIFACT_CREATION_VERBS = String.raw`(?:create|build|write|generate|produce|draft|prepare|save|export|compile|synthesize|combine|merge|join|stitch|concatenate|concat|transcode|remux)`;
const ARTIFACT_CREATION_VERB_REGEX = new RegExp(
  String.raw`\b(?:${ARTIFACT_CREATION_VERBS}|convert|turn|transform|render)\b`,
);
// "Video" names a deliverable only as a media object. "Two video calls" or a
// "video meeting" describes how the user communicates, not an output to make.
const VIDEO_ARTIFACT_NOUN = String.raw`(?:videos?|clips?|movies?|footage)(?![\s-]*(?:calls?|calling|meetings?|conferenc\w*|chats?|interviews?|consultations?|sessions?)\b)`;
// A prohibition whose verb list ends in an artifact verb, such as "do not
// contact anyone, reserve, pay, or create files". Removing these spans keeps
// the negated "create files" from being read as an affirmative output request.
const NEGATED_ARTIFACT_CLAUSE_REGEX = new RegExp(
  String.raw`\b(?:do\s+not|don'?t|must\s+not|should\s+not|never|no\s+need\s+to)\s+` +
    String.raw`(?:(?!\b(?:but|instead|then|unless|except|rather)\b)[^.!?;\n]){0,160}?` +
    String.raw`\b(?:create|build|write|generate|produce|draft|prepare|save|export|make)\s+` +
    String.raw`(?:any\s+|new\s+|a\s+|an\s+)*(?:files?|documents?|reports?|artifacts?|attachments?|${VIDEO_ARTIFACT_NOUN})\b`,
  "gi",
);

const INPUT_FILE_NAME = String.raw`(?:[\w./~-]+\.[a-z0-9]{1,5}\b|["'“‘\x60][^"'”’\x60\n]+\.[a-z0-9]{1,5}["'”’\x60])`;
// A file that says what a result must equal: "running it gives exactly data.txt", "identical to
// a.csv", "matches expected.json". The user already has it. A name or path that must equal
// something is an output: "whose filename matches report.md", "the name is exactly report.md".
const EXPECTED_CONTENT_FILE_REGEX = new RegExp(
  String.raw`(?<!\b(?:file)?(?:names?|paths?)\s+(?:(?:that|which|is|are|be|must|should|has|have|to|exactly)\s+)*)` +
    String.raw`\b((?:gives?|yields?|reproduces?|returns|prints|outputs)\s+exactly|identical\s+to|equal\s+to|equals|match(?:es)?(?:\s+exactly)?)\s+` +
    String.raw`(?:(?:the|my|original|file)\s+)*${INPUT_FILE_NAME}`,
  "gi",
);

/**
 * Contract prompt with negated artifact clauses and files that only say what a result must
 * equal removed, for inferring which output files the user affirmatively asked for.
 */
function promptForArtifactIntent(
  taskTitle: string,
  taskPrompt: string,
  preserveCase = false,
): string {
  // A title is often the start of the request. Leave out a command it was cut off in.
  const title =
    taskTitle?.split("`").length % 2 === 0
      ? taskTitle.slice(0, taskTitle.lastIndexOf("`"))
      : taskTitle;
  const request = artifactRequestClauses(
    `${title}\n${normalizePromptForContracts(taskPrompt)}`.replace(
      NEGATED_ARTIFACT_CLAUSE_REGEX,
      " ",
    ),
  ).replace(EXPECTED_CONTENT_FILE_REGEX, "$1 ");
  return preserveCase ? request : request.toLowerCase();
}
const STRATEGY_CONTEXT_BLOCK_REGEX =
  /\[AGENT_STRATEGY_CONTEXT_V1\][\s\S]*?\[\/AGENT_STRATEGY_CONTEXT_V1\]/g;
const ADDITIONAL_CONTEXT_HEADER = "ADDITIONAL CONTEXT:";
const WORKFLOW_DECOMPOSITION_HEADER =
  "WORKFLOW DECOMPOSITION (execute these phases sequentially, passing output from each phase to the next):";
const USER_UPDATE_HEADER = "USER UPDATE:";
const SYNTHETIC_SECTION_LOOKAHEAD = `(?:${ADDITIONAL_CONTEXT_HEADER}|${WORKFLOW_DECOMPOSITION_HEADER}|${USER_UPDATE_HEADER})`;
const COMPLETED_REVIEW_STEP_REGEX =
  /\b(review(?:ed|ing)?|evaluat(?:e|ed|ing|ion)|assess(?:ed|ing|ment)?|verif(?:y|ied|ying|ication)|check(?:ed|ing)?|read(?:ing)?|audit(?:ed|ing)?|analy[sz](?:e|ed|ing|is)|scan(?:ned|ning)?|summari[sz](?:e|ed|ing)|triag(?:e|ed|ing))\b/i;
const VERIFICATION_TOOL_EVIDENCE = new Set([
  "web_search",
  "web_fetch",
  "search_files",
  "grep",
  "glob",
  "run_command",
  "http_request",
  "read_file",
  "get_file_info",
  "list_directory",
  // The bounded document pipeline performs a policy-checked, checksum-backed
  // source extraction internally rather than through a model tool call. Treat
  // that extraction as verification evidence for its completed review step.
  "bounded_document_extract",
]);
// Content-gathering tools whose names do not follow the read_/list_/get_/
// search_ conventions the runtime metadata infers read-only results from.
const CONTENT_GATHERING_TOOL_REGEX =
  /^(?:qa_|youtube_)|^(?:parse_document|read_pdf_visual|analyze_image|execute_code)$/;
// Lanes whose tools act on the agent's own state rather than observe the task.
const NON_EVIDENCE_TOOL_LANES = new Set(["memory", "orchestration", "admin", "artifact"]);
const SELF_STATE_TOOL_REGEX = /^task_list_/;
const EVIDENCE_RESULT_KINDS = new Set<RuntimeToolResultKind>([
  "read",
  "search",
  "command",
  "browser",
  "integration",
]);
const READ_GROUP_TOOLS = new Set<string>(TOOL_GROUPS["group:read"]);
// Tools that can actually produce the command output or API responses an
// execution report claims (exit codes, HTTP statuses, pass/fail results).
const COMMAND_OR_API_EVIDENCE_TOOLS = new Set([
  "run_command",
  "gpu_run_command",
  "gpu_job_status",
  "gpu_job_wait",
  "gpu_rental_status",
  "gpu_end_rental",
  "studio_job_status",
  "execute_code",
  "http_request",
  "web_fetch",
]);

/**
 * Reads the leading token of a final verification reply ("OK", "WARN_NON_BLOCKING
 * — ...", "FAIL_BLOCKING — ..."). Returns null when the reply does not open with
 * one of the protocol tokens the verification prompts ask for.
 */
export function parseVerificationProtocolOutcome(
  text: string,
): "pass" | "warn_non_blocking" | "fail_blocking" | "pending_user_action" | null {
  const head = String(text || "")
    .trim()
    .replace(/^[*_`#>\s]+/, "");
  if (/^ok\b/i.test(head)) return "pass";
  const match = /^(WARN_NON_BLOCKING|FAIL_BLOCKING|PENDING_USER_ACTION)\b/i.exec(head);
  return match
    ? (match[1]!.toLowerCase() as "warn_non_blocking" | "fail_blocking" | "pending_user_action")
    : null;
}

/** True for "OK" with nothing after it. "OK, but the totals are off" is not a plain pass. */
export function isPlainVerificationOk(text: string): boolean {
  return /^[*_`#>\s]*ok[*_`\s.!]*$/i.test(String(text || ""));
}

/**
 * Splits a check's reply into its stated verdict and the findings below it. "OK" states a pass
 * only when it stands alone on the first line; "OK, but the totals are off" states no verdict.
 */
export function readVerificationReply(text: string): {
  verdict: NonNullable<ReturnType<typeof parseVerificationProtocolOutcome>>;
  findings: string;
} | null {
  const [firstLine = "", ...rest] = String(text || "")
    .trim()
    .split("\n");
  if (isPlainVerificationOk(firstLine)) {
    return { verdict: "pass", findings: rest.join("\n").trim() };
  }
  const verdict = parseVerificationProtocolOutcome(text);
  if (!verdict || verdict === "pass") return null;
  const findings = String(text)
    .trim()
    .replace(/^[*_`#>\s]*[A-Z_]+[*_`]*[\s:\u2014\u2013-]*/i, "")
    .trim();
  return { verdict, findings };
}

/** The reply format for a verification step. The findings feed the final message to the user. */
export const VERIFICATION_REPLY_GUIDANCE = `INTERNAL VERIFICATION RESPONSE (REQUIRED): The first line of your final response is one of these words, alone:
- OK: every check passed.
- WARN_NON_BLOCKING: only optional or cosmetic issues remain.
- PENDING_USER_ACTION: only the user can do what is left, such as signing in. A tool you lack is not a user action.
- FAIL_BLOCKING: a check failed or could not be carried out.
Judge the condition the user asked to have verified, even if this step words it differently. If that condition does not hold, the check failed, also when the output reports the mismatch correctly.
The plan may add rules of its own about how the work is done, for example that one particular sub-agent approves it. When the user's request sets no such rule, breaking it is not a failed check: do not fail for it, and mention it only if the user should know. What the user asked for, a review that found the final version faulty, and any fault in the work itself still count.
Below it, write at most three short lines in plain words, without folder paths. They are used in the message to the user.
- After OK, give the figures you measured (counts, totals, test results).
- After any other word, start with the problem itself ("The totals do not match: 900 against 1300") or with what the user has to do. Leave out what passed.`;

export function normalizePromptForContracts(taskPrompt: string): string {
  // Other agents' quoted outputs are evidence, not requirements of this task.
  const raw = stripEmbeddedAgentOutputs(String(taskPrompt || ""));
  if (!raw.trim()) return "";

  const withoutStrategy = raw.replace(STRATEGY_CONTEXT_BLOCK_REGEX, "");
  const withoutAdditionalContext = withoutStrategy.replace(
    new RegExp(
      `\\n{2}${ADDITIONAL_CONTEXT_HEADER}\\n[\\s\\S]*?(?=\\n{2}${SYNTHETIC_SECTION_LOOKAHEAD}|$)`,
      "g",
    ),
    "",
  );
  const withoutWorkflow = withoutAdditionalContext.replace(
    new RegExp(
      `\\n{2}${WORKFLOW_DECOMPOSITION_HEADER.replace(/[()]/g, "\\$&")}\\n[\\s\\S]*?(?=\\n{2}${USER_UPDATE_HEADER}|$)`,
      "g",
    ),
    "",
  );

  return withoutWorkflow
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function shouldRequireExecutionEvidence(taskTitle: string, taskPrompt: string): boolean {
  const request = normalizePromptForContracts(taskPrompt).toLowerCase();
  if (
    /\b(create|build|write|generate|transcribe|summarize|analyze|review|fix|implement|run|execute)\b/.test(
      `${taskTitle.toLowerCase()}\n${request}`,
    )
  )
    return true;

  // Reading a source and verifying a claim requires evidence of the inspection.
  // A passage supplied in the prompt itself can be checked entirely in chat.
  return request.split("\n").some((line) => {
    const instruction = line.trim().replace(/^(?:(?:can|could|would) you )?(?:please )?/, "");
    if (!/^(?:read|open|inspect|consult|verify)\b/.test(instruction)) return false;
    if (
      /\b(?:not|never|don't|below|above|inline|following|pasted|this text|this passage)\b|["“”]|:(?:\s|$)/.test(
        instruction,
      )
    )
      return false;
    return (
      /^(?:read|open|inspect|consult)\s+.{1,180}\bverify\b/.test(instruction) ||
      /^verify\b.{1,180}\b(?:against|using|from|in)\b.{0,60}\b(?:attached|file|workspace|calendar|schedule|spreadsheet|repository|https?)\b/.test(
        instruction,
      )
    );
  });
}

export function promptRequestsArtifactOutput(taskTitle: string, taskPrompt: string): boolean {
  const prompt = promptForArtifactIntent(taskTitle, taskPrompt);
  if (promptRequestsPresentationArtifactOutput(taskTitle, taskPrompt)) return true;

  const artifactNoun = String.raw`(?:files?(?!\s*(?:paths?|names?|areas?|refs?|references?|changes?|diffs?|statuses?|state|tree|lists?|involved)\b)|document|report|pdf|docx|markdown|md|spreadsheet|csv|xlsx|json|txt|pptx|slide|slides|${VIDEO_ARTIFACT_NOUN})`;
  const createVerb = String.raw`(?:create|build|write|generate|produce|draft|prepare|save|export|compile|synthesize|combine|merge|join|stitch|concatenate|concat|transcode|remux)`;
  const directObjectModifier = String.raw`(?:(?!(?:and|or|then|in|with|from|for|to|as|about|including|include|that|which)\b)[a-z0-9][a-z0-9-]*\s+)`;
  const directArtifactCreation = new RegExp(
    String.raw`\b${createVerb}\s+(?:a\s+|an\s+|the\s+)?(?:new\s+|final\s+|comprehensive\s+|concise\s+|polished\s+|requested\s+)?${directObjectModifier}{0,4}${artifactNoun}\b`,
    "i",
  ).test(prompt);
  const transformIntoArtifact = new RegExp(
    String.raw`\b(?:compile|synthesize|combine|merge|turn|convert|transform)\b[^.!?\n]{0,120}\binto\s+(?:a\s+|an\s+|the\s+)?(?:final\s+|comprehensive\s+|concise\s+)?${artifactNoun}\b`,
    "i",
  ).test(prompt);
  const explicitOutputPath =
    /\b(?:save|export|write|output)\b[\s\S]{0,80}\b(?:to|as)\b[\s\S]{0,80}\.(?:pdf|docx|txt|md|csv|xlsx|pptx|json)\b/i.test(
      prompt,
    );
  const explicitArtifactFormat = new RegExp(
    String.raw`\b(?:save|export|write|output)\b[^.!?\n]{0,80}\b(?:to|as)\b[^.!?\n]{0,80}\b(?:a\s+|an\s+|the\s+)?(?:new\s+|final\s+)?${artifactNoun}\s+(?:file|document|report|spreadsheet|deck|slides?|video|clip)\b`,
    "i",
  ).test(prompt);

  return (
    directArtifactCreation || transformIntoArtifact || explicitOutputPath || explicitArtifactFormat
  );
}

function promptRequestsVideoArtifactOutput(taskTitle: string, taskPrompt: string): boolean {
  const prompt = promptForArtifactIntent(taskTitle, taskPrompt);
  if (!prompt.trim()) return false;
  if (!new RegExp(String.raw`\b${VIDEO_ARTIFACT_NOUN}`).test(prompt)) return false;

  // The video must be the object of the creation verb ("combine two videos",
  // "generate a short promo video"), not merely mentioned elsewhere in a
  // request that creates something else ("summarize the video").
  const createVerb = ARTIFACT_CREATION_VERBS;
  const objectModifier = String.raw`(?:(?!(?:in|with|from|for|to|as|about|of|on|including|include|that|which|and|or)\b)[a-z0-9][a-z0-9'-]*\s+)`;
  const directVideoObject = new RegExp(
    String.raw`\b${createVerb}\s+${objectModifier}{0,4}${VIDEO_ARTIFACT_NOUN}\b`,
  ).test(prompt);
  const intoVideo = new RegExp(
    String.raw`\b(?:${createVerb}|turn|convert|transform|edit|render)\b[^.!?;\n]{0,120}\binto\s+${objectModifier}{0,3}${VIDEO_ARTIFACT_NOUN}\b`,
  ).test(prompt);
  const saveAsVideo = new RegExp(
    String.raw`\b(?:save|export|output|render)\b[^.!?;\n]{0,60}\bas\s+${objectModifier}{0,3}${VIDEO_ARTIFACT_NOUN}\b`,
  ).test(prompt);
  return directVideoObject || intoVideo || saveAsVideo;
}

export function promptRequestsPresentationArtifactOutput(
  taskTitle: string,
  taskPrompt: string,
): boolean {
  const prompt = stripInputFileReferences(promptForArtifactIntent(taskTitle, taskPrompt));
  if (!prompt.trim()) return false;

  const presentationNoun = String.raw`(?:presentation|slide\s+deck|pitch\s+deck|deck|powerpoint|pptx|slides?)`;
  const directCreation = new RegExp(
    String.raw`\b(?:create|build|make|generate|produce|draft|prepare|design|author|compose)\b[\s\S]{0,40}\b(?:a|an|the|concise|short|brief|full|complete|polished|powerpoint|pptx|slide\s+deck|pitch\s+deck|deck|presentation|slides?)\b[\s\S]{0,40}\b${presentationNoun}\b`,
    "i",
  ).test(prompt);
  const createNounImmediately = new RegExp(
    String.raw`\b(?:create|build|make|generate|produce|draft|prepare|design|author|compose)\s+(?:a\s+|an\s+|the\s+)?(?:concise\s+|short\s+|brief\s+|full\s+|complete\s+|polished\s+)?${presentationNoun}\b`,
    "i",
  ).test(prompt);
  const transformIntoPresentation = new RegExp(
    String.raw`\b(?:turn|convert|transform)\b[\s\S]{0,60}\binto\s+(?:a\s+|an\s+|the\s+)?${presentationNoun}\b`,
    "i",
  ).test(prompt);
  const explicitPptxOutput =
    /\b(?:create|build|make|generate|produce|draft|prepare|design|author|compose|export|save)\b/.test(
      prompt,
    ) && /\bpptx\b|\.pptx\b/.test(prompt);

  return directCreation || createNounImmediately || transformIntoPresentation || explicitPptxOutput;
}

/**
 * Returns true when the user explicitly asks for a success/failure status.
 * These prompts are asking for an operational confirmation, not a substantive
 * recommendation or analysis. A concise status should therefore be accepted
 * as a direct answer after the requested work is evidenced.
 */
export function promptAllowsOperationalStatus(taskTitle: string, taskPrompt: string): boolean {
  const prompt = `${taskTitle}\n${normalizePromptForContracts(taskPrompt)}`.toLowerCase();
  if (!prompt.trim()) return false;

  const requestCue = String.raw`(?:report|tell|let\s+me\s+know|confirm|state|say)`;
  const statusCue = String.raw`(?:whether|if)\b[^.!?\n]{0,100}\b(?:succeed(?:ed)?|success(?:ful(?:ly)?)?|work(?:ed)?|complete(?:d)?|finish(?:ed)?|pass(?:ed)?|fail(?:ed)?|block(?:ed)?)\b`;
  const resultCue = String.raw`(?:success|failure|pass/fail|status|result)\b`;

  return (
    new RegExp(`\\b${requestCue}\\b[^.!?\\n]{0,80}\\b${statusCue}`, "i").test(prompt) ||
    new RegExp(`\\b${requestCue}\\b[^.!?\\n]{0,80}\\b${resultCue}`, "i").test(prompt)
  );
}

/**
 * Returns true when the current step has accumulated a tool failure that has
 * not been recovered by a later successful tool result or by a permitted
 * useful-partial-progress fallback. Assistant text emitted in this state must
 * stay internal until the step's terminal status is known; otherwise a model
 * can surface a fabricated-looking answer (for example, "200") immediately
 * before the executor marks the step failed.
 */
export function hasUnrecoveredToolFailureForAssistantOutput(opts: {
  hadAnyToolSuccess: boolean;
  hadToolError: boolean;
  hadToolSuccessAfterError: boolean;
  allToolErrorsInputDependent: boolean;
  toolErrors: Iterable<string>;
  visionFallbackRecovered?: boolean;
}): boolean {
  if (!opts.hadToolError || opts.hadToolSuccessAfterError) return false;

  const nonCriticalErrorTools = new Set(["web_search", "web_fetch"]);
  const toolErrors = Array.from(opts.toolErrors);
  const onlyNonCriticalErrors =
    toolErrors.length > 0 && toolErrors.every((tool) => nonCriticalErrorTools.has(tool));
  const recoveredByUsefulPartialProgress =
    opts.hadAnyToolSuccess &&
    (onlyNonCriticalErrors ||
      opts.allToolErrorsInputDependent ||
      opts.visionFallbackRecovered === true);

  return !recoveredByUsefulPartialProgress;
}

/**
 * Returns true when an assistant response belongs to a plan step that follows
 * an unrecovered, blocking step failure. Downstream text can otherwise turn a
 * failed prerequisite into a plausible-looking answer (for example, a model
 * inventing the output of a denied shell command after a metadata lookup).
 */
export function hasUnrecoveredBlockingPlanFailureForAssistantOutput(opts: {
  currentStepIndex: number;
  planSteps: ReadonlyArray<{
    status?: string;
    recovered?: boolean;
    optional?: boolean;
  }>;
}): boolean {
  const currentStepIndex = Number.isFinite(opts.currentStepIndex)
    ? Math.max(0, Math.floor(opts.currentStepIndex))
    : 0;

  return opts.planSteps
    .slice(0, currentStepIndex)
    .some((step) => step.status === "failed" && !step.recovered && !step.optional);
}

export function promptRequestsCanvasArtifactOutput(taskTitle: string, taskPrompt: string): boolean {
  const prompt = `${taskTitle}\n${normalizePromptForContracts(taskPrompt)}`.toLowerCase();
  const hasCanvasCue = /\b(canvas|in-app canvas)\b/.test(prompt);

  if (hasCanvasCue) {
    const hasBuildIntent =
      /\b(build|create|develop|implement|make|craft|design|generate|produce|prototype)\b/.test(
        prompt,
      ) || /\b(interactive|web app|html app|single-page app|ui)\b/.test(prompt);
    if (!hasBuildIntent) return false;
    const hasShowIntent =
      /\b(show|render|display|open|preview|present)\b/.test(prompt) ||
      /\bin(?:to)?\s+(?:the\s+)?(?:in-app\s+)?canvas\b/.test(prompt);
    return hasShowIntent;
  }

  // Also trigger for multi-file web app creation prompts even without "canvas" keyword.
  // e.g. "Create a React app that...", "Build a Next.js dashboard", etc.
  return promptIsMultiFileWebAppCreation(prompt);
}

/**
 * Returns true when the prompt is clearly asking to build a multi-file web app
 * (React, Vue, Next.js, Vite, etc.) that should be run via a dev server and
 * shown in the canvas via canvas_open_url.
 */
export function promptIsMultiFileWebAppCreation(prompt: string): boolean {
  const normalized = typeof prompt === "string" ? prompt : String(prompt || "");
  const creationVerb = String.raw`(?:create|make|develop|write|build out|scaffold|set up|implement|build(?!\s+status\b))`;
  const webAppTarget = String.raw`(?:web\s+app|webapp|react\s+app|next\.?js\s+app|nextjs\s+app|vue\s+app|vite\s+app|svelte\s+app|angular\s+app|frontend|website|site|dashboard|portal|ui|user\s+interface|single-page\s+app|spa)`;
  const frameworkTarget = String.raw`(?:react|vue|svelte|next\.?js|nextjs|vite|angular)`;
  // "interface" alone is a code interface as often as a screen ("implement the
  // provided BaseTerminal interface"), so only "user interface" counts.

  const directCreation = new RegExp(
    String.raw`\b${creationVerb}\b[\s\S]{0,60}\b(?:a|an|the|new|simple|full|working|interactive|production-ready|polished|responsive)?\s*${webAppTarget}\b`,
    "i",
  ).test(normalized);
  const frameworkCreation = new RegExp(
    String.raw`\b${creationVerb}\b[\s\S]{0,60}\b${frameworkTarget}\b[\s\S]{0,40}\b(?:app|application|site|website|dashboard|frontend|ui|user\s+interface)\b`,
    "i",
  ).test(normalized);
  const scaffoldCreation = new RegExp(
    String.raw`\b(?:scaffold|set up)\b[\s\S]{0,60}\b(?:${frameworkTarget}|frontend|web\s+app|website|dashboard)\b`,
    "i",
  ).test(normalized);

  return directCreation || frameworkCreation || scaffoldCreation;
}

// A file the prompt names as source material: "from scene-1.png and clip-1.mp4",
// "using notes.md", "turn report.pdf into ...". "in"/"to"/"as" are left out on
// purpose: "save it in report.md" and "export to deck.pptx" name outputs.
const INPUT_FILE_REFERENCE_REGEX = new RegExp(
  String.raw`\b(?:from|using|use|based\s+on|read|reading|open|load|parse|analy[sz]e|summari[sz]e|review|turn|convert|transform|attached|given|provided)\s+` +
    String.raw`(?:(?:a|an|the|my|this|these|those|attached|existing|uploaded)\s+)*` +
    String.raw`(?:files?\s+)?${INPUT_FILE_NAME}` +
    String.raw`(?:\s*(?:,|and|&|or)\s*(?:the\s+)?${INPUT_FILE_NAME})*`,
  "gi",
);

/** Removes the file names a prompt cites as inputs, so they are not read as requested outputs. */
export function stripInputFileReferences(prompt: string): string {
  return prompt.replace(INPUT_FILE_REFERENCE_REGEX, (span) => {
    const verb = span.match(/^\S+(?:\s+on)?/)?.[0] ?? "";
    return `${verb} `;
  });
}

export function inferRequiredArtifactExtensions(taskTitle: string, taskPrompt: string): string[] {
  const prompt = promptForArtifactIntent(taskTitle, taskPrompt);
  const hasCreateIntent = ARTIFACT_CREATION_VERB_REGEX.test(prompt);
  if (!hasCreateIntent) return [];

  const extensions = new Set<string>(
    extractArtifactExtensionsFromText(stripInputFileReferences(prompt)),
  );
  // An explicit output request wins even when the same format is also an input
  // ("convert notes.md and save as summary.md").
  for (const extension of extractExplicitOutputExtensions(taskTitle, taskPrompt)) {
    extensions.add(extension);
  }
  if (promptRequestsPresentationArtifactOutput(taskTitle, taskPrompt)) {
    extensions.add(".pptx");
  }
  if (promptRequestsVideoArtifactOutput(taskTitle, taskPrompt) && extensions.size === 0) {
    extensions.add(".mp4");
  }

  return Array.from(extensions);
}

const EXPLICIT_OUTPUT_EXTENSION_SET = new Set([
  "pdf",
  "docx",
  "md",
  "csv",
  "xlsx",
  "json",
  "jsonl",
  "txt",
  "pptx",
  "mp4",
  "mov",
  "webm",
  "html",
]);

/**
 * Extracts artifact extensions ONLY from explicit output-intent patterns —
 * e.g. "save as .pdf", "export to .xlsx", "create a PDF report".
 * Unlike inferRequiredArtifactExtensions() which scans the full prompt text,
 * this function does NOT pick up extensions from input-context references
 * like "read PRIORITIES.md".
 */
export function extractExplicitOutputExtensions(taskTitle: string, taskPrompt: string): string[] {
  return extractExplicitOutputRequirements(taskTitle, taskPrompt).extensions;
}

export function extractExplicitOutputRequirements(taskTitle: string, taskPrompt: string) {
  const prompt = promptForArtifactIntent(taskTitle, taskPrompt, true);
  const paths = new Set<string>();
  const extensions = new Set<string>();

  // Pattern 1: "save/export/write/output ... to/as ... .ext"
  const saveAsPattern =
    /\b(?:save|export|write|output)\b[^.!?\n]{0,80}\b(?:to|as)\b[^.!?\n]{0,80}\.(\w{2,5})\b/gi;
  let match = saveAsPattern.exec(prompt);
  while (match) {
    const ext = match[1]!.toLowerCase();
    if (EXPLICIT_OUTPUT_EXTENSION_SET.has(ext)) extensions.add(`.${ext}`);
    match = saveAsPattern.exec(prompt);
  }

  // Pattern 2: "create/generate a PDF/DOCX/CSV file/document/report"
  const createFormatPattern =
    /\b(?:create|generate|produce|draft|build|write)\s+(?:a\s+|an\s+|the\s+)?(?:\w+\s+){0,3}(pdf|docx|xlsx|csv|pptx|txt|markdown|md)\s+(?:file|document|report|spreadsheet|deck)\b/gi;
  match = createFormatPattern.exec(prompt);
  while (match) {
    let ext = match[1]!.toLowerCase();
    if (ext === "markdown") ext = "md";
    if (EXPLICIT_OUTPUT_EXTENSION_SET.has(ext)) extensions.add(`.${ext}`);
    match = createFormatPattern.exec(prompt);
  }

  // Pattern 3: "write ... as a markdown file" / "write the findings as a markdown file"
  const writeAsFormatPattern =
    /\b(?:write|save|export)\b[^.!?\n]{0,60}\bas\s+(?:a\s+|an\s+)?(?:\w+\s+){0,2}(markdown|md|pdf|csv|json|txt|docx|xlsx|pptx)\s+(?:file|document|report)\b/gi;
  match = writeAsFormatPattern.exec(prompt);
  while (match) {
    let ext = match[1]!.toLowerCase();
    if (ext === "markdown") ext = "md";
    if (EXPLICIT_OUTPUT_EXTENSION_SET.has(ext)) extensions.add(`.${ext}`);
    match = writeAsFormatPattern.exec(prompt);
  }

  // Pattern 4: an explicit output path after a creation verb, e.g.
  // "read notes.txt and create reports/action-items.md". Keep only the
  // path in the output clause so input references are not promoted to
  // required output types.
  // Keep periods that belong to a filename extension (for example
  // `action-items.md`) while still stopping at the end of the sentence. A
  // sentence boundary has a period followed by whitespace/end-of-string;
  // extension dots are followed by an alphanumeric character.
  const creationClausePattern =
    /\b(?:create|make|generate|produce|write|save|export|draft|build|prepare|render|convert)\b(?:[^.!?\n]|\.(?=[A-Za-z0-9])){0,160}/gi;
  // A verb inside a sample command is no order: "Usage: `python convert.py in.csv > out.csv`".
  const samples = [...prompt.matchAll(SAMPLE_COMMAND_REDIRECT_REGEX)].map((sample) => ({
    start: sample.index + sample[0].indexOf("`"),
    end: sample.index + sample[0].length,
  }));
  match = creationClausePattern.exec(prompt);
  while (match) {
    const { index } = match;
    const sample = samples.find(({ start, end }) => index > start && index < end);
    if (sample) {
      creationClausePattern.lastIndex = sample.end;
      match = creationClausePattern.exec(prompt);
      continue;
    }
    const clause = stripInputFileReferences(match[0] || "");
    // Quoted destinations may contain spaces and non-ASCII characters. Match
    // them as a whole before trying the bare filename pattern.
    const quoted = /["'`“‘]([^"'`”’\n]+\.[\w]{2,5})["'`”’]/;
    const pathPattern = new RegExp(
      quoted.source + "|" + CANONICAL_ARTIFACT_PATH_REGEX.source,
      "giu",
    );
    let pathMatch = pathPattern.exec(clause);
    while (pathMatch) {
      const prefix = clause.slice(0, pathMatch.index);
      // A path a sample command only redirects into shows how to run the
      // deliverable ("run it with `node extract.js a.out > out.json`"); the file
      // that run would write is the reader's, not one we were asked to save.
      // A quoted span holding such a command is matched whole, so test both.
      const quotedSpan = pathMatch[1] ?? "";
      const redirectedByExample =
        (/>>?\s*$/.test(prefix) && /`[^`\n]*$/.test(prefix)) || />>?\s/.test(quotedSpan);
      // A path after an input/source cue belongs to the source material, not
      // the requested deliverable ("create report from notes.txt", "write a
      // summary of README.md"). A path right after "as"/"to"/"into"/"at" is
      // the destination even when the clause names a source first.
      const namesDestination = /\b(?:as|to|into|at)\s+(?:(?:the|a|an|new)\s+)?(?:file\s+)?$/i.test(
        prefix,
      );
      if (
        !redirectedByExample &&
        (namesDestination ||
          // Extension dots may sit in between: "from scene-1.png and clip-1.mp4"
          // cites both files as sources.
          !/\b(?:read|from|based\s+on|using|input|source|original|prior|previous|include|including|of|about|for)\b(?:[^.!?\n]|\.(?=[A-Za-z0-9])){0,60}$/i.test(
            prefix,
          ))
      ) {
        const filename = pathMatch[1] ?? pathMatch[0];
        const ext = path.extname(filename).toLowerCase();
        if (EXPLICIT_OUTPUT_EXTENSION_SET.has(ext.slice(1))) {
          extensions.add(ext);
          paths.add(filename);
        }
      }
      pathMatch = pathPattern.exec(clause);
    }
    match = creationClausePattern.exec(prompt);
  }

  // Keep the requested output in sync with the step verifier. A PDF viewer
  // is a software component, while "save as PDF" requires a document.
  if (descriptionCreatesFormatArtifact(prompt, "spreadsheet")) extensions.add(".xlsx");
  if (descriptionCreatesFormatArtifact(prompt, "pdf")) extensions.add(".pdf");
  if (descriptionCreatesFormatArtifact(prompt, "docx")) extensions.add(".docx");

  // Presentation detection still uses the dedicated function
  if (promptRequestsPresentationArtifactOutput(taskTitle, taskPrompt)) {
    extensions.add(".pptx");
  }
  if (promptRequestsVideoArtifactOutput(taskTitle, taskPrompt) && extensions.size === 0) {
    extensions.add(".mp4");
  }

  return {
    extensions: [...extensions],
    paths: [...paths],
    alternatives: findPathAlternatives(prompt, [...paths]),
  };
}

/** Groups of requested files where one is enough: "a.txt or b.txt", "a.txt, b.txt or c.txt". */
function findPathAlternatives(prompt: string, paths: string[]): string[][] {
  const places = paths
    .map((file) => ({ file, start: prompt.indexOf(file) }))
    .sort((a, b) => a.start - b.start);
  const groups: string[][] = [];
  let list: string[] = [];
  for (const [index, { file, start }] of places.entries()) {
    list.push(file);
    const next = places[index + 1];
    const joint = next ? prompt.slice(start + file.length, next.start) : "";
    const bare = joint.replace(/["'`“”‘’\s]/g, "").toLowerCase();
    if (bare === ",") continue;
    if (bare === "or" || bare === ",or") {
      // "a, b or c" is one choice; keep collecting in case of "a or b or c".
      groups.push(list);
      continue;
    }
    list = [];
  }
  return [...new Set(groups)];
}

/**
 * Builds dynamic completion guidance for injection into the system prompt.
 * This is the Hermes-style behavioral steering layer — it tells the model
 * how to handle task completion rather than enforcing it post-hoc.
 */
export function buildCompletionGuidancePrompt(opts: {
  hasReadOnlyConstraint: boolean;
  explicitOutputExtensions: string[];
  likelyRequiresExecution: boolean;
}): string {
  const lines: string[] = [
    "TASK COMPLETION GUIDANCE:",
    "- When you create or modify files, use the appropriate write tool — do not describe what you would write without actually writing it.",
    "- If a tool call fails, report the failure honestly and try an alternative approach. Never fabricate tool output.",
    "- End with a substantive summary of what was accomplished, not just a status message (internal verification steps use their own OK/FAIL reply format instead).",
  ];

  if (opts.hasReadOnlyConstraint) {
    lines.push(
      "- IMPORTANT: This task has explicit read-only constraints. Do NOT create, modify, or delete files. Deliver all results as direct text output.",
    );
  }

  if (opts.explicitOutputExtensions.length > 0) {
    const exts = opts.explicitOutputExtensions.join(", ");
    lines.push(
      `- This task requests output in ${exts} format. Use the appropriate write tool and confirm the file was created successfully.`,
    );
  }

  if (opts.likelyRequiresExecution && !opts.hasReadOnlyConstraint) {
    lines.push(
      "- This task likely expects command execution. Use run_command to execute commands rather than describing what commands to run.",
    );
  }

  return lines.join("\n");
}

/**
 * Detects whether the prompt contains an explicit read-only constraint
 * (e.g. "do not edit files", "this is read-only", "without editing").
 * When true, artifact and execution requirements are suppressed because
 * the task should produce text output only, not file artifacts.
 *
 * "read-only" alone is NOT matched — it must appear as a constraint declaration
 * (e.g. "this is read-only", "read-only review", "work in read-only mode"), not
 * as an attribute of a deliverable ("add a read-only mode toggle") or a subject
 * to fix (e.g. "fix the read-only permission", "database is in read-only mode, fix it").
 */
export function detectReadOnlyConstraint(prompt: string): boolean {
  // "This read-only review..." quoted from a predecessor describes that agent,
  // not a constraint on the agent receiving it.
  // Typographic apostrophes ("don’t") read the same as straight ones.
  const lower = stripEmbeddedAgentOutputs(String(prompt || ""))
    .toLowerCase()
    .replace(new RegExp("[\\u2018\\u2019]", "g"), "'");

  // A boundary such as "do not access any other files" protects inputs and
  // unrelated workspace content; it does not prohibit an output that the
  // same request explicitly asks us to create. Keep those scoped constraints
  // from disabling the mutation tool needed for the requested deliverable.
  const hasScopedOtherFileRestriction =
    /\b(?:do\s+not|don'?t|must\s+not|should\s+not|never)\b[^.!?\n]{0,180}\b(?:any\s+other|other)\s+(?:files?|directories|folders?|paths?)\b/.test(
      lower,
    );
  const withoutNegatedClauses = lower.replace(
    /\b(?:do\s+not|don'?t|must\s+not|should\s+not|never)\b[^.!?\n]*/g,
    " ",
  );
  const explicitlyRequestsFileOutput =
    /\b(?:create|write|edit|modify|generate|produce|save|export|build|make)\b[^.!?\n]{0,140}\b(?:files?|reports?|documents?|spreadsheets?|workbooks?|artifacts?|\.xlsx|\.docx|\.pdf|\.md|\.csv)\b/.test(
      withoutNegatedClauses,
    );
  if (hasScopedOtherFileRestriction && explicitlyRequestsFileOutput) return false;

  // Explicit "do not" / "don't" constraints are global only when they are not
  // narrowed to a scope: "don't edit files under vendor/", "do not make
  // changes to the database schema", "no file changes beyond package.json" and
  // "without modifying its public signature" all permit the requested change.
  const wholeWorkspace =
    String.raw`(?:(?:this|the|your|my|our|any)\s+)?(?:repo(?:sitory)?|workspace|project|` +
    String.raw`code(?:base)?|working\s+(?:tree|copy|directory)|file\s*system|disk)\b`;
  const unscoped =
    String.raw`(?!\s+(?:(?:outside|other\s+than|except|besides|beyond|apart\s+from|that|which|` +
    String.raw`from|of|matching|named|like|for)\b|(?:in|under|inside|within|to|on)\b` +
    String.raw`(?!\s+${wholeWorkspace})))`;
  const hasExplicitConstraint =
    new RegExp(
      String.raw`\b(?:do\s+not|don'?t)\s+(?:edit|create|modify|write)\s+(?:any\s+)?files?\b${unscoped}`,
    ).test(lower) ||
    new RegExp(String.raw`\b(?:do\s+not|don'?t)\s+make\s+(?:any\s+)?changes\b${unscoped}`).test(
      lower,
    ) ||
    new RegExp(String.raw`\bno\s+file\s+changes\b${unscoped}`).test(lower) ||
    new RegExp(
      String.raw`\bwithout\s+(?:editing|modifying|creating)(?:\s*(?:[.!?;,\n]|$)|\s+anything\b(?!\s+else\b)|\s+(?:any\s+|the\s+)?files?\b${unscoped}|\s+${wholeWorkspace})`,
    ).test(lower) ||
    /\bsituational\s+awareness\s+(?:only|mode)\b/.test(lower);
  if (hasExplicitConstraint) return true;

  // A coordinated prohibition such as "do not create, write, edit, move, or
  // delete any file or directory" is still a global read-only constraint.
  // The simpler pattern above only handles one verb directly before "files".
  // Scoped ("any other files") or partial ("do not delete any files")
  // prohibitions attached to a requested change are not read-only.
  const hasNegatedFileOperationList =
    /\b(?:do\s+not|don'?t|must\s+not|should\s+not|never)\s+(?:create|write|edit|modify|change|move|delete|remove|rename|access|touch)(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)(?:create|write|edit|modify|move|delete|remove|rename|access|touch))*\s+(?:any\s+)?(?:files?|directories|folders?|paths?)\b/.test(
      lower,
    );
  const requestsChangeOutsideProhibition =
    /\b(?:fix|update|edit|modify|create|write|add|append|change|refactor|rename|move|delete|remove|save|replace|set|implement|generate|produce|export)\b/.test(
      withoutNegatedClauses,
    );
  if (hasNegatedFileOperationList && !requestsChangeOutsideProhibition) return true;

  // "Don't change anything", "don't touch anything", "don't modify the files",
  // when nothing else in the request asks for a change ("rename it but don't
  // change anything" means anything else). "Anything else" never counts.
  const hasBroadNoChangeRequest = new RegExp(
    String.raw`\b(?:do\s+not|don'?t)\s+(?:change|modify|edit|touch|alter)\s+(?:anything(?!\s+else\b)|the\s+files\b)${unscoped}`,
  ).test(lower);
  if (hasBroadNoChangeRequest && !requestsChangeOutsideProhibition) return true;

  // A mixed prohibition such as "do not contact anyone, reserve, pay, or
  // create files" lists non-file actions first, so the file-only verb list
  // above cannot see its final "create files" item.
  const hasMixedProhibitionEndingInFileCreation = new RegExp(
    String.raw`\b(?:do\s+not|don'?t|must\s+not|should\s+not|never)\s+` +
      String.raw`(?:(?!\b(?:but|instead|then|unless|except|rather)\b)[^.!?;\n]){1,160}?(?:,\s*|\s)(?:(?:and|or|nor)\s+)?` +
      String.raw`(?:create|write|edit|modify|save|generate|produce)\s+(?:any\s+)?(?:new\s+)?(?:files?|documents?|artifacts?)\b${unscoped}`,
  ).test(lower);
  if (hasMixedProhibitionEndingInFileCreation && !requestsChangeOutsideProhibition) return true;

  // "Keep it in chat" / "chat only" confines the deliverable to the reply
  // when nothing else in the request asks for a file or a change.
  const hasChatOnlyBoundary =
    /\b(?:keep|leave)\s+(?:it|this|everything|all\s+of\s+it|the\s+(?:answer|response|reply|plan|results?|output|comparison|summary|analysis|recommendation))\s+(?:all\s+)?in\s+(?:the\s+|this\s+)?chat\b/.test(
      lower,
    ) ||
    /\b(?:in|within)\s+(?:the\s+|this\s+)?chat\s+only\b|\bonly\s+in\s+(?:the\s+|this\s+)?chat\b|\bchat[- ]only\b/.test(
      lower,
    );
  if (hasChatOnlyBoundary && !explicitlyRequestsFileOutput && !requestsChangeOutsideProhibition) {
    return true;
  }

  // "read-only" counts only when it frames the task itself ("this task is
  // read-only", "read-only review: ...", "stay read-only", "Read-only."). As an
  // attribute of something to build ("a read-only mode toggle", "make the field
  // read-only", "a read-only Postgres user") it describes the deliverable.
  // It must also not be the subject of a fix ("fix the read-only issue").
  const readOnly = String.raw`read[- ]only\b`;
  const readOnlyTaskFraming =
    new RegExp(
      String.raw`\b(?:this|everything|task|request|job|session|review|analysis|audit|investigation|inspection|exploration|pass|assessment)\s+(?:is|should\s+be|must\s+be|will\s+be|stays?|remains?)\s+(?:strictly\s+|purely\s+|completely\s+|entirely\s+)?${readOnly}`,
    ).test(lower) ||
    new RegExp(
      String.raw`(?:^|[.!?;:\n]\s*|\b(?:please|and|but|you|we)\s+(?:(?:must|should|will|need\s+to)\s+)?)(?:stay|remain|work|operate|proceed|act)\s+(?:strictly\s+|purely\s+)?(?:in\s+)?${readOnly}`,
    ).test(lower) ||
    new RegExp(
      String.raw`\b${readOnly}\s+(?:task|request|review|analysis|audit|investigation|inspection|exploration|pass|assessment|session)\b`,
    ).test(lower) ||
    new RegExp(String.raw`\b(?:you(?:'re|\s+are)|we(?:'re|\s+are))\s+(?:in\s+)?${readOnly}`).test(
      lower,
    ) ||
    new RegExp(String.raw`(?:^|[.!?\n]\s*)${readOnly}(?:\s+only\b)?\s*(?:[:.,!;\-–—]|$)`).test(
      lower,
    );
  if (readOnlyTaskFraming) {
    const isSubjectToFix =
      /\b(?:fix|repair|resolve|debug|troubleshoot|diagnose|investigate|restore|change|update|remove|disable|toggle|switch)\b[^.!?\n]{0,40}\bread[- ]only\b/.test(
        lower,
      ) ||
      /\bread[- ]only\b[^.!?\n]{0,40}\b(?:fix|repair|resolve|broken|issue|problem|bug|error|fail)\b/.test(
        lower,
      );
    if (!isSubjectToFix) return true;
  }

  return false;
}

export function buildCompletionContract(opts: {
  taskTitle: string;
  taskPrompt: string;
  requiresDirectAnswer: boolean;
  requiresDecisionSignal: boolean;
  isWatchSkipRecommendationTask: boolean;
}): CompletionContract {
  const fullPrompt = `${opts.taskTitle}\n${normalizePromptForContracts(opts.taskPrompt)}`;
  const hasReadOnlyConstraint = detectReadOnlyConstraint(fullPrompt);
  const allowsOperationalStatus = promptAllowsOperationalStatus(opts.taskTitle, opts.taskPrompt);

  const requiresExecutionEvidence = shouldRequireExecutionEvidence(opts.taskTitle, opts.taskPrompt);
  const requiresCanvasArtifact = promptRequestsCanvasArtifactOutput(
    opts.taskTitle,
    opts.taskPrompt,
  );
  // Use explicit-only extraction: only picks up extensions from output-intent
  // patterns (e.g. "save as .pdf"), not from input references (e.g. "read PRIORITIES.md").
  const requiredArtifactExtensions = hasReadOnlyConstraint
    ? []
    : extractExplicitOutputExtensions(opts.taskTitle, opts.taskPrompt);
  // Decide whether an inline report is allowed from the request itself.
  // A file, destination, delivery verb or explicit format still requires a write.
  const requestedOutput = promptForArtifactIntent("", opts.taskPrompt);
  const inlineReport =
    !requiredArtifactExtensions.length &&
    !requiresCanvasArtifact &&
    /\b(?:write|draft|provide)\s+(?:(?:a|the|summary|brief|short|concise)\s+){0,4}report\b/i.test(
      requestedOutput,
    ) &&
    !/\b(?:save|export|attach|upload|download|file|document|folder|directory|workspace|spreadsheet|pdf|pptx|slides?|csv|docx|xlsx)\b/i.test(
      requestedOutput,
    );
  const requiresArtifactEvidence =
    !hasReadOnlyConstraint &&
    !inlineReport &&
    (requiredArtifactExtensions.length > 0 ||
      (!opts.isWatchSkipRecommendationTask &&
        (promptRequestsArtifactOutput(opts.taskTitle, opts.taskPrompt) || requiresCanvasArtifact)));
  const prompt = `${opts.taskTitle}\n${normalizePromptForContracts(opts.taskPrompt)}`.toLowerCase();
  const hasExplicitCanvasCue = /\b(canvas|in-app canvas)\b/.test(prompt);
  const shouldTreatAsCanvasArtifact =
    requiresCanvasArtifact &&
    !opts.isWatchSkipRecommendationTask &&
    (hasExplicitCanvasCue || requiredArtifactExtensions.length === 0);
  const artifactKind: CompletionContract["artifactKind"] = hasReadOnlyConstraint
    ? "none"
    : shouldTreatAsCanvasArtifact
      ? "canvas"
      : requiresArtifactEvidence
        ? "file"
        : "none";

  // Only require canvas_push evidence when the prompt explicitly mentions "canvas".
  // Tasks detected as canvas via promptIsMultiFileWebAppCreation (e.g. "Create a website")
  // set artifactKind="canvas" to guide the agent but do NOT hard-require canvas_push —
  // the agent may serve locally, open a URL, or otherwise satisfy the intent without canvas_push.
  const requiredSuccessfulTools =
    requiresCanvasArtifact && hasExplicitCanvasCue && !opts.isWatchSkipRecommendationTask
      ? ["write_file", "canvas_push"]
      : [];
  const hasStrongReviewCue = /\b(review|evaluate|assess|verify|read|audit)\b/.test(prompt);
  const hasWeakCheckCue = /\bcheck\b/.test(prompt);
  const hasEvidenceContractCue =
    /\b(verification evidence|verification complete|review-backed|evidence|exit codes?|commands? completed|exact command results|pass\/fail|passed or failed|final .*verdict|build-health verdict|overall status|blocks release)\b/.test(
      prompt,
    );
  const hasJudgmentCue =
    /\b(let me know|tell me|advise|recommend|whether|should i|worth|waste of)\b/.test(prompt);
  const hasEvidenceWorkCue =
    /\b(transcribe|summarize|review|evaluate|assess|audit|analy[sz]e|watch|read)\b/.test(prompt);
  const hasSequencingCue = /\b(and then|then|after|based on)\b/.test(prompt);
  const requiresVerificationEvidence =
    requiresExecutionEvidence &&
    (hasStrongReviewCue ||
      hasEvidenceContractCue ||
      (hasWeakCheckCue && hasEvidenceContractCue) ||
      (hasJudgmentCue && hasEvidenceWorkCue && hasSequencingCue));

  return {
    requiresExecutionEvidence,
    requiresDirectAnswer: opts.requiresDirectAnswer || inlineReport,
    requiresDecisionSignal: opts.requiresDecisionSignal && !allowsOperationalStatus,
    allowsOperationalStatus,
    requiresArtifactEvidence,
    requiredArtifactExtensions,
    requiresVerificationEvidence,
    artifactKind,
    requiredSuccessfulTools,
  };
}

export function responseHasDecisionSignal(text: string): boolean {
  const normalized = String(text || "").toLowerCase();
  if (!normalized.trim()) return false;
  return (
    /\b(?:read[- ]?back|report|output|values?|figures?|counts?|totals?)\b[\s\S]{0,80}\b(?:match(?:ed|es)?|mismatch(?:ed)?|do not match|does not match|did not match|didn't match|failed to match)\b/.test(
      normalized,
    ) ||
    /\byes\b/.test(normalized) ||
    /\bno\b/.test(normalized) ||
    /\b(?:includes?|contains?|has)\b[^.!?\n]{0,60}\bheaders?(?:\s+row)?\b/.test(normalized) ||
    /\b(?:there is|there are|is|are|was|were)\s+(?:(?:a|the|one)\s+)?headers?(?:\s+row)?\b/.test(
      normalized,
    ) ||
    /\bi recommend\b/.test(normalized) ||
    /\brecommend(?:ation|ed)\s*:/.test(normalized) ||
    /\bbest\s+(?:fit|option|choice|pick)\b/.test(normalized) ||
    /\byou should\b/.test(normalized) ||
    /\bshould (?:you|i|we)\b/.test(normalized) ||
    /\bgo with\b/.test(normalized) ||
    /\bchoose\b/.test(normalized) ||
    /\bworth(?:\s+it)?\b/.test(normalized) ||
    /\bnot worth\b/.test(normalized) ||
    /\bskip\b/.test(normalized) ||
    /\b(?:result|verdict|status)\s*:\s*\*{0,2}\s*`?(?:green|degraded|broken|passed|failed|pass|fail|partial)`?\*{0,2}\b/.test(
      normalized,
    ) ||
    /\bfinal\s+build-health\s+verdict\b/.test(normalized)
  );
}

export function responseHasVerificationSignal(text: string): boolean {
  const normalized = String(text || "").toLowerCase();
  if (!normalized.trim()) return false;
  return (
    responseHasExecutionReportEvidenceSignal(normalized) ||
    /\bi\s+(reviewed|read|analyzed|assessed|verified|checked)\b/.test(normalized) ||
    /\bafter\s+(reviewing|reading|analyzing)\b/.test(normalized) ||
    /\bbased on\b/.test(normalized) ||
    /\baccording to\b/.test(normalized) ||
    /\b(i|we)\s+found\b/.test(normalized) ||
    /\b(?:my|the)\s+analysis\b/.test(normalized) ||
    /\bfindings\b/.test(normalized) ||
    /\bkey takeaways\b/.test(normalized) ||
    /\brecommendation\b/.test(normalized)
  );
}

function responseHasConcreteResultSignal(text: string): boolean {
  const normalized = String(text || "").toLowerCase();
  if (!normalized.trim()) return false;
  return (
    /\b(?:values?|figures?|counts?|totals?)\s+(?:match(?:ed|es)?|verified|confirmed)\b/.test(
      normalized,
    ) ||
    /\b\d[\d,]*(?:\.\d+)?\s+(?:unique\s+)?(?:attendees?|tickets?|items?|records?|rows?|entries|files?|pages?|cities?|errors?|warnings?|tests?|words?|characters?|bytes?)\b/.test(
      normalized,
    ) ||
    /\b(?:attendees?|tickets?|items?|records?|rows?|entries|files?|pages?|cities?|errors?|warnings?|tests?|words?|characters?|bytes?)\s*:\s*\d[\d,]*(?:\.\d+)?\b/.test(
      normalized,
    )
  );
}

export function responseHasExecutionReportEvidenceSignal(text: string): boolean {
  const normalized = String(text || "").toLowerCase();
  if (!normalized.trim()) return false;

  const hasCommandOrApiEvidence =
    /(?:^|[\n`*-]\s*)(?:cargo|go|make|cmake|xcodebuild|swift|pytest|python -m pytest|gradle|mvn|dotnet)\s+[\w:./-]+/m.test(
      normalized,
    ) ||
    /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?[\w:-]+\b/.test(normalized) ||
    /\bexit(?:\s+code)?\s*`?\d+`?\b/.test(normalized) ||
    /\bhttp\s*`?\d{3}`?\b/.test(normalized) ||
    /\b(?:get|post|put|patch|delete)\s+https?:\/\//.test(normalized);
  const hasPassFailEvidence =
    /\b(?:passed|failed|skipped|success|failure)\b/.test(normalized) ||
    /\bpass\/fail\b/.test(normalized) ||
    /\bpassed or failed\b/.test(normalized);
  const hasVerdict =
    /\b(?:final\s+)?build-health verdict\b/.test(normalized) ||
    /\boverall status\s*:\s*(?:`?green`?|`?degraded`?|`?broken`?)/.test(normalized) ||
    /\bbuild health status\s*:\s*`?(?:green|degraded|broken)`?/.test(normalized) ||
    /\bresult\s*:\s*\*{0,2}(?:green|degraded|broken)\*{0,2}\b/.test(normalized) ||
    /\bblocks release\s*:\s*(?:yes|no)\b/.test(normalized) ||
    /\bfinal verdict\b/.test(normalized);

  return hasCommandOrApiEvidence && hasPassFailEvidence && hasVerdict;
}

export function responseHasReasonedConclusionSignal(text: string): boolean {
  const normalized = String(text || "").toLowerCase();
  if (!normalized.trim()) return false;

  const hasConclusionCue =
    responseHasDecisionSignal(normalized) ||
    /\b(recommend(?:ation)?|conclusion|overall|in summary|it appears|i believe)\b/.test(normalized);
  const hasReasoningCue =
    /\b(because|since|therefore|as a result|due to|which means|this suggests|that indicates|given that)\b/.test(
      normalized,
    );

  return hasConclusionCue && hasReasoningCue;
}

export function responseHasReviewReportEvidenceSignal(text: string): boolean {
  const normalized = String(text || "").toLowerCase();
  if (!normalized.trim()) return false;

  const hasAffectedDocumentation =
    /\b(?:affected\s+(?:documentation|docs?)|docs?\s+(?:that\s+need|to\s+update)|readme\.md|docs\/|changelog\.md|agents\.md|package\.json)\b/.test(
      normalized,
    );
  const hasSourceOfTruth =
    /\b(?:source(?:\s+of\s+truth)?|source-of-truth|code\/config|current\s+(?:repo\s+)?(?:behavior|state)|fresh\s+evidence|repo\s+evidence)\b/.test(
      normalized,
    );
  const hasMismatchOrFinding =
    /\b(?:drift|mismatch|stale|outdated|missing|under-?documented|not\s+documented|finding|gap)\b/.test(
      normalized,
    );
  const hasSuggestedDocChange =
    /\b(?:suggested\s+(?:documentation|doc)\s+(?:change|update)|documentation\s+change|doc\s+update|update\s+(?:the\s+)?docs?|add\s+(?:to\s+)?docs?)\b/.test(
      normalized,
    );
  const hasPriority = /\b(?:priority|must\s+fix\s+before\s+release|should\s+fix|optional)\b/.test(
    normalized,
  );
  const hasReviewFraming =
    /\b(?:documentation\s+drift|drift\s+(?:check|assessment|report)|review-backed|review\s+report|inspected|reviewed|checked)\b/.test(
      normalized,
    );

  const matchedFieldCount = [
    hasAffectedDocumentation,
    hasSourceOfTruth,
    hasMismatchOrFinding,
    hasSuggestedDocChange,
    hasPriority,
    hasReviewFraming,
  ].filter(Boolean).length;

  return matchedFieldCount >= 4 && hasMismatchOrFinding && hasSuggestedDocChange && hasPriority;
}

/**
 * Returns true when a successful call of this tool observed something about the
 * task (read, searched, fetched, browsed, queried, or executed), based on the
 * tool's runtime semantics rather than a fixed list of names. Writes, artifact
 * generators, orchestration, and reads of the agent's own memory or checklist
 * are not evidence.
 */
export function isVerificationEvidenceTool(toolName: string): boolean {
  const canonical = canonicalizeToolName(
    String(toolName || "")
      .trim()
      .toLowerCase(),
  );
  if (!canonical) return false;
  if (VERIFICATION_TOOL_EVIDENCE.has(canonical)) return true;
  if (
    isFileMutationToolName(canonical) ||
    isArtifactGenerationToolName(canonical) ||
    isCanonicalWriteToolName(canonical)
  ) {
    return false;
  }
  if (CONTENT_GATHERING_TOOL_REGEX.test(canonical)) return true;
  if (SELF_STATE_TOOL_REGEX.test(canonical)) return false;
  const runtime = getDefaultRuntimeToolMetadata(canonical);
  if (runtime.capabilityTags.some((tag) => NON_EVIDENCE_TOOL_LANES.has(tag))) return false;
  return (
    READ_GROUP_TOOLS.has(canonical) ||
    runtime.readOnly ||
    EVIDENCE_RESULT_KINDS.has(runtime.resultKind) ||
    runtime.capabilityTags.includes("integration")
  );
}

export function hasVerificationToolEvidence(
  toolResultMemory: Array<{ tool: string; nativeObservation?: NativeObservation }> | undefined,
): boolean {
  if (!Array.isArray(toolResultMemory) || toolResultMemory.length === 0) return false;
  return toolResultMemory.some(
    (entry) => isVerificationEvidenceTool(entry.tool) || hasNativeObservation(entry),
  );
}

export function responseLooksOperationalOnly(text: string): boolean {
  const normalized = String(text || "")
    .trim()
    .toLowerCase();
  if (!normalized) return true;

  const hasArtifactReference =
    /\.(pdf|docx|txt|md|csv|xlsx|pptx|json)\b/.test(normalized) ||
    /\b(document|file|report|output|artifact)\b/.test(normalized);
  const hasStatusVerb =
    /\b(created|saved|generated|wrote|updated|exported|finished|completed|done)\b/.test(normalized);
  const hasReasoningCue =
    /\b(because|therefore|so that|tradeoff|pros|cons|reason|recommend|should|why|answer|conclusion)\b/.test(
      normalized,
    );
  const hasConcreteResultSignal = responseHasConcreteResultSignal(normalized);

  const sentenceCount = normalized
    .split(/[.!?]\s+/)
    .map((part) => part.trim())
    .filter(Boolean).length;

  if (/^created:\s+\S+/i.test(normalized) || /^saved:\s+\S+/i.test(normalized)) {
    return true;
  }

  return (
    hasArtifactReference &&
    hasStatusVerb &&
    !hasReasoningCue &&
    !hasConcreteResultSignal &&
    sentenceCount <= 2 &&
    normalized.length < 320
  );
}

export function getBestFinalResponseCandidate(opts: {
  buildResultSummary: () => string | undefined;
  lastAssistantText: string | null;
  lastNonVerificationOutput: string | null;
  lastAssistantOutput: string | null;
}): string {
  const candidates = [
    opts.lastNonVerificationOutput,
    opts.lastAssistantText,
    opts.lastAssistantOutput,
    opts.buildResultSummary(),
  ];

  const nonEmptyCandidates = candidates
    .filter((candidate): candidate is string => typeof candidate === "string")
    .map((candidate) => candidate.trim())
    .filter(Boolean);
  const preferred = nonEmptyCandidates[0] || "";
  if (preferred && responseLooksOperationalOnly(preferred)) {
    const evidencedAnswer = nonEmptyCandidates
      .slice(1)
      .find(
        (candidate) =>
          !responseLooksOperationalOnly(candidate) &&
          (responseHasVerificationSignal(candidate) ||
            responseHasReasonedConclusionSignal(candidate) ||
            responseHasConcreteResultSignal(candidate)),
      );
    if (evidencedAnswer) return evidencedAnswer;
  }

  return preferred;
}

export function shouldPreserveExistingDeliverableForRecovery(opts: {
  existingDeliverable: string | null;
  recoveryText: string;
  minResultSummaryLength: number;
  contract?: CompletionContract;
}): boolean {
  const existing = String(opts.existingDeliverable || "").trim();
  const recovery = String(opts.recoveryText || "").trim();
  if (!existing || !recovery) return false;
  if (existing.length < opts.minResultSummaryLength) return false;
  if (recovery.length > existing.length * 1.15) return false;

  const existingPassesContract = opts.contract
    ? responseDirectlyAddressesPrompt({
        text: existing,
        contract: opts.contract,
      })
    : true;
  const recoveryPassesContract = opts.contract
    ? responseDirectlyAddressesPrompt({
        text: recovery,
        contract: opts.contract,
      })
    : false;
  const existingHasBriefSignals =
    responseHasVerificationSignal(existing) ||
    responseHasReasonedConclusionSignal(existing) ||
    /\b(top\s+3|suggested work|watchlist|health signals|current repo state|priorit(?:y|ies)|overall status|findings|summary|recommendation|verification evidence|commands completed|exact command results|blocks release)\b/i.test(
      existing,
    );
  const existingLooksLikeDeliverable =
    existingPassesContract && (existingHasBriefSignals || !responseLooksOperationalOnly(existing));
  if (!existingLooksLikeDeliverable) return false;

  const recoveryHasDeliverableSignals =
    responseHasVerificationSignal(recovery) || responseHasReasonedConclusionSignal(recovery);
  if (
    recoveryPassesContract &&
    !responseLooksOperationalOnly(recovery) &&
    (recoveryHasDeliverableSignals || recovery.length >= existing.length * 0.75)
  ) {
    return false;
  }

  const recoveryLooksLikeNarrowStatus =
    responseLooksOperationalOnly(recovery) ||
    /\b(alternative|recovery|fallback|retry|succeeded via|saved to scratchpad|captured the requested)\b/i.test(
      recovery,
    );
  return recoveryLooksLikeNarrowStatus && !recoveryHasDeliverableSignals;
}

const STRUCTURED_RECOMMENDATION_HEADING =
  /^(?:#{1,6}\s+|\*\*)[^\n]*\b(?:plan|recommend(?:ation|ations|ed)?|proposal|proposed|schedule|timeline|next steps?|decisions?|action (?:items|plan)|roadmap|checklist|verdict|conclusion)\b/im;

/**
 * A proposed schedule or task checklist may state a decision through concrete
 * assignments. A heading or an arbitrary number of paragraphs proves nothing.
 */
export function responseIsStructuredRecommendation(text: string): boolean {
  const normalized = String(text || "").trim();
  if (responseLooksOperationalOnly(normalized)) return false;
  const sections = normalized.split(/\n(?=#{1,6}\s+|\*\*)/);
  return sections.some((section) => {
    if (!STRUCTURED_RECOMMENDATION_HEADING.test(section)) return false;
    const checklist = /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+\S/m.test(section);
    const assignment = /^\s*(?:[-*+]|\d+[.)])\s+[^:\n]+:\s*\S/m.test(section);
    const schedule =
      /^\s*\|[^\n]*\b(?:date|time|day|week|owner|deadline|due)\b[^\n]*\|\s*\n\s*\|?\s*:?-{3,}[^\n]*\n\s*\|\s*[^|\s][^\n]*\|/im.test(
        section,
      );
    return checklist || assignment || schedule;
  });
}

function responseSatisfiesDecisionRequirement(text: string): boolean {
  return responseHasDecisionSignal(text) || responseIsStructuredRecommendation(text);
}

/**
 * The specific unmet direct-answer condition for a candidate, so a guard
 * failure names what is missing instead of a generic status-only verdict.
 */
export function describeDirectAnswerShortfall(opts: {
  text: string;
  contract: CompletionContract;
}): string {
  const normalized = String(opts.text || "").trim();
  if (!normalized) {
    return "Task missing direct answer: no final response was produced.";
  }
  if (responseLooksOperationalOnly(normalized) && !opts.contract.allowsOperationalStatus) {
    return "Task missing direct answer: the final response does not clearly answer the user request and appears to be operational status only.";
  }
  if (opts.contract.requiresDecisionSignal && !responseSatisfiesDecisionRequirement(normalized)) {
    return "Task missing direct answer: the request asks for a decision or recommendation, but the final response does not state one.";
  }
  return "Task missing direct answer: the final response does not clearly answer the user request.";
}

export function responseDirectlyAddressesPrompt(opts: {
  text: string;
  contract: CompletionContract;
}): boolean {
  const normalized = String(opts.text || "").trim();
  if (!normalized) return false;
  if (!opts.contract.requiresDirectAnswer) return true;
  if (responseLooksOperationalOnly(normalized) && !opts.contract.allowsOperationalStatus) {
    return false;
  }
  if (opts.contract.requiresDecisionSignal && !responseSatisfiesDecisionRequirement(normalized)) {
    return false;
  }
  return true;
}

export function fallbackContainsDirectAnswer(opts: {
  contract: CompletionContract;
  lastAssistantText: string | null;
  lastNonVerificationOutput: string | null;
  lastAssistantOutput: string | null;
  buildResultSummary?: () => string | undefined;
}): boolean {
  const fallbackCandidates = [
    opts.lastAssistantText,
    opts.lastNonVerificationOutput,
    opts.lastAssistantOutput,
    opts.buildResultSummary?.(),
  ];

  return fallbackCandidates.some((candidate) =>
    responseDirectlyAddressesPrompt({
      text: candidate || "",
      contract: opts.contract,
    }),
  );
}

export function hasArtifactEvidence(opts: {
  contract: CompletionContract;
  createdFiles: string[];
  /** Existing files modified during the run can be part of a multi-file delivery. */
  modifiedFiles?: string[];
  /** Successful, verified mutations may not be registered by the file tracker (for example, shell writes). */
  mutationFiles?: string[];
}): boolean {
  if (!opts.contract.requiresArtifactEvidence) return true;
  const evidenceFiles = [
    ...opts.createdFiles,
    ...(opts.modifiedFiles || []),
    ...(opts.mutationFiles || []),
  ];
  if (evidenceFiles.length === 0) return false;
  if (!opts.contract.requiredArtifactExtensions.length) return true;

  const lowered = evidenceFiles.map((file) => String(file).toLowerCase());
  return opts.contract.requiredArtifactExtensions.every((ext: string) =>
    lowered.some((file: string) => file.endsWith(ext)),
  );
}

/**
 * A direct conclusion ("Yes. The Pro plan includes SSO…", "3 unique attendees")
 * rather than a status line. Only meaningful together with tool evidence.
 */
function responseStatesConclusion(text: string): boolean {
  const normalized = String(text || "").trim();
  if (!normalized || responseLooksOperationalOnly(normalized)) return false;
  return responseHasDecisionSignal(normalized) || responseHasConcreteResultSignal(normalized);
}

export function hasVerificationEvidence(opts: {
  bestCandidate: string;
  planSteps?: Array<{ status?: string; description?: string }>;
  toolResultMemory?: Array<{ tool: string; nativeObservation?: NativeObservation }>;
  successfulTools?: string[];
}): boolean {
  const toolNames = [
    ...(opts.toolResultMemory || []).map((entry) => entry.tool),
    ...(opts.successfulTools || []),
  ].map((tool) =>
    canonicalizeToolName(
      String(tool || "")
        .trim()
        .toLowerCase(),
    ),
  );
  // Verification needs something the run actually observed. Wording alone
  // (including a well-formed command report) is easy to produce without work.
  if (
    !toolNames.some((tool) => isVerificationEvidenceTool(tool)) &&
    !opts.toolResultMemory?.some(hasNativeObservation)
  )
    return false;

  // Reported command results or API responses count only when a tool that can
  // produce them ran; reading package.json does not show that `npm test` passed.
  if (
    responseHasExecutionReportEvidenceSignal(opts.bestCandidate) &&
    !toolNames.some((tool) => COMMAND_OR_API_EVIDENCE_TOOLS.has(tool))
  ) {
    return false;
  }

  const hasCompletedReviewStep = !!opts.planSteps?.some(
    (step) =>
      step.status === "completed" &&
      (isVerificationStepDescription(step.description || "") ||
        COMPLETED_REVIEW_STEP_REGEX.test(step.description || "")),
  );
  return (
    hasCompletedReviewStep ||
    responseHasVerificationSignal(opts.bestCandidate) ||
    responseHasReasonedConclusionSignal(opts.bestCandidate) ||
    responseHasReviewReportEvidenceSignal(opts.bestCandidate) ||
    responseStatesConclusion(opts.bestCandidate)
  );
}

export function getFinalOutcomeGuardError(opts: {
  contract: CompletionContract;
  bestCandidate: string;
  hasExecutionEvidence: boolean;
  hasArtifactEvidence: boolean;
  responseDirectlyAddressesPrompt: (text: string, contract: CompletionContract) => boolean;
  fallbackContainsDirectAnswer: (contract: CompletionContract) => boolean;
  hasVerificationEvidence: (bestCandidate: string) => boolean;
}): string | null {
  if (opts.contract.requiresExecutionEvidence && !opts.hasExecutionEvidence) {
    return "Task missing execution evidence: no plan step completed successfully.";
  }

  if (opts.contract.requiresArtifactEvidence && !opts.hasArtifactEvidence) {
    const requested = opts.contract.requiredArtifactExtensions.join(", ");
    return requested
      ? `Task missing artifact evidence: expected an output artifact (${requested}) but no matching created file was detected.`
      : "Task missing artifact evidence: expected an output file/document but no created file was detected.";
  }

  if (
    opts.contract.requiresDirectAnswer &&
    !opts.responseDirectlyAddressesPrompt(opts.bestCandidate, opts.contract) &&
    !opts.fallbackContainsDirectAnswer(opts.contract)
  ) {
    return describeDirectAnswerShortfall({
      text: opts.bestCandidate,
      contract: opts.contract,
    });
  }

  if (
    opts.contract.requiresVerificationEvidence &&
    !opts.hasVerificationEvidence(opts.bestCandidate)
  ) {
    return "Task missing verification evidence: no completed review/verification step or review-backed conclusion was detected.";
  }

  return null;
}
