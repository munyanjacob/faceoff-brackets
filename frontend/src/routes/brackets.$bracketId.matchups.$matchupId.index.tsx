import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Countdown } from "@/components/countdown";
import { toServiceError, votingService, type BracketItem } from "@/services";
import { pageMeta } from "@/lib/pageMeta";
import { queryKeys } from "@/lib/queryKeys";
import { useAsyncAction } from "@/hooks/useAsyncAction";

export const Route = createFileRoute("/brackets/$bracketId/matchups/$matchupId/")({
  head: () => ({
    meta: pageMeta({
      title: "Cast your vote — Faceoff Brackets",
      description: "Pick your side in this head-to-head matchup.",
    }),
  }),
  component: VotePage,
});

/** Rejections of a vote because the matchup isn't open for voting. */
const NOT_OPEN_CODES = ["ROUND_CLOSED", "MATCHUP_NOT_VOTABLE"];

function VoteChoice({
  item,
  selected,
  votes,
  disabled,
  onSelect,
}: {
  item: BracketItem;
  selected: boolean;
  votes: number | null;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      className={`arena-panel block w-full p-6 text-left transition-transform ${
        selected ? "border-primary ring-2 ring-primary" : ""
      } ${disabled ? "cursor-default opacity-90" : "hover:-translate-y-1"}`}
    >
      {item.imageUrl && (
        <img
          src={item.imageUrl}
          alt={item.title}
          className="mb-4 h-40 w-full rounded object-cover"
        />
      )}
      <h2 className="text-xl font-semibold">{item.title}</h2>
      {item.description && <p className="mt-2 text-sm text-muted-foreground">{item.description}</p>}
      {votes !== null && (
        <p className="text-stencil mt-4 text-2xl text-primary">
          {votes} vote{votes === 1 ? "" : "s"}
        </p>
      )}
    </button>
  );
}

function VotePage() {
  const { bracketId, matchupId } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [comment, setComment] = useState("");
  const { busy, error, run } = useAsyncAction();

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.matchup(bracketId, matchupId),
    queryFn: () => votingService.getMatchup(bracketId, matchupId),
  });

  if (isLoading || !data) {
    return <p className="mx-auto max-w-4xl px-4 pt-10 text-sm text-muted-foreground">Loading…</p>;
  }

  const { matchup, voter } = data;
  const isFinished = matchup.status === "COMPLETED";
  // The status decides, not the countdown: votes count until the server closes the round.
  const isOpen = matchup.status === "ACTIVE" || matchup.status === "TIE_BREAKER";
  // The visitor's vote is only shown while voting is open. Afterwards, a
  // highlighted contender would look like the winner.
  const existingVoteItemId = isOpen && voter.kind === "eligible" ? voter.existingVoteItemId : null;
  const voteCounts = isOpen && voter.kind === "eligible" ? voter.voteCounts : null;
  const canVote = isOpen && voter.kind === "eligible" && existingVoteItemId === null;

  async function vote(itemId: string) {
    await run(async () => {
      try {
        await votingService.castVote(matchupId, {
          itemId,
          comment: comment.trim() || undefined,
        });
      } catch (caught) {
        // Load the matchup's new status, which replaces the voting controls.
        if (NOT_OPEN_CODES.includes(toServiceError(caught).code)) {
          await queryClient.invalidateQueries({
            queryKey: queryKeys.matchup(bracketId, matchupId),
          });
        }
        throw caught;
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.matchup(bracketId, matchupId) });
      await queryClient.invalidateQueries({ queryKey: queryKeys.matchups(bracketId) });
    });
  }

  return (
    <div className="mx-auto max-w-4xl px-4 pb-24 pt-10">
      <p className="label-kicker">{data.bracketTitle}</p>
      <h1 className="text-stencil mt-3 text-4xl">
        {!isOpen ? "Matchup" : data.isTieBreaker ? "Sudden-death tie-breaker" : "Cast your vote"}
      </h1>
      <p className="mt-2 text-muted-foreground">
        {isOpen ? (
          <>
            Closes in <Countdown endsAt={data.countdownEndsAt} className="text-foreground" />
          </>
        ) : isFinished ? (
          "Voting on this matchup has closed."
        ) : (
          "Voting on this matchup hasn't opened yet."
        )}
      </p>
      {isFinished && (
        <Button asChild className="mt-4">
          <Link
            to="/brackets/$bracketId/matchups/$matchupId/result"
            params={{ bracketId, matchupId }}
          >
            See the result
          </Link>
        </Button>
      )}

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <VoteChoice
          item={matchup.itemA}
          selected={existingVoteItemId === matchup.itemA.id}
          votes={voteCounts ? (voteCounts[matchup.itemA.id] ?? 0) : null}
          disabled={!canVote || busy}
          onSelect={() => vote(matchup.itemA.id)}
        />
        {matchup.itemB && (
          <VoteChoice
            item={matchup.itemB}
            selected={existingVoteItemId === matchup.itemB.id}
            votes={voteCounts ? (voteCounts[matchup.itemB.id] ?? 0) : null}
            disabled={!canVote || busy}
            onSelect={() => vote(matchup.itemB!.id)}
          />
        )}
      </div>

      {isOpen && voter.kind === "blocked" && (
        <div className="arena-panel mt-6 p-6">
          <p className="text-muted-foreground">{voter.message}</p>
          <Button className="mt-4" onClick={() => navigate({ to: "/auth" })}>
            Sign in
          </Button>
        </div>
      )}

      {canVote && (
        <div className="arena-panel mt-6 space-y-3 p-6">
          <p className="label-kicker">Say why (optional)</p>
          <Textarea
            rows={3}
            placeholder="Add a short comment with your vote"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </div>
      )}

      {existingVoteItemId !== null && (
        <p className="mt-6 text-sm text-success">Your vote is locked in.</p>
      )}

      {isOpen && error && <p className="mt-6 text-sm text-destructive">{error}</p>}

      <div className="mt-8 flex gap-3">
        <Link to="/brackets/$bracketId" params={{ bracketId }}>
          <Button variant="outline">Back to bracket</Button>
        </Link>
        <Link to="/brackets/$bracketId/tree" params={{ bracketId }}>
          <Button variant="ghost">See the tree</Button>
        </Link>
      </div>
    </div>
  );
}
