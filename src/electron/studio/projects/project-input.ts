import { z } from "zod";
import { STUDIO_LIMITS, STUDIO_WORK_KINDS } from "../../../shared/studio";

const id = z.string().min(1).max(200);
const size = z.number().int().min(16).max(16_384);
const common = z.object({
  id: id.optional(),
  expectedUpdatedAt: z.number().int().nonnegative().optional(),
  workspaceId: id,
  name: z.string().trim().min(1, "Give the project a name.").max(STUDIO_LIMITS.name),
  brief: z.string().trim().max(STUDIO_LIMITS.brief),
  folder: z.string().max(STUDIO_LIMITS.path),
});

export const workInput = common.extend({ kind: z.enum(STUDIO_WORK_KINDS) }).strict();
export const filmInputSchema = common.extend({
  fps: z.number().min(1).max(240),
  width: size,
  height: size,
});
export const idsSchema = z.array(id).max(STUDIO_LIMITS.shotsPerFilm);

/** Checks a value and says in one sentence what is wrong with it. */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue.path.filter((part) => typeof part === "string").join(".");
  throw new Error(field ? `${field}: ${issue.message}` : issue.message);
}
