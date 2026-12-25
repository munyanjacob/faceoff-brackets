import assert from "node:assert/strict";
import { test } from "node:test";
import type { BracketItem, MatchupStatus, MatchupVotingView, VoterContext } from "@/services/types";
import { votingStage, withVote } from "./matchup-voting.ts";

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
