import { z } from "zod";
import { MAX_PHONE_TEXT, PHONE_BUTTONS, PHONE_KEYS, PHONE_SIDE } from "./phone-screen";

// Apart from phone-screen.ts, so that the preload script and the window don't load zod for it.

/** A simulator's UDID, an Android serial number or an emulator's name, with its kind in front. */
export const PhoneDeviceIdSchema = z
  .string()
  .max(160)
  .regex(/^(?:simulator|phone|emulator):[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const viewId = z.string().uuid();
const side = z.number().int().min(PHONE_SIDE.min).max(PHONE_SIDE.max);
const unit = z.number().min(0).max(1);

export const OpenPhoneSchema = z
  .object({ viewId, deviceId: PhoneDeviceIdSchema, start: z.boolean(), side })
  .strict();
export const PhoneViewSchema = z.object({ viewId }).strict();
export const ShowPhoneSchema = z
  .object({ viewId, visible: z.boolean(), side: side.optional() })
  .strict();
export const DrawnPhoneFrameSchema = z
  .object({ viewId, frameId: z.number().int().nonnegative(), failed: z.boolean().optional() })
  .strict();

export const PhoneInputSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("touch"),
      phase: z.enum(["down", "move", "up"]),
      points: z
        .array(z.tuple([unit, unit]))
        .min(1)
        .max(2),
    })
    .strict(),
  z.object({ kind: z.literal("text"), text: z.string().min(1).max(MAX_PHONE_TEXT) }).strict(),
  z.object({ kind: z.literal("key"), key: z.enum(PHONE_KEYS) }).strict(),
  z.object({ kind: z.literal("button"), button: z.enum(PHONE_BUTTONS) }).strict(),
]);
export const PhoneInputRequestSchema = z.object({ viewId, input: PhoneInputSchema }).strict();
