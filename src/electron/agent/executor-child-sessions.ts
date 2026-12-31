import type { Plan, PlanStep } from "../../shared/types";
import { extractExplicitOutputRequirements } from "./executor-completion-utils";
import type { CompletionContract } from "./executor-helpers";

/**
 * Work the person asked to have in a session of its own is owed by that session. The step that
 * started it, and the task it belongs to, must not be failed for files, commands or checks that
 * happen over there. A file the person asked for that the new session was not told about is
 * still owed here.
 */

/** The id of the session a `start_session` call started; undefined when it started none. */
export function startedSessionId(toolName: string, result: unknown): string | undefined {
  if (toolName !== "start_session" || !result || typeof result !== "object") return undefined;
  const { started, session_id: id } = result as { started?: unknown; session_id?: unknown };
  return started === true && typeof id === "string" && id ? id : undefined;
}

const FORMAT_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:markdown|md)\b/i, ".md"],
  [/\b(?:docx|word (?:doc|document|file|report))\b/i, ".docx"],
  [/\b(?:xlsx|excel|spreadsheet|workbook)\b/i, ".xlsx"],
  [/\b(?:pptx|powerpoint|presentation|slides?|deck)\b/i, ".pptx"],
  [/\b(?:mp4|video|film|clip)\b/i, ".mp4"],
  [/\b(?:txt|text file|plain text)\b/i, ".txt"],
];

/** The file names and formats that a new session's title and task mention, in lower case. */
export function handedOverOutputs(input: unknown): string[] {
  const { title, task } = (input ?? {}) as { title?: unknown; task?: unknown };
  const brief = [title, task].filter((part) => typeof part === "string").join("\n");
  const found = new Set<string>();
  for (const [name, extension] of brief.matchAll(/[\p{L}\p{N}_-][\p{L}\p{N}_.-]*(\.\w{2,5})\b/gu)) {
    found.add(name.toLowerCase()).add(extension!.toLowerCase());
  }
  for (const [word] of brief.matchAll(/\b(?:pdf|csv|json|html|png|svg)\b/gi)) {
    found.add(`.${word.toLowerCase()}`);
  }
  for (const [words, extension] of FORMAT_WORDS) if (words.test(brief)) found.add(extension);
  return [...found];
}

/** A path as handedOverOutputs would list it: the last word of its file name. */
function outputName(file: string): string {
  return (file.split(/[\s/\\]/).at(-1) ?? file).toLowerCase();
}

function extensionOf(name: string): string {
  return name.slice(name.lastIndexOf("."));
}

export interface RequestedOutputs {
  paths: string[];
  extensions: string[];
  /** Files of which one is enough. */
  alternatives: string[][];
}

/** What is left of the requested files once the new sessions have taken theirs. */
export function outputsStillOwed(
  requested: RequestedOutputs,
  handedOver: readonly string[],
): RequestedOutputs {
  const handed = new Set(handedOver);
  const isHanded = (file: string) => handed.has(outputName(file));
  const settled = new Set(requested.alternatives.filter((group) => group.some(isHanded)).flat());
  const paths = requested.paths.filter((file) => !isHanded(file) && !settled.has(file));
  const formatsOf = (files: string[]) =>
    new Set(files.map((file) => extensionOf(outputName(file))));
  const left = formatsOf(paths);
  const named = formatsOf(requested.paths);
  return {
    paths,
    // A format that came with a file goes with that file.
    extensions: requested.extensions.filter(
      (extension) => left.has(extension) || (!named.has(extension) && !handed.has(extension)),
    ),
    alternatives: requested.alternatives.filter((group) => !group.some(isHanded)),
  };
}

function handedOverBy(steps: readonly PlanStep[]): string[] {
  return steps.flatMap((step) => (step.startedSessionId ? (step.handedOverOutputs ?? []) : []));
}

interface StepFiles {
  targetPaths: string[];
  requiredExtensions: string[];
}

const NOTHING_OWED = {
  mode: "analysis_only" as const,
  requiresMutation: false,
  requiresArtifactEvidence: false,
  enforcementLevel: "standard" as const,
  contractReason: "work_handed_to_new_session",
  runsScript: false,
  verificationMode: "none" as const,
  artifactKind: "none" as const,
};

/** What a step owes once it has started a session: only its files that nobody else was given. */
export function stepContractAfterHandOver<T extends StepFiles>(
  contract: T,
  step: PlanStep,
  request: string,
) {
  const owed = outputsStillOwed(
    extractExplicitOutputRequirements("", request),
    handedOverBy([step]),
  );
  const description = step.description.toLowerCase();
  const names = new Set(owed.paths.map(outputName).filter((name) => description.includes(name)));
  const nameless = owed.extensions.filter(
    (extension) => !owed.paths.some((file) => extensionOf(outputName(file)) === extension),
  );
  const extensions = contract.requiredExtensions.filter(
    (extension) =>
      nameless.includes(extension) || [...names].some((name) => name.endsWith(extension)),
  );
  if (names.size > 0 || extensions.length > 0) {
    return {
      ...contract,
      targetPaths: contract.targetPaths.filter((file) => names.has(outputName(file))),
      requiredExtensions: extensions,
    };
  }
  return {
    ...contract,
    ...NOTHING_OWED,
    requiredTools: new Set<string>(),
    targetPaths: [],
    requiredExtensions: [],
    verificationPathDecisions: [],
  };
}

/** The task's own contract, without what it handed over. Its other steps keep theirs. */
export function withoutHandedOverWork(
  contract: CompletionContract,
  plan: Pick<Plan, "steps"> | undefined,
  request: string,
): CompletionContract {
  if (!plan?.steps.some((step) => step.startedSessionId)) return contract;
  const owed = outputsStillOwed(
    extractExplicitOutputRequirements("", request),
    handedOverBy(plan.steps),
  );
  const extensions = contract.requiredArtifactExtensions.filter((extension) =>
    owed.extensions.includes(extension),
  );
  const owesFile = contract.requiresArtifactEvidence && extensions.length > 0;
  return {
    ...contract,
    requiresExecutionEvidence: false,
    requiresArtifactEvidence: owesFile,
    requiredArtifactExtensions: extensions,
    requiresVerificationEvidence: false,
    artifactKind: owesFile ? contract.artifactKind : "none",
    requiredSuccessfulTools: [],
  };
}
