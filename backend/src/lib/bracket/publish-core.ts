import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { buildRoundOnePlan } from "@/lib/bracket/build-round-one";
import { inBracketTurn } from "@/lib/bracket/change-line";
import { parseStoredRoundDurationOverrides } from "@/app/dashboard/brackets/[id]/edit/round-duration";

/**
 * The "Publish" business rules (issue #16, extended by #18/#54) shared
 * between `../../app/dashboard/brackets/[id]/edit/publish-actions.ts`'s
 * `publishBracket` Server Action and `../../app/api/brackets/[bracketId]/
 * publish/route.ts`'s REST route handler (issue #77) - previously the
 * ownership/DRAFT/item-count/transaction logic was re-derived in both.
 *
 * Takes the already ownership-looked-up `Bracket` row - each entry point
 * still owns its own auth/ownership lookup (the Server Action's
 * `notFound()`-throwing local `requireOwnedBracket`, sharing that pattern
 * with its sibling Server Action files by design; the REST route's shared
 * `@/lib/api/require-owned-bracket`, issue #72) since those genuinely
 * differ in identity source and control flow (thrown navigation vs. a
 * returned `Response`) per spec §6/§4.9 - not a business rule this module
 * needs to own.
 */

/** The row shape `publishBracketCore` needs - inferred from
 * `prisma.bracket.findFirst`'s own return type (no `select`/`include`),
 * the same pattern `@/lib/api/require-owned-bracket`'s `OwnedBracket` uses,
 * so this can never drift from what either entry point's ownership lookup
 * actually returns. */
export type PublishableBracket = NonNullable<
  Awaited<ReturnType<typeof prisma.bracket.findFirst>>
>;

export const MINIMUM_ITEM_COUNT = 2;

export const NOT_ENOUGH_ITEMS_ERROR =
  "Add at least 2 items before publishing this bracket.";

export type PublishBracketOutcome =
  | { kind: "notDraft" }
  | { kind: "tooFewItems" }
  | { kind: "published"; bracket: PublishableBracket };

/**
 * Runs `run` in a transaction that holds the bracket's row lock, or returns
 * `notDraft` if the bracket is no longer a draft once the lock is held (issue
 * #99). Publishing and every contender change go through this, so they wait
 * for each other instead of acting on a status that is about to change.
 *
 * On this server, all but two of them wait in `./change-line.ts`, before asking
 * for a database connection. The lock is for those two and for changes on other
 * servers. Throws if the line is full or the wait too long (issue #124).
 *
 * Read anything the change depends on through `tx`, inside `run`: each
 * statement then sees what the previous lock holder committed. Keep `run`
 * short, with no uploads or other network calls. The lock ends with the
 * transaction, as Supabase's transaction pooler requires.
 */
export async function withLockedDraft<T>(
  bracketId: string,
  run: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T | { kind: "notDraft" }> {
  return inBracketTurn(bracketId, () =>
    prisma.$transaction(
      async (tx) => {
        const [locked] = await tx.$queryRaw<{ status: string }[]>`
          SELECT status::text AS status FROM public.brackets
          WHERE id = ${bracketId} FOR UPDATE`;
        if (locked?.status !== "DRAFT") {
          return { kind: "notDraft" as const };
        }
        return run(tx);
      },
      // Longer than Prisma's defaults (2s and 5s), because the time spent
      // waiting for a connection or for the lock counts too.
      { maxWait: 10_000, timeout: 15_000 }
    )
  );
}

/**
 * Flips `bracket.status` from `DRAFT` to `ACTIVE` (an immediate start) or
 * `SCHEDULED` (a future `scheduledStartAt` was chosen), stamps
 * `publishedAt`, and creates round 1's `Round`+`Matchup` rows from the
 * bracket's current items, all inside one transaction - so a bracket can
 * never be left `ACTIVE`/`SCHEDULED` with no `Round` row if something fails
 * partway.
 *
 * The status, timing and items are read after taking the bracket's lock. The
 * row passed in only serves to refuse an already published bracket early.
 *
 * `bracket.status !== "DRAFT"` is a distinct, non-404/non-throw case, and
 * doubles as "no unpublish": since publishing is the only thing that ever
 * moves a bracket off `DRAFT`, calling this again (a stale tab, a direct
 * re-request, a double click) can only ever find a non-DRAFT bracket.
 *
 * Publishing with fewer than `MINIMUM_ITEM_COUNT` items is blocked here
 * too (not just by hiding the button in the UI) - this also guarantees
 * `buildRoundOnePlan`/`generateFirstRound` (#17) are never called with too
 * few items.
 *
 * Items feeding `generateFirstRound` are fetched in the exact same order
 * the edit page's preview reads them - `orderBy: { createdAt: "asc" }` -
 * so publish can never produce different pairings than whatever the
 * preview last showed for this item list.
 */
export async function publishBracketCore(
  bracket: PublishableBracket
): Promise<PublishBracketOutcome> {
  if (bracket.status !== "DRAFT") {
    return { kind: "notDraft" };
  }

  return withLockedDraft(bracket.id, async (tx) => {
    const draft = await tx.bracket.findUniqueOrThrow({
      where: { id: bracket.id },
    });
    const items = await tx.bracketItem.findMany({
      where: { bracketId: bracket.id },
      orderBy: { createdAt: "asc" },
    });

    if (items.length < MINIMUM_ITEM_COUNT) {
      return { kind: "tooFewItems" };
    }

    const status = draft.scheduledStartAt ? "SCHEDULED" : "ACTIVE";
    const publishedAt = new Date();
    const overrides = parseStoredRoundDurationOverrides(
      draft.roundDurationOverrides
    );

    const roundPlan = buildRoundOnePlan(items, {
      durationMinutes: overrides[1] ?? draft.defaultRoundDurationMinutes,
      immediateStart: status === "ACTIVE",
      now: publishedAt,
    });

    const updated = await tx.bracket.update({
      where: { id: bracket.id },
      data: { status, publishedAt },
    });

    await tx.round.create({
      data: {
        bracketId: bracket.id,
        roundNumber: roundPlan.roundNumber,
        durationMinutes: roundPlan.durationMinutes,
        status: roundPlan.status,
        startsAt: roundPlan.startsAt,
        endsAt: roundPlan.endsAt,
        matchups: {
          create: roundPlan.matchups.map((matchup) => ({
            itemAId: matchup.itemAId,
            itemBId: matchup.itemBId,
            winnerItemId: matchup.winnerItemId,
            status: matchup.status,
          })),
        },
      },
    });

    return { kind: "published", bracket: updated };
  });
}
