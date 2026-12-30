/**
 * What agents may put into a Studio tool. Models of many makers call these tools, and some write
 * a number as text or a list as "light, opus"; where the meaning is clear it is accepted.
 */
import { z } from "zod";
import { STUDIO_LIMITS, isStudioItemCode, type StudioShot } from "../../../shared/studio";
import type { StudioToolName } from "../tools";

/** Use identical matching before and after a server copy, including mixed-case codes. */
export function findShot(shots: StudioShot[], code: string): StudioShot | undefined {
  const wanted = code.trim().replace(/^shot:/i, "");
  return (
    shots.find((shot) => shot.code === wanted) ??
    shots.find((shot) => shot.code.toLowerCase() === wanted.toLowerCase())
  );
}

const wholeNumber = (min: number, max: number) =>
  z
    .union([
      z.number(),
      z.string().trim().regex(/^\d+$/, "must be a whole number").transform(Number),
    ])
    .pipe(z.number().int().min(min).max(max));
const decimal = (min: number, max: number) =>
  z
    .union([
      z.number(),
      z
        .string()
        .trim()
        .regex(/^\d+(\.\d+)?$/, "must be a number")
        .transform(Number),
    ])
    .pipe(z.number().min(min).max(max));
/** A time outside the range is moved into it: the agent wants to wait, not to argue. */
const clamped = (min: number, max: number) =>
  z
    .union([
      z.number(),
      z
        .string()
        .trim()
        .regex(/^\d+(\.\d+)?$/, "must be a number")
        .transform(Number),
    ])
    .transform((value) => Math.min(max, Math.max(min, Math.round(value))));
const yesNo = z.union([
  z.boolean(),
  z.enum(["true", "false"]).transform((value) => value === "true"),
]);
const list = (split: RegExp) => (value: unknown) =>
  typeof value === "string" ? value.split(split).filter(Boolean) : value;

const required = (max: number) => z.string().trim().min(1, "must not be empty").max(max);
const shot = z.string().trim().max(40);
const filePath = required(STUDIO_LIMITS.path);
const frame = wholeNumber(0, 9_999_999);

export const STUDIO_TOOL_INPUTS = {
  studio_status: z
    .object({
      item: required(32).refine(isStudioItemCode).optional(),
      output: z.string().uuid().optional(),
    })
    .refine((value) => !value.item || !value.output, "choose one item or file ID"),
  studio_inbox: z.object({}),
  studio_send: z.object({
    to: z.preprocess(
      list(/[\s,]+/),
      z.array(z.string().trim().max(60)).min(1, "name at least one agent, or director").max(40),
    ),
    body: z
      .string()
      .trim()
      .min(1, "must not be empty")
      .max(
        STUDIO_LIMITS.message,
        `is longer than ${STUDIO_LIMITS.message} characters; put the details into a file and name the file`,
      ),
    shot: shot.optional(),
  }),
  studio_wait: z.object({ seconds: clamped(5, STUDIO_LIMITS.waitSeconds) }),
  studio_claim: z.object({
    target: required(STUDIO_LIMITS.path + 10),
    note: z.string().trim().max(300).default(""),
    minutes: clamped(5, STUDIO_LIMITS.claimMinutes).default(60),
  }),
  studio_release: z.object({ target: required(STUDIO_LIMITS.path + 10) }),
  studio_item_update: z
    .object({
      code: required(32).refine(isStudioItemCode, "use a short lowercase code"),
      revision: wholeNumber(1, Number.MAX_SAFE_INTEGER).optional(),
      title: required(200).optional(),
      notes: z.string().trim().max(STUDIO_LIMITS.notes).optional(),
      status: z.enum(["todo", "working", "review"]).optional(),
    })
    .strict(),
  studio_shot_update: z.object({
    shot: required(40),
    title: z.string().trim().max(200).optional(),
    notes: z.string().trim().max(STUDIO_LIMITS.notes).optional(),
    first_frame: frame.optional(),
    last_frame: frame.optional(),
    frames_dir: z.string().trim().max(STUDIO_LIMITS.path).optional(),
    // `approved` is read here only to answer it in plain words.
    status: z.enum(["todo", "working", "review", "approved"]).optional(),
    mine: yesNo.optional(),
  }),
  studio_submit: z
    .object({
      path: filePath,
      label: required(200),
      item: required(32).refine(isStudioItemCode).optional(),
      revision: wholeNumber(1, Number.MAX_SAFE_INTEGER).optional(),
      shot: shot.optional(),
      note: z.string().trim().max(STUDIO_LIMITS.notes).default(""),
    })
    .refine(
      (value) => value.revision === undefined || value.item !== undefined,
      "A revision needs a work item code",
    ),
  studio_job_start: z.object({
    machine: required(200),
    name: required(STUDIO_LIMITS.name),
    command: required(STUDIO_LIMITS.command),
    upload: z.preprocess(list(/\n/), z.array(filePath).max(200)).default([]),
    send_code: yesNo.optional(),
    gpus: z.preprocess(list(/[\s,]+/), z.array(wholeNumber(0, 63)).max(64)).default([]),
    shot: shot.optional(),
    frames_dir: z.string().trim().max(STUDIO_LIMITS.path).optional(),
    first_frame: frame.optional(),
    last_frame: frame.optional(),
    hours: decimal(0.1, STUDIO_LIMITS.jobHours).default(8),
  }),
  studio_job_status: z.object({ job: z.string().trim().max(200).optional() }),
  studio_job_stop: z.object({ job: required(200) }),
} satisfies Record<StudioToolName, z.ZodType>;

export type StudioToolInput<Name extends StudioToolName> = z.output<
  (typeof STUDIO_TOOL_INPUTS)[Name]
>;

/** An optional field some models fill with null means that it was left out. */
function withoutNulls(input: unknown): unknown {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) return input;
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null));
}

export function readToolInput<Name extends StudioToolName>(
  tool: Name,
  input: unknown,
): { value: StudioToolInput<Name> } | { problem: string } {
  const read = STUDIO_TOOL_INPUTS[tool].safeParse(withoutNulls(input));
  if (read.success) return { value: read.data as StudioToolInput<Name> };
  const problems = read.error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`);
  return { problem: `${tool} was not run. ${problems.join("; ")}.` };
}
