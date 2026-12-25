import type { MatchupComment, MatchupResult, MatchupVotingView } from "@/services/types";

export type VotingStage =
  | { kind: "pending" }
  | { kind: "finished" }
  | { kind: "blocked"; message: string }
  | { kind: "choosing" }
  | { kind: "voted"; itemId: string; counts: Record<string, number> | null };

/**
 * What the voting page offers the visitor. The matchup's status decides, not
 * the countdown: votes count until the server closes the round. A vote is only
 * reported while voting is open, because afterwards a highlighted contender
 * would look like the winner.
 */
export function votingStage({ matchup, voter }: MatchupVotingView): VotingStage {
  if (matchup.status === "PENDING") return { kind: "pending" };
  if (matchup.status === "COMPLETED") return { kind: "finished" };
  if (voter.kind === "blocked") return { kind: "blocked", message: voter.message };
  if (voter.existingVoteItemId === null) return { kind: "choosing" };
  return { kind: "voted", itemId: voter.existingVoteItemId, counts: voter.voteCounts ?? null };
}

/** How many of a contender's comments are shown before asking for the rest. */
export const COMMENTS_PREVIEW = 3;

/** One contender's comments, in the order given, and whether some are left out. */
export function commentsForSide(
  comments: MatchupComment[],
  itemId: string,
  expanded: boolean,
): { shown: MatchupComment[]; hasMore: boolean } {
  const all = comments.filter((comment) => comment.itemId === itemId);
  if (expanded || all.length <= COMMENTS_PREVIEW) return { shown: all, hasMore: false };
  return { shown: all.slice(0, COMMENTS_PREVIEW), hasMore: true };
}

/** The voting view or result without a comment that was removed. */
export function withoutComment<View extends MatchupVotingView | MatchupResult>(
  view: View,
  commentId: string,
): View {
  if (!("comments" in view)) return view;
  return { ...view, comments: view.comments.filter((comment) => comment.id !== commentId) };
}

/**
 * The view once the server has accepted a vote. The counts stay unknown until
 * the matchup is loaded again.
 */
export function withVote(view: MatchupVotingView, itemId: string): MatchupVotingView {
  return { ...view, voter: { kind: "eligible", existingVoteItemId: itemId, voteCounts: null } };
}
