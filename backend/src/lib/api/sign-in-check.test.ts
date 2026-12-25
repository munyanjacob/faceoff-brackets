import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Issue #125: what the API answers when Supabase can't check a sign-in. The
// real route handlers and the real Supabase client run here; only the
// network (`fetch`), the database and the cookie jar are replaced.
const fetchMock = vi.fn();
const matchupFindUnique = vi.fn();
const matchupFindFirst = vi.fn();
const bracketFindUnique = vi.fn();
const bracketFindMany = vi.fn();
const voteCreate = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    matchup: { findUnique: matchupFindUnique, findFirst: matchupFindFirst },
    bracket: { findUnique: bracketFindUnique, findMany: bracketFindMany },
    vote: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      create: voteCreate,
    },
  },
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: () => undefined })),
}));

const { POST: castVote } = await import(
  "@/app/api/matchups/[matchupId]/votes/route"
);
const { GET: getMatchup } = await import(
  "@/app/api/brackets/[bracketId]/matchups/[matchupId]/route"
);
const { GET: getBracket } = await import(
  "@/app/api/brackets/[bracketId]/route"
);
const { GET: getMyBrackets } = await import("@/app/api/brackets/mine/route");

const TOKEN = "secret-token";
const UNEXPECTED = {
  code: "UNEXPECTED",
  message: "Something went wrong. Please try again.",
};

type Answer = () => Promise<Response>;

function json(status: number, body: unknown): Answer {
  return async () => Response.json(body, { status });
}

const FAILED_CHECKS: [string, Answer][] = [
  [
    "can't be reached",
    async () => {
      throw new TypeError(`fetch failed for Bearer ${TOKEN}`);
    },
  ],
  ["answers 500", json(500, { msg: `Failed for ${TOKEN}` })],
  ["answers 505", json(505, { msg: "Not supported" })],
  ["answers 408", json(408, { msg: "Timed out" })],
  ["answers 409", json(409, { error_code: "conflict" })],
  [
    "answers 409 with a web page",
    async () => new Response("<html>", { status: 409 }),
  ],
  ["answers 429", json(429, { error_code: "over_request_rate_limit" })],
  [
    "answers 403 with a web page",
    async () => new Response("<html>", { status: 403 }),
  ],
  ["answers 200 with a web page", async () => new Response("<html>")],
  ["answers 200 without a user", json(200, {})],
  ["answers 200 with null", json(200, null)],
];

const REJECTIONS: [string, Answer][] = [
  ["the token has expired", json(403, { error_code: "bad_jwt" })],
  ["the session has ended", json(403, { error_code: "session_not_found" })],
  ["a plain 401", json(401, { msg: "Unauthorized" })],
];

const accepted = json(200, { id: "creator-1", aud: "authenticated" });

function init(signedIn: boolean) {
  return signedIn ? { headers: { authorization: `Bearer ${TOKEN}` } } : {};
}

function vote(signedIn = true) {
  return castVote(
    new NextRequest("http://localhost/api/matchups/matchup-1/votes", {
      ...init(signedIn),
      method: "POST",
      body: JSON.stringify({ itemId: "item-a" }),
    }),
    { params: Promise.resolve({ matchupId: "matchup-1" }) }
  );
}

function openMatchup(signedIn = true) {
  return getMatchup(new Request("http://localhost/api/x", init(signedIn)), {
    params: Promise.resolve({
      bracketId: "bracket-1",
      matchupId: "matchup-1",
    }),
  });
}

function openBracket(signedIn = true) {
  return getBracket(new Request("http://localhost/api/x", init(signedIn)), {
    params: Promise.resolve({ bracketId: "bracket-1" }),
  });
}

function openDashboard() {
  return getMyBrackets(
    new Request("http://localhost/api/brackets/mine", init(true))
  );
}

function useBracket(
  votingRequirement: "ANONYMOUS_ALLOWED" | "ACCOUNT_REQUIRED"
) {
  const bracket = {
    id: "bracket-1",
    creatorId: "creator-1",
    title: "Best fruit",
    status: "ACTIVE",
    votingRequirement,
    creator: { displayName: "Sam" },
  };
  const matchup = {
    id: "matchup-1",
    itemAId: "item-a",
    itemBId: "item-b",
    itemA: { id: "item-a", title: "Apple" },
    itemB: { id: "item-b", title: "Banana" },
    status: "ACTIVE",
    tieBreakerEndsAt: null,
    round: {
      id: "round-1",
      status: "ACTIVE",
      endsAt: null,
      bracketId: "bracket-1",
      bracket,
    },
  };
  bracketFindUnique.mockResolvedValue(bracket);
  matchupFindUnique.mockResolvedValue(matchup);
  matchupFindFirst.mockResolvedValue(matchup);
}

describe("checking a sign-in with Supabase (issue #125)", () => {
  const log = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(log);
    log.mockReset();
    fetchMock.mockReset();
    bracketFindMany.mockReset().mockResolvedValue([]);
    voteCreate
      .mockReset()
      .mockResolvedValue({ id: "vote-1", itemId: "item-a" });
    useBracket("ANONYMOUS_ALLOWED");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function expectFailureLoggedWithoutToken() {
    expect(log).toHaveBeenCalledOnce();
    const error = log.mock.calls[0][1] as Error;
    expect(error.name).toBe("SignInCheckError");
    expect(error.cause).toBeUndefined();
    expect(`${error.stack} ${JSON.stringify(error)}`).not.toContain(TOKEN);
  }

  describe.each(FAILED_CHECKS)("Supabase %s", (_case, answer) => {
    beforeEach(() => {
      fetchMock.mockImplementation(answer);
    });

    it.each(["ANONYMOUS_ALLOWED", "ACCOUNT_REQUIRED"] as const)(
      "answers a vote with 500 and stores nothing (%s)",
      async (votingRequirement) => {
        useBracket(votingRequirement);

        const response = await vote();

        expect(response.status).toBe(500);
        await expect(response.json()).resolves.toEqual(UNEXPECTED);
        expect(response.headers.get("set-cookie")).toBeNull();
        expect(voteCreate).not.toHaveBeenCalled();
        expectFailureLoggedWithoutToken();
      }
    );

    it("answers 500 when opening a matchup", async () => {
      const response = await openMatchup();

      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual(UNEXPECTED);
      expectFailureLoggedWithoutToken();
    });

    it("answers 500 where a sign-in is required", async () => {
      const response = await openDashboard();

      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual(UNEXPECTED);
      expect(bracketFindMany).not.toHaveBeenCalled();
      expectFailureLoggedWithoutToken();
    });

    it("still shows a bracket, as to a visitor", async () => {
      const response = await openBracket();

      expect(response.status).toBe(200);
      expect((await response.json()).viewerIsOwner).toBe(false);
      expectFailureLoggedWithoutToken();
    });

    it("answers requests without a sign-in as usual", async () => {
      expect((await vote(false)).status).toBe(200);
      expect(voteCreate.mock.calls[0][0].data.userId).toBeNull();
      expect((await openMatchup(false)).status).toBe(200);
      expect((await openBracket(false)).status).toBe(200);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
    });
  });

  it.each(REJECTIONS)(
    "counts the sender as signed out when Supabase rejects the sign-in: %s",
    async (_case, answer) => {
      fetchMock.mockImplementation(answer);

      const anonymousVote = await vote();
      expect(anonymousVote.status).toBe(200);
      expect(anonymousVote.headers.get("set-cookie")).toContain("voter_id=");
      expect(voteCreate.mock.calls[0][0].data.userId).toBeNull();

      expect((await openMatchup()).status).toBe(200);
      expect((await openDashboard()).status).toBe(401);
      const bracket = await openBracket();
      expect(bracket.status).toBe(200);
      expect((await bracket.json()).viewerIsOwner).toBe(false);

      useBracket("ACCOUNT_REQUIRED");
      const refusedVote = await vote();
      expect(refusedVote.status).toBe(401);
      expect((await refusedVote.json()).code).toBe("SIGN_IN_REQUIRED");
      expect(voteCreate).toHaveBeenCalledOnce();
      expect(log).not.toHaveBeenCalled();
    }
  );

  it("stores a repeated vote once, for the account, when the check works again", async () => {
    fetchMock.mockImplementationOnce(json(500, { msg: "Down" }));
    fetchMock.mockImplementation(accepted);

    expect((await vote()).status).toBe(500);
    const response = await vote();

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(voteCreate).toHaveBeenCalledOnce();
    expect(voteCreate.mock.calls[0][0].data).toMatchObject({
      userId: "creator-1",
      anonymousVoterIdentifier: null,
    });
  });

  it("accepts a valid sign-in", async () => {
    fetchMock.mockImplementation(accepted);

    expect((await openMatchup()).status).toBe(200);
    expect((await openDashboard()).status).toBe(200);
    expect((await (await openBracket()).json()).viewerIsOwner).toBe(true);
  });
});
