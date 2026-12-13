import path from "node:path";
import type { ArtifactReviewKind, ArtifactFinding } from "../../../shared/artifact-review";

/** Only explicit, unambiguous output constraints. Never infer a quota from
 * a source deck, an estimate, a quoted example or the assistant's plan. */
export interface ArtifactBrief {
  kind: "pptx" | "pdf" | "xlsx";
  unit: "slide" | "page" | "sheet";
  count: number;
  maximum: boolean;
  filename?: string;
}

export function readArtifactBrief(request: string): ArtifactBrief | undefined {
  const prompt = request.trim().toLowerCase();
  if (
    prompt.length > 2000 ||
    !/^(?:please\s+)?(?:make|create|generate|prepare|design|write|build|export|deliver|save|produce)\s/.test(
      prompt,
    )
  )
    return;
  if (
    /\b(?:or|around|roughly|approximately|about\s+\d+|between|not|don’t|don't|excluding|except|additional|extra)\b|["“”]|\d\s*[-–—]\s*\d/.test(
      prompt,
    )
  )
    return;
  const counts = Array.from(
    prompt.matchAll(
      /\b(?:(exactly|no more than|at most|up to)\s+)?([1-9]\d{0,2})(?:\s+|-)(slide|page|sheet)s?\b/g,
    ),
  );
  if (counts.length !== 1) return;
  const [match] = counts;
  const before = prompt.slice(0, match.index);
  const instruction = before.replace(/[\p{L}\p{N}_.-]+\.(?:pptx|pdf|xlsx)\b/gu, "");
  const after = prompt.slice(match.index + match[0].length);
  if (/^\s+(?:per|each|from|of|in (?:the|an?|their) (?:source|original))\b/.test(after)) return;
  if (
    /\b(?:as (?:an? )?(?:example|reference|template)|such as|based on (?:an? |the )?(?:source|original)|plus (?:an? |the )?(?:appendix|cover|title)|per (?:product|section|chapter|topic)|at least|minimum|at minimum|or more)\b/.test(
      prompt,
    )
  )
    return;
  if (
    before.length > 140 ||
    /[!?\n]|\.\s|\b(?:from|based|using|source|original|given|input|example|following|summariz\w*|of|into|extract|review|first|last|for|like|analy[sz]e|overview|summary|notes|links?|include|outline|compare|describing|existing)\b/.test(
      instruction,
    )
  )
    return;
  const unit = match[3] as ArtifactBrief["unit"];
  const kind = unit === "slide" ? "pptx" : unit === "page" ? "pdf" : "xlsx";
  const object =
    unit === "slide"
      ? /\b(?:deck|presentation|pptx)\b/
      : unit === "page"
        ? /\bpdf\b/
        : /\b(?:xlsx|workbook|spreadsheet)\b/;
  // "3-slide deck" is a deliverable. A passing mention of "3 slides" isn't.
  if (match[0].includes("-")) {
    const noun = after
      .split(/[.!?,\n]/, 1)[0]
      .trim()
      .split(/\s+/)
      .slice(0, 4)
      .join(" ");
    if (
      !object.test(noun) ||
      /\b(?:sample|example|reference|original|source|existing|previous|old)\b/.test(noun)
    )
      return;
  } else if (
    // "A deck with 3 slides" is a direct count. "A deck with 3 slides
    // on costs and more slides on risks" describes a subset.
    (!match[1] &&
      (!/\b(?:with|containing|in)\s+$/.test(before) || !/^\s*(?:$|[.!?])/.test(after))) ||
    !object.test(before) ||
    !/\b(?:with|in|to|at|has|containing|of|is|limited to)\s+$/.test(before)
  )
    return;
  const names = Array.from(prompt.matchAll(/[\p{L}\p{N}_.-]+\.(pptx|pdf|xlsx)\b/gu));
  if (names.length > 1 || (names[0] && names[0][1] !== kind)) return;
  return {
    kind,
    unit,
    count: Number(match[2]),
    maximum: !!match[1] && match[1] !== "exactly",
    filename: names[0]?.[0],
  };
}

export function checkArtifactBrief(
  brief: ArtifactBrief | undefined,
  file: string,
  kind: ArtifactReviewKind,
  observed: number | undefined,
): ArtifactFinding | undefined {
  if (
    !brief ||
    brief.kind !== kind ||
    !observed ||
    (brief.filename && path.basename(file).toLowerCase() !== brief.filename)
  )
    return;
  if (brief.maximum ? observed <= brief.count : observed === brief.count) return;
  const expected =
    (brief.maximum ? "Maximum " : "Requested ") +
    brief.count +
    " " +
    brief.unit +
    (brief.count === 1 ? "" : "s");
  return { code: "requestedCount", at: expected + " · Found " + observed };
}
