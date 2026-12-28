import { z } from "zod";
import { runProgress, watchMember, digest } from "../../shared/device-run";

export const record = runProgress.extend({
  runId: z.string().uuid(),
  expires: z.number(),
  // Local profile envelope for offline recovery. Never include it in a checkpoint.
  localRecovery: z.string().length(344).optional(),
  sync: z.boolean(),
  failover: z.literal(true).optional(),
  chunked: z.literal(true).optional(),
  folders: z.literal(true).optional(),
  incremental: z.literal(true).optional(),
  migrate: z.boolean(),
  members: z
    .array(
      watchMember.omit({ prompt: true }).extend({
        hostKey: digest.optional(),
        promptHash: digest,
        protected: z.boolean().optional(),
        retired: z.boolean().optional(),
        sealed: z.string().optional(),
        missingSince: z.number().optional(),
        known: z.array(digest).max(256),
        archives: z
          .array(
            z.object({
              key: digest,
              nameHash: digest,
              through: z.number().int().nonnegative(),
              saved: z.boolean(),
              waiting: z.array(z.number().int().min(0).max(11)).max(11),
            }),
          )
          .max(256)
          .optional(),
        // Last published root per hashed name and recipient. Peers can be
        // several versions apart when a device comes back online.
        bases: z
          .array(z.object({ key: digest, hashes: z.array(digest.nullable()).max(12) }))
          .max(256)
          .optional(),
        taskId: z.string().uuid().optional(),
      }),
    )
    .min(2)
    .max(12),
});
export type Run = z.infer<typeof record>;
