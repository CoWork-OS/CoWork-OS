/**
 * The file changes an approval covers, so the card can draw them line by line. Everything here is
 * presentation: what is approved stays in the request's own details.
 */
import { MAX_APPROVAL_PREVIEW_LENGTH } from "../../shared/approval-draft-presentation";
import type { RequestUserInputFileChange, RequestUserInputPreview } from "../../shared/types";

const isText = (value: unknown): value is string => typeof value === "string";

/**
 * The changes a tool supplied, or undefined when any of them is unreadable, changes nothing or
 * does not fit: the card then shows the plain text, which says what it leaves out.
 */
export function readFileChanges(value: unknown): RequestUserInputFileChange[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const changes: RequestUserInputFileChange[] = [];
  let length = 0;
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return undefined;
    const { path, target, before, after, everyMatch } = item as Record<string, unknown>;
    if (!isText(path) || !path.trim() || !isText(target) || !isText(after)) return undefined;
    if (before !== undefined && !isText(before)) return undefined;
    if (before === after) return undefined;
    length += path.length + target.length + (before?.length ?? 0) + after.length;
    changes.push({
      path,
      target,
      ...(before ? { before } : {}),
      after,
      ...(everyMatch === true ? { everyMatch } : {}),
    });
  }
  return length <= MAX_APPROVAL_PREVIEW_LENGTH ? changes : undefined;
}

/** The change of CoWork OS's own file tools, read from the call the person is asked about. */
export function ownFileChangePreview(
  details: Record<string, unknown> | undefined,
): RequestUserInputPreview | undefined {
  const params = details?.params;
  if (!params || typeof params !== "object" || Array.isArray(params)) return undefined;
  const input = params as Record<string, unknown>;
  const write = details?.tool === "write_file";
  if (!write && details?.tool !== "edit_file") return undefined;
  const target = write ? input.path : input.file_path;
  const before = write ? undefined : input.old_string;
  const after = write ? input.content : input.new_string;
  if (!isText(target) || !target.trim() || !isText(after)) return undefined;
  if (!write && !isText(before)) return undefined;
  const everyMatch = input.replace_all === true;
  const whole = write
    ? `${target}\n\n${after}`
    : `${target}\n\n${everyMatch ? "Replace every match\n\n" : ""}${markLines(before, "-")}\n${markLines(after, "+")}`;
  const omittedChars = Math.max(0, whole.length - MAX_APPROVAL_PREVIEW_LENGTH);
  const changes = readFileChanges([
    { path: target, target, ...(write ? {} : { before }), after, everyMatch },
  ]);
  return {
    label: write ? "New content" : "Change",
    text: omittedChars > 0 ? whole.slice(0, MAX_APPROVAL_PREVIEW_LENGTH) : whole,
    ...(omittedChars > 0 ? { omittedChars } : {}),
    ...(changes ? { changes } : {}),
  };
}

/** Every line with its sign, for the places that show a change as plain text. */
export const markLines = (value: unknown, mark: "-" | "+"): string =>
  (isText(value) ? value : "")
    .split("\n")
    .map((line) => `${mark} ${line}`)
    .join("\n");
