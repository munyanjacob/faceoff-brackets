import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Saves a bracket's round lengths or start time, or returns null and saves
 * nothing if the bracket is no longer a draft (issue #100). Shared by the
 * `round-duration` and `schedule` API routes and their Server Actions.
 *
 * The status check is part of the update, so it can't act on a status that is
 * about to change. If a publish holds the bracket's lock, Postgres waits for it
 * and then checks the status again. If this update comes first, the publish
 * waits and then reads the new timing (see `withLockedDraft` in
 * `./publish-core.ts`).
 *
 * Callers still check ownership, and refuse a published bracket before
 * validating the input.
 */
export async function saveDraftTiming(
  bracketId: string,
  data: Pick<
    Prisma.BracketUpdateManyMutationInput,
    "defaultRoundDurationMinutes" | "roundDurationOverrides" | "scheduledStartAt"
  >
) {
  const [saved] = await prisma.bracket.updateManyAndReturn({
    where: { id: bracketId, status: "DRAFT" },
    data,
  });
  return saved ?? null;
}
