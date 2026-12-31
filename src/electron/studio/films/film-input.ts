/** What the window and the agents may hand to films, shots, cuts and notes. */
import { z } from "zod";
import { isShotCode, STUDIO_LIMITS, STUDIO_SHOT_STATUSES } from "../../../shared/studio";

/** Frame numbers have at most eight digits in file names. */
const MAX_FRAME = 99_999_999;
/** More than eleven hours at 24 frames per second. */
const MAX_SHOT_FRAMES = 1_000_000;

const id = z.string().min(1).max(200);
const relativePath = z.string().max(STUDIO_LIMITS.path);
const frame = z.number().int().min(0).max(MAX_FRAME);
export { filmInputSchema, idsSchema, parseInput } from "../projects/project-input";

const shotFields = z.object({
  id: id.optional(),
  filmId: id,
  code: z
    .string()
    .trim()
    .refine(
      isShotCode,
      "Use up to 24 letters, digits, dashes and underscores for the code of a shot.",
    ),
  title: z.string().trim().max(200),
  notes: z.string().trim().max(STUDIO_LIMITS.notes),
  frameStart: frame,
  frameEnd: frame,
  framesDir: relativePath,
  status: z.enum(STUDIO_SHOT_STATUSES),
  ownerSeatId: id.nullable(),
});

/** A whole shot, as it is stored. */
export const shotInputSchema = shotFields
  .refine((shot) => shot.frameEnd >= shot.frameStart, {
    message: "The last frame comes before the first one.",
  })
  .refine((shot) => shot.frameEnd - shot.frameStart < MAX_SHOT_FRAMES, {
    message: "This is too long for one shot.",
  });

/**
 * What comes in for a shot: a whole new one, or a change of one with only the fields that differ.
 * It is checked as a whole with `shotInputSchema` once it was put on top of what is stored.
 */
export const shotChangeSchema = shotFields.partial().extend({ filmId: id });

export const shotChangesSchema = z.array(shotChangeSchema).min(1).max(STUDIO_LIMITS.shotsPerFilm);

export const pictureInputSchema = z.object({
  shotId: id,
  frame,
  width: z.number().finite(),
});

export const cutPathsSchema = z.array(relativePath.min(1)).min(1).max(60);

export const cutLabelSchema = z
  .string()
  .trim()
  .max(200)
  .transform((label) => label.replace(/[\s\p{Cc}]+/gu, " ").trim());

export const cutStateSchema = z.enum(["new", "changes", "approved"]);

export const noteInputSchema = z.object({
  id: id.optional(),
  cutId: id,
  frame,
  body: z.string().trim().min(1, "Write the note first.").max(STUDIO_LIMITS.notes),
  done: z.boolean(),
});

/** As for shots: a new note, or only what changes in one. */
export const noteChangeSchema = noteInputSchema.partial();

/** `change` on top of `stored`. A field that is sent as undefined was left out. */
export function withChange(stored: object | undefined, change: object): object {
  const sent = Object.entries(change).filter(([, value]) => value !== undefined);
  return { ...stored, ...Object.fromEntries(sent) };
}
