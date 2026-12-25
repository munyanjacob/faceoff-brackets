import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// Exercises issue #107's comment removal end-to-end against the real,
// disposable database configured in `.env.local`: real rows, the real
// (unmocked) ownership check and query, and the real routes that serve
// comments and accept votes. Same live-database pattern as
// `../../route.integration.test.ts`.
//
// Only Supabase's token verification is stood in for: a known user's id is a
// valid token for that user, and anything else isn't. The real verification is
// covered in `src/lib/api/auth.test.ts`.
const validTokens = new Set<string>();

vi.mock("@/lib/api/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/auth")>();
  return {
    ...actual,
    getAuthenticatedUserId: vi.fn(async (request: Request) => {
      const token = request.headers.get("authorization")?.split(" ")[1];
      return token && validTokens.has(token) ? token : null;
    }),
  };
});

let cookieJar: Map<string, string>;

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      cookieJar.has(name) ? { name, value: cookieJar.get(name)! } : undefined,
  })),
}));

function fixDatabaseUrlFromEnvFile(): string | undefined {
  delete process.env.DATABASE_URL;
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // .env.local is gitignored and may not exist (e.g. CI) - fall through
    // with DATABASE_URL left unset, same as prisma7.config.ts.
  }
  return process.env.DATABASE_URL;
}

const hasLiveDatabase = Boolean(fixDatabaseUrlFromEnvFile());

describe.runIf(hasLiveDatabase)(
  "DELETE /api/brackets/{bracketId}/matchups/{matchupId}/comments/{commentId}, against the live database",
  () => {
    let prisma: Awaited<typeof import("@/lib/prisma")>["prisma"];
    let DELETE: typeof import("./route").DELETE;
    let getMatchup: typeof import("../../route").GET;
    let getResult: typeof import("../../result/route").GET;
    let castVote: typeof import("@/app/api/matchups/[matchupId]/votes/route").POST;
    let signAnonymousVoterId: typeof import(
      "@/app/brackets/[id]/voter-identity"
    ).signAnonymousVoterId;

    const creatorId = randomUUID();
    const otherCreatorId = randomUUID();
    const voterId = randomUUID();
    const profileIds = [creatorId, otherCreatorId, voterId];
    const bracketIds: string[] = [];

    beforeAll(async () => {
      ({ prisma } = await import("@/lib/prisma"));
      ({ DELETE } = await import("./route"));
      ({ GET: getMatchup } = await import("../../route"));
      ({ GET: getResult } = await import("../../result/route"));
      ({ POST: castVote } = await import(
        "@/app/api/matchups/[matchupId]/votes/route"
      ));
      ({ signAnonymousVoterId } = await import(
        "@/app/brackets/[id]/voter-identity"
      ));

      await prisma.profile.createMany({
        data: profileIds.map((id) => ({
          id,
          email: `remove-comment-e2e-${id}@example.test`,
        })),
      });
      profileIds.forEach((id) => validTokens.add(id));
    });

    beforeEach(() => {
      cookieJar = new Map();
    });

    afterAll(async () => {
      const inBrackets = { bracketId: { in: bracketIds } };
      await prisma.vote.deleteMany({ where: { matchup: { round: inBrackets } } });
      await prisma.matchup.deleteMany({ where: { round: inBrackets } });
      await prisma.round.deleteMany({ where: inBrackets });
      await prisma.bracketItem.deleteMany({ where: inBrackets });
      await prisma.bracket.deleteMany({ where: { id: { in: bracketIds } } });
      await prisma.profile.deleteMany({ where: { id: { in: profileIds } } });
      await prisma.$disconnect();
    });

    async function makeRound(owner = creatorId) {
      const bracket = await prisma.bracket.create({
        data: {
          creatorId: owner,
          title: "Remove comment E2E",
          visibility: "PUBLIC",
          votingRequirement: "ANONYMOUS_ALLOWED",
          defaultRoundDurationMinutes: 60,
          status: "ACTIVE",
          publishedAt: new Date(),
        },
      });
      bracketIds.push(bracket.id);
      const round = await prisma.round.create({
        data: {
          bracketId: bracket.id,
          roundNumber: 1,
          durationMinutes: 60,
          status: "ACTIVE",
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 60 * 60_000),
        },
      });
      return { bracketId: bracket.id, roundId: round.id };
    }

    async function makeMatchup({
      bracketId,
      roundId,
    }: {
      bracketId: string;
      roundId: string;
    }) {
      const makeItem = (title: string) =>
        prisma.bracketItem.create({ data: { bracketId, title } });
      const itemA = await makeItem("Item A");
      const itemB = await makeItem("Item B");
      const matchup = await prisma.matchup.create({
        data: {
          roundId,
          itemAId: itemA.id,
          itemBId: itemB.id,
          status: "ACTIVE",
        },
      });
      return { bracketId, matchupId: matchup.id, a: itemA.id, b: itemB.id };
    }

    type Target = { bracketId: string; matchupId: string };

    const authorization = (token?: string): HeadersInit =>
      token ? { authorization: `Bearer ${token}` } : {};

    function remove(
      { bracketId, matchupId }: Target,
      commentId: string,
      token?: string
    ) {
      return DELETE(
        new Request(
          `http://localhost/api/brackets/${bracketId}/matchups/${matchupId}/comments/${commentId}`,
          { method: "DELETE", headers: authorization(token) }
        ),
        { params: Promise.resolve({ bracketId, matchupId, commentId }) }
      );
    }

    async function read(get: typeof getMatchup, target: Target, token: string) {
      const response = await get(
        new Request("http://localhost/", { headers: authorization(token) }),
        { params: Promise.resolve(target) }
      );
      return response.json();
    }

    it("rejects everyone but the bracket's creator and leaves the comment as it was", async () => {
      const own = await makeRound();
      const matchup = await makeMatchup(own);
      const sibling = await makeMatchup(own);
      // The other creator has a bracket too, so owning *a* bracket isn't enough.
      const foreign = await makeMatchup(await makeRound(otherCreatorId));

      const anonymousVoterIdentifier = randomUUID();
      const secret = "TOP-SECRET-COMMENT";
      const byVoter = await prisma.vote.create({
        data: {
          matchupId: matchup.matchupId,
          itemId: matchup.a,
          userId: voterId,
          comment: secret,
        },
      });
      const byAnonymous = await prisma.vote.create({
        data: {
          matchupId: matchup.matchupId,
          itemId: matchup.b,
          anonymousVoterIdentifier,
          comment: secret,
        },
      });
      const inForeign = await prisma.vote.create({
        data: {
          matchupId: foreign.matchupId,
          itemId: foreign.a,
          userId: voterId,
          comment: secret,
        },
      });
      cookieJar.set("voter_id", signAnonymousVoterId(anonymousVoterIdentifier));

      const unauthorized = {
        code: "UNAUTHORIZED",
        message: "Sign in to continue.",
      };
      const noBracket = {
        code: "NOT_FOUND",
        message: "This bracket no longer exists.",
      };
      const noComment = {
        code: "NOT_FOUND",
        message: "This comment no longer exists.",
      };
      const cases: [string, Response, number, object][] = [
        ["no token", await remove(matchup, byVoter.id), 401, unauthorized],
        [
          "an invalid token",
          await remove(matchup, byVoter.id, "invalid"),
          401,
          unauthorized,
        ],
        [
          "only the anonymous cookie of the comment's author",
          await remove(matchup, byAnonymous.id),
          401,
          unauthorized,
        ],
        [
          "a bracket that doesn't exist",
          await remove(
            { bracketId: randomUUID(), matchupId: matchup.matchupId },
            byVoter.id,
            creatorId
          ),
          404,
          noBracket,
        ],
        [
          "the creator of another bracket",
          await remove(matchup, byVoter.id, otherCreatorId),
          404,
          noBracket,
        ],
        [
          "the comment's author",
          await remove(matchup, byVoter.id, voterId),
          404,
          noBracket,
        ],
        [
          "own bracket with another bracket's matchup and comment",
          await remove(
            { bracketId: matchup.bracketId, matchupId: foreign.matchupId },
            inForeign.id,
            creatorId
          ),
          404,
          noComment,
        ],
        [
          "own bracket and matchup with another bracket's comment",
          await remove(matchup, inForeign.id, creatorId),
          404,
          noComment,
        ],
        [
          "another matchup of the same bracket",
          await remove(sibling, byVoter.id, creatorId),
          404,
          noComment,
        ],
        [
          "a comment that doesn't exist",
          await remove(matchup, randomUUID(), creatorId),
          404,
          noComment,
        ],
      ];

      for (const [name, response, status, body] of cases) {
        expect(response.status, name).toBe(status);
        // The exact body, so neither the comment nor its author can be in it.
        expect(await response.json(), name).toEqual(body);
      }
      for (const vote of [byVoter, byAnonymous, inForeign]) {
        await expect(
          prisma.vote.findUnique({ where: { id: vote.id } })
        ).resolves.toEqual(vote);
      }
    });

    it.each(["ACTIVE", "TIE_BREAKER", "COMPLETED"] as const)(
      "removes one comment from a matchup that is %s and changes nothing else",
      async (status) => {
        const matchup = await makeMatchup(await makeRound());
        const { matchupId, a, b } = matchup;
        // The same voter commented in both phases, and the creator voted too.
        const original = await prisma.vote.create({
          data: { matchupId, itemId: a, userId: voterId, comment: "first" },
        });
        const revote = await prisma.vote.create({
          data: {
            matchupId,
            itemId: a,
            userId: voterId,
            comment: "second",
            phase: "TIE_BREAKER",
          },
        });
        await prisma.vote.createMany({
          data: (["ORIGINAL", "TIE_BREAKER"] as const).map((phase) => ({
            matchupId,
            itemId: b,
            userId: creatorId,
            phase,
          })),
        });
        await prisma.matchup.update({
          where: { id: matchupId },
          data: {
            status,
            tieBreakerEndsAt:
              status === "ACTIVE" ? null : new Date(Date.now() + 60_000),
            winnerItemId: status === "COMPLETED" ? a : null,
          },
        });
        const matchupBefore = await prisma.matchup.findUnique({
          where: { id: matchupId },
        });
        const get = status === "COMPLETED" ? getResult : getMatchup;
        const before = await read(get, matchup, creatorId);
        expect(before.comments).toHaveLength(2);

        // The second request finds the comment already removed.
        for (let attempt = 0; attempt < 2; attempt++) {
          const response = await remove(matchup, original.id, creatorId);
          expect(response.status).toBe(204);
          await expect(response.text()).resolves.toBe("");
        }

        await expect(
          prisma.vote.findUnique({ where: { id: original.id } })
        ).resolves.toEqual({ ...original, comment: null });
        await expect(
          prisma.vote.findUnique({ where: { id: revote.id } })
        ).resolves.toEqual(revote);
        await expect(prisma.vote.count({ where: { matchupId } })).resolves.toBe(
          4
        );
        await expect(
          prisma.matchup.findUnique({ where: { id: matchupId } })
        ).resolves.toEqual(matchupBefore);

        // Same vote counts, own vote and winner; only the comment is gone.
        await expect(read(get, matchup, creatorId)).resolves.toEqual({
          ...before,
          comments: before.comments.filter(
            (comment: { id: string }) => comment.id === revote.id
          ),
        });
      }
    );

    it("doesn't let the voter vote again or put a comment back", async () => {
      const matchup = await makeMatchup(await makeRound());
      const { matchupId, a, b } = matchup;
      const vote = await prisma.vote.create({
        data: { matchupId, itemId: a, userId: voterId, comment: "gone soon" },
      });
      expect((await remove(matchup, vote.id, creatorId)).status).toBe(204);

      const response = await castVote(
        new NextRequest(`http://localhost/api/matchups/${matchupId}/votes`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${voterId}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ itemId: b, comment: "back again" }),
        }),
        { params: Promise.resolve({ matchupId }) }
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        votedItemId: a,
        alreadyVoted: true,
      });
      await expect(
        prisma.vote.findMany({ where: { matchupId } })
      ).resolves.toEqual([{ ...vote, comment: null }]);
    });
  }
);
