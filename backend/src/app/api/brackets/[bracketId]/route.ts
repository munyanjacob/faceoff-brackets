import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthenticatedUserId, SignInCheckError } from "@/lib/api/auth";
import { preflightResponse, withCors } from "@/lib/api/cors";
import { errorResponse, withErrorHandling } from "@/lib/api/errors";
import { BRACKET_NOT_FOUND_MESSAGE } from "@/lib/api/messages";
import { toWireBracket } from "@/lib/api/wire-bracket";

// GET /brackets/{bracketId} (issue #51, docs/openapi.yaml's getBracket)
//
// Public - no authentication required (openapi.yaml's `security` lists
// `bearerAuth` as *optional* here: `[{bearerAuth: []}, {}]`). Looked up by
// `id` alone (never scoped to a caller's `creatorId`, unlike the
// creator-only endpoints in this same issue) - per spec: "private brackets
// are reachable by anyone with the id (link-based privacy per the product
// rules), the creator's identity is not otherwise checked here."
//
// `getAuthenticatedUserId` is still called - it just never gates the
// response the way it does on `/brackets/mine` or
// `/brackets/{bracketId}/items`. When it resolves to this bracket's own
// creator, `viewerIsOwner` is `true`; for every other caller (anonymous, or
// signed in as someone else), it's `false`. It's also `false` when Supabase
// can't check the sign-in, so that this public page keeps working (issue
// #125); the other endpoints that check a sign-in answer 500 then.
//
// `creator.displayName` is always included - it's already public
// information (the same `creatorName` the `/discover` endpoint exposes),
// not something that needs hiding from a non-owner.
//
// Never includes the raw item list (`BracketItem[]`) - openapi.yaml is
// explicit that's `GET /brackets/{bracketId}/items` (owner-only)'s job, not
// this endpoint's.

type RouteParams = { params: Promise<{ bracketId: string }> };

async function getViewerUserId(request: Request): Promise<string | null> {
  try {
    return await getAuthenticatedUserId(request);
  } catch (error) {
    if (!(error instanceof SignInCheckError)) throw error;
    console.error("[api] showing the bracket as to a visitor:", error);
    return null;
  }
}

export const GET = async (
  request: Request,
  { params }: RouteParams
): Promise<Response> => {
  const response = await withErrorHandling(async () => {
    const { bracketId } = await params;

    const bracket = await prisma.bracket.findUnique({
      where: { id: bracketId },
      include: { creator: { select: { displayName: true } } },
    });

    if (!bracket) {
      return errorResponse(404, "NOT_FOUND", BRACKET_NOT_FOUND_MESSAGE);
    }

    const viewerUserId = await getViewerUserId(request);
    const viewerIsOwner =
      viewerUserId !== null && viewerUserId === bracket.creatorId;

    // The DB column is nullable and a fresh bracket has never had an
    // override set (see round-duration.ts's comment); openapi.yaml
    // documents this field as always an object, never null, so normalize
    // via `toWireBracket` (issue #73) rather than leaking the raw column.
    return NextResponse.json({ ...toWireBracket(bracket), viewerIsOwner });
  })();

  return withCors(request, response);
};

export function OPTIONS(request: Request): Response {
  return preflightResponse(request);
}
