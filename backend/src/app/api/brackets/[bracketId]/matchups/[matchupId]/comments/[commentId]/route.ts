import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireOwnedBracket } from "@/lib/api/require-owned-bracket";
import { preflightResponse, withCors } from "@/lib/api/cors";
import { errorResponse, withErrorHandling } from "@/lib/api/errors";
import { COMMENT_NOT_FOUND_MESSAGE } from "@/lib/api/messages";

// DELETE /api/brackets/[bracketId]/matchups/[matchupId]/comments/[commentId]
// (issue #107; docs/openapi.yaml's `removeMatchupComment` operation).
//
// Lets a bracket's creator remove a voter's comment, whatever the matchup's
// status. A comment is a column of its `Vote` row, and `commentId` is that
// row's id: only the column is cleared, because deleting the row would remove
// the vote itself. The removal is permanent.

type RouteParams = {
  params: Promise<{ bracketId: string; matchupId: string; commentId: string }>;
};

export const DELETE = async (
  request: Request,
  { params }: RouteParams
): Promise<Response> => {
  const response = await withErrorHandling(async () => {
    const { bracketId, matchupId, commentId } = await params;

    const lookup = await requireOwnedBracket(request, bracketId);
    if (!lookup.ok) {
      return lookup.response;
    }

    // All three ids are matched in one query, so owning one bracket never
    // reaches a comment in another. A comment that was already removed matches
    // too: with a 404, the page couldn't tell that case from a bracket the
    // caller doesn't own.
    const { count } = await prisma.vote.updateMany({
      where: { id: commentId, matchupId, matchup: { round: { bracketId } } },
      data: { comment: null },
    });
    if (count === 0) {
      return errorResponse(404, "NOT_FOUND", COMMENT_NOT_FOUND_MESSAGE);
    }

    return new NextResponse(null, { status: 204 });
  })();

  return withCors(request, response);
};

export function OPTIONS(request: Request): Response {
  return preflightResponse(request);
}
