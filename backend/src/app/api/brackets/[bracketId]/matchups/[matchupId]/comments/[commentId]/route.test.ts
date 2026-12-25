import { beforeEach, describe, expect, it, vi } from "vitest";

// Unit-level: `@/lib/api/auth` and `@/lib/prisma` are mocked so this suite can
// assert on the route's own orchestration, and that a rejected caller never
// reaches the write. Behaviour against real rows is covered in
// `./route.integration.test.ts`.
const getAuthenticatedUserId = vi.fn();
const bracketFindFirst = vi.fn();
const voteUpdateMany = vi.fn();

vi.mock("@/lib/api/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/auth")>();
  return { ...actual, getAuthenticatedUserId };
});
vi.mock("@/lib/prisma", () => ({
  prisma: {
    bracket: { findFirst: bracketFindFirst },
    // No `delete`/`deleteMany`: removing a comment must never remove a vote.
    vote: { updateMany: voteUpdateMany },
  },
}));

const { DELETE, OPTIONS } = await import("./route");

const ALLOWED_ORIGIN = process.env.FRONTEND_ORIGIN ?? "https://app.example.com";
const ROUTE_URL =
  "http://localhost/api/brackets/bracket-1/matchups/matchup-1/comments/vote-1";

function remove() {
  return DELETE(
    new Request(ROUTE_URL, {
      method: "DELETE",
      headers: { origin: ALLOWED_ORIGIN },
    }),
    {
      params: Promise.resolve({
        bracketId: "bracket-1",
        matchupId: "matchup-1",
        commentId: "vote-1",
      }),
    }
  );
}

describe("DELETE /api/brackets/{bracketId}/matchups/{matchupId}/comments/{commentId}", () => {
  beforeEach(() => {
    getAuthenticatedUserId.mockReset().mockResolvedValue("creator-1");
    bracketFindFirst
      .mockReset()
      .mockResolvedValue({ id: "bracket-1", creatorId: "creator-1" });
    voteUpdateMany.mockReset().mockResolvedValue({ count: 1 });
  });

  it("returns 401 without a valid bearer token, before any lookup", async () => {
    getAuthenticatedUserId.mockResolvedValue(null);

    const response = await remove();

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      code: "UNAUTHORIZED",
      message: "Sign in to continue.",
    });
    expect(bracketFindFirst).not.toHaveBeenCalled();
    expect(voteUpdateMany).not.toHaveBeenCalled();
  });

  it("returns the same 404 as for a missing bracket to a caller who doesn't own it, without writing", async () => {
    bracketFindFirst.mockResolvedValue(null);

    const response = await remove();

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      code: "NOT_FOUND",
      message: "This bracket no longer exists.",
    });
    expect(bracketFindFirst).toHaveBeenCalledWith({
      where: { id: "bracket-1", creatorId: "creator-1" },
    });
    expect(voteUpdateMany).not.toHaveBeenCalled();
  });

  it("clears only the comment, matching the comment, matchup and bracket ids together", async () => {
    const response = await remove();

    expect(response.status).toBe(204);
    await expect(response.text()).resolves.toBe("");
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      ALLOWED_ORIGIN
    );
    expect(voteUpdateMany).toHaveBeenCalledTimes(1);
    expect(voteUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "vote-1",
        matchupId: "matchup-1",
        matchup: { round: { bracketId: "bracket-1" } },
      },
      data: { comment: null },
    });
  });

  it("returns 404 when no comment matches all three ids", async () => {
    voteUpdateMany.mockResolvedValue({ count: 0 });

    const response = await remove();

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      code: "NOT_FOUND",
      message: "This comment no longer exists.",
    });
  });

  it("returns the generic 500, with CORS headers, when the database fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    voteUpdateMany.mockRejectedValue(new Error("connection lost"));

    const response = await remove();

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      code: "UNEXPECTED",
      message: "Something went wrong. Please try again.",
    });
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      ALLOWED_ORIGIN
    );
    consoleError.mockRestore();
  });

  it("answers the preflight request and allows DELETE", () => {
    const response = OPTIONS(
      new Request(ROUTE_URL, {
        method: "OPTIONS",
        headers: { origin: ALLOWED_ORIGIN },
      })
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Methods")).toContain(
      "DELETE"
    );
  });
});
