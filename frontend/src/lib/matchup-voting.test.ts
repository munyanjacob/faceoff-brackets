import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  BracketItem,
  MatchupComment,
  MatchupStatus,
  MatchupVotingView,
  VoterContext,
} from "@/services/types";
import { commentsForSide, votingStage, withoutComment, withVote } from "./matchup-voting.ts";

const item = (id: string): BracketItem => ({
  id,
  bracketId: "bracket",
  title: id,
  description: null,
  imageUrl: null,
  seed: null,
  createdAt: "2026-01-01T00:00:00.000Z",
});

const notVoted: VoterContext = { kind: "eligible", existingVoteItemId: null, voteCounts: null };
const voted: VoterContext = {
  kind: "eligible",
  existingVoteItemId: "a",
  voteCounts: { a: 2, b: 1 },
};
const blocked: VoterContext = { kind: "blocked", message: "Sign in to vote on this bracket." };

const view = (status: MatchupStatus, voter: VoterContext): MatchupVotingView => ({
  matchup: { id: "matchup", status, itemA: item("a"), itemB: item("b") },
  bracketTitle: "Bracket",
  isTieBreaker: status === "TIE_BREAKER",
  countdownEndsAt: null,
  voter,
  comments: [],
});

const comment = (id: string, itemId: string): MatchupComment => ({
  id,
  itemId,
  comment: id,
  createdAt: "2026-01-01T00:00:00.000Z",
});

test("an open matchup or tie-breaker depends on the voter", () => {
  for (const status of ["ACTIVE", "TIE_BREAKER"] as const) {
    assert.deepEqual(votingStage(view(status, notVoted)), { kind: "choosing" });
    assert.deepEqual(votingStage(view(status, voted)), {
      kind: "voted",
      itemId: "a",
      counts: { a: 2, b: 1 },
    });
    assert.deepEqual(votingStage(view(status, blocked)), {
      kind: "blocked",
      message: "Sign in to vote on this bracket.",
    });
  }
});

test("a matchup that isn't open never offers voting, whoever is looking", () => {
  for (const voter of [notVoted, voted, blocked]) {
    assert.deepEqual(votingStage(view("PENDING", voter)), { kind: "pending" });
    assert.deepEqual(votingStage(view("COMPLETED", voter)), { kind: "finished" });
  }
});

test("an accepted vote is locked in before the matchup is loaded again", () => {
  const before = view("ACTIVE", notVoted);
  const after = withVote(before, "b");
  assert.deepEqual(votingStage(after), { kind: "voted", itemId: "b", counts: null });
  assert.equal(after.matchup, before.matchup);
  assert.deepEqual(votingStage(before), { kind: "choosing" });
});

test("each side lists its own comments, three at first and all once expanded", () => {
  const comments = [
    comment("a4", "a"),
    comment("b3", "b"),
    comment("a3", "a"),
    comment("b2", "b"),
    comment("a2", "a"),
    comment("b1", "b"),
    comment("a1", "a"),
  ];
  const ids = (itemId: string, expanded: boolean) => {
    const { shown, hasMore } = commentsForSide(comments, itemId, expanded);
    return [shown.map((c) => c.id).join(" "), hasMore];
  };
  assert.deepEqual(ids("a", false), ["a4 a3 a2", true]);
  assert.deepEqual(ids("a", true), ["a4 a3 a2 a1", false]);
  assert.deepEqual(ids("b", false), ["b3 b2 b1", false]);
  assert.deepEqual(ids("c", false), ["", false]);
});

test("removing a comment moves the next one up and leaves the rest of the view alone", () => {
  const before = {
    ...view("ACTIVE", voted),
    comments: ["a4", "a3", "a2", "a1", "b1"].map((id) => comment(id, id.slice(0, 1))),
  };
  const after = withoutComment(before, "a3");
  assert.deepEqual(commentsForSide(after.comments, "a", false), {
    shown: [comment("a4", "a"), comment("a2", "a"), comment("a1", "a")],
    hasMore: false,
  });
  assert.deepEqual(commentsForSide(after.comments, "b", false).shown, [comment("b1", "b")]);
  assert.deepEqual({ ...after, comments: before.comments }, before);
  assert.deepEqual(withoutComment(after, "a3"), after);
  // A result that is cached from before the matchup was decided has no comments.
  assert.deepEqual(withoutComment({ kind: "not_completed" }, "a3"), { kind: "not_completed" });
});
