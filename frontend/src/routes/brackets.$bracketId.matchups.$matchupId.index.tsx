import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Countdown } from "@/components/countdown";
import { LoadProblem } from "@/components/load-problem";
import { RemoveComment } from "@/components/remove-comment";
import {
  toServiceError,
  votingService,
  type BracketItem,
  type CastVoteResponse,
  type MatchupComment,
  type MatchupVotingView,
} from "@/services";
import { focusIfLost } from "@/lib/focusIfLost";
import { COMMENTS_PREVIEW, commentsForSide, votingStage, withVote } from "@/lib/matchup-voting";
import { loadProblem } from "@/lib/loadProblem";
import { pageMeta } from "@/lib/pageMeta";
import { queryKeys } from "@/lib/queryKeys";
import { useAsyncAction } from "@/hooks/useAsyncAction";
import { useCommentRemoval } from "@/hooks/useCommentRemoval";

export const Route = createFileRoute("/brackets/$bracketId/matchups/$matchupId/")({
  head: () => ({
    meta: pageMeta({
      title: "Cast your vote — Faceoff Brackets",
      description: "Pick your side in this head-to-head matchup.",
    }),
  }),
  // Start afresh on another matchup, so that nothing carries over to it, not
  // even the answer to a vote that was still being sent.
  remountDeps: ({ params }) => params,
  component: VotePage,
});

/** Rejections of a vote because the matchup isn't open for voting. */
const NOT_OPEN_CODES = ["ROUND_CLOSED", "MATCHUP_NOT_VOTABLE"];

/** One contender. With `radio`, the whole panel is a click target for it. */
function Contender({
  item,
  marked,
  radio,
  children,
}: {
  item: BracketItem;
  marked: boolean;
  radio?: { disabled: boolean; onSelect: () => void };
  children?: ReactNode;
}) {
  const id = useId();
  const descriptionId = item.description ? `${id}-description` : undefined;
  return (
    <div
      className={`arena-panel relative p-6 ${marked ? "border-primary ring-2 ring-primary" : ""} ${
        radio
          ? "transition-transform has-enabled:hover:-translate-y-1 has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-foreground"
          : ""
      }`}
    >
      {item.imageUrl && (
        <img
          src={item.imageUrl}
          alt={item.title}
          className="mb-4 h-40 w-full rounded object-cover"
        />
      )}
      {radio && (
        <div className="mb-3 flex h-5 items-center gap-2">
          <input
            type="radio"
            name="contender"
            id={id}
            aria-describedby={descriptionId}
            checked={marked}
            disabled={radio.disabled}
            onChange={radio.onSelect}
            className="size-4 accent-primary outline-none"
          />
          {marked && <span className="text-sm font-semibold text-primary">Selected</span>}
        </div>
      )}
      <h2 className="text-xl font-semibold">
        {radio ? (
          <label
            htmlFor={id}
            className={`after:absolute after:inset-0 ${radio.disabled ? "" : "after:cursor-pointer"}`}
          >
            {item.title}
          </label>
        ) : (
          item.title
        )}
      </h2>
      {item.description && (
        <p id={descriptionId} className="mt-2 text-sm text-muted-foreground">
          {item.description}
        </p>
      )}
      {children}
    </div>
  );
}

/**
 * Choosing a contender, an optional comment, and the button that casts the
 * vote. Rendered only while the visitor can vote, so a tie-breaker after a vote
 * that was on show starts with an empty form. An unsent selection and comment
 * are kept when a tie-breaker starts.
 */
function VoteForm({
  bracketId,
  matchupId,
  contenders,
  onVoted,
}: {
  bracketId: string;
  matchupId: string;
  contenders: BracketItem[];
  onVoted: (response: CastVoteResponse) => void;
}) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const { busy, error, run } = useAsyncAction();
  const commentId = useId();
  const voteButton = useRef<HTMLButtonElement>(null);

  // The button loses focus when it is disabled to send the vote.
  useEffect(() => {
    if (error) focusIfLost(voteButton.current);
  }, [error]);

  async function vote(itemId: string) {
    const queryKey = queryKeys.matchup(bracketId, matchupId);
    await run(async () => {
      let response: CastVoteResponse;
      try {
        response = await votingService.castVote(matchupId, {
          itemId,
          comment: comment.trim() || undefined,
        });
      } catch (caught) {
        // Load the matchup's new status, which replaces this form.
        if (NOT_OPEN_CODES.includes(toServiceError(caught).code)) {
          await queryClient.invalidateQueries({ queryKey });
        }
        throw caught;
      }
      onVoted(response);
      // Lock the vote in now, in case loading the matchup again fails. A load
      // that started before the vote would undo this, so cancel it first.
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<MatchupVotingView>(
        queryKey,
        (view) => view && withVote(view, response.votedItemId),
      );
      await queryClient.invalidateQueries({ queryKey });
      await queryClient.invalidateQueries({ queryKey: queryKeys.matchups(bracketId) });
    });
  }

  return (
    <>
      <fieldset className="mt-8 min-w-0">
        <legend className="mb-4">
          Choose a contender, then press <strong>Vote</strong>.
        </legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {contenders.map((item) => (
            <Contender
              key={item.id}
              item={item}
              marked={selectedId === item.id}
              radio={{ disabled: busy, onSelect: () => setSelectedId(item.id) }}
            />
          ))}
        </div>
      </fieldset>

      <div className="arena-panel mt-6 space-y-3 p-6">
        <label htmlFor={commentId} className="label-kicker block">
          Say why (optional)
        </label>
        <Textarea
          id={commentId}
          rows={3}
          placeholder="Add a short comment with your vote"
          value={comment}
          disabled={busy}
          aria-describedby={`${commentId}-audience`}
          onChange={(e) => setComment(e.target.value)}
        />
        <p id={`${commentId}-audience`} className="text-sm text-muted-foreground">
          Anyone who can open this matchup will see your comment, without your name.
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            ref={voteButton}
            type="button"
            size="lg"
            disabled={busy || selectedId === null}
            onClick={() => selectedId !== null && vote(selectedId)}
          >
            {busy ? "Voting…" : "Vote"}
          </Button>
          {error && (
            <p role="alert" className="min-w-0 text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

/** The comments left for one contender, newest first. With `onRemove`, each can be removed. */
function ContenderComments({
  item,
  comments,
  onRemove,
}: {
  item: BracketItem;
  comments: MatchupComment[];
  onRemove: ((commentId: string) => Promise<void>) | null;
}) {
  const headingId = useId();
  const [expanded, setExpanded] = useState(false);
  const firstRevealed = useRef<HTMLLIElement>(null);
  const { shown, hasMore } = commentsForSide(comments, item.id, expanded);

  // The button disappears when pressed, so continue from what it revealed.
  useEffect(() => {
    if (expanded) focusIfLost(firstRevealed.current);
  }, [expanded]);

  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <h3 id={headingId} tabIndex={-1} className="font-semibold outline-none">
        {item.title}
      </h3>
      {shown.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {shown.map((comment, index) => (
            <li
              key={comment.id}
              ref={index === COMMENTS_PREVIEW ? firstRevealed : undefined}
              tabIndex={index === COMMENTS_PREVIEW ? -1 : undefined}
              className="arena-panel p-4 text-sm"
            >
              <p id={`comment-${comment.id}`} className="whitespace-pre-wrap">
                {comment.comment}
              </p>
              {onRemove && (
                <RemoveComment
                  textId={`comment-${comment.id}`}
                  onRemove={() => onRemove(comment.id)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={() => setExpanded(true)}
        >
          Show all comments<span className="sr-only"> for {item.title}</span>
        </Button>
      )}
    </section>
  );
}

function VotePage() {
  const { bracketId, matchupId } = Route.useParams();
  const navigate = useNavigate();
  // The answer to a vote cast on this page, for as long as that vote is shown.
  const [response, setResponse] = useState<CastVoteResponse | null>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const removal = useCommentRemoval(bracketId, matchupId);

  const query = useQuery({
    queryKey: queryKeys.matchup(bracketId, matchupId),
    queryFn: () => votingService.getMatchup(bracketId, matchupId),
  });

  const { data } = query;
  const stage = data && votingStage(data);
  const hasVoted = stage?.kind === "voted";

  // The Vote button disappears after voting, so continue from the confirmation.
  useEffect(() => {
    if (response && hasVoted) focusIfLost(confirmation.current);
  }, [response, hasVoted]);

  // Once a tie-breaker replaces the vote, the answer no longer applies. This
  // can't depend on the tie-breaker itself: the answer can be the first sign of it.
  useEffect(() => {
    if (!hasVoted) setResponse(null);
  }, [hasVoted]);

  const links = (
    <div className="mt-8 flex gap-3">
      <Link to="/brackets/$bracketId" params={{ bracketId }}>
        <Button variant="outline">Back to bracket</Button>
      </Link>
      <Link to="/brackets/$bracketId/tree" params={{ bracketId }}>
        <Button variant="ghost">See the tree</Button>
      </Link>
    </div>
  );

  if (!data || !stage) {
    const problem = loadProblem([query]);
    return (
      <div className="mx-auto max-w-4xl px-4 pb-24 pt-10">
        {problem ? (
          <h1 className="text-stencil text-4xl">Matchup</h1>
        ) : (
          <p className="text-sm text-muted-foreground">Loading…</p>
        )}
        <LoadProblem problem={problem}>
          <Button asChild variant="outline">
            <Link to="/brackets/$bracketId" params={{ bracketId }}>
              Go to the bracket
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/discover">Discover brackets</Link>
          </Button>
        </LoadProblem>
        {problem && problem.kind !== "missing" && links}
      </div>
    );
  }

  const { itemA, itemB } = data.matchup;
  const contenders = itemB ? [itemA, itemB] : [itemA];
  const isOpen = stage.kind !== "pending" && stage.kind !== "finished";

  return (
    <div className="mx-auto max-w-4xl break-words px-4 pb-24 pt-10">
      <p className="label-kicker">{data.bracketTitle}</p>
      <h1 className="text-stencil mt-3 text-4xl">
        {!isOpen ? "Matchup" : data.isTieBreaker ? "Sudden-death tie-breaker" : "Cast your vote"}
      </h1>
      <p className="mt-2 text-muted-foreground">
        {isOpen ? (
          <>
            Closes in <Countdown endsAt={data.countdownEndsAt} className="text-foreground" />
          </>
        ) : stage.kind === "finished" ? (
          "Voting on this matchup has closed."
        ) : (
          "Voting on this matchup hasn't opened yet."
        )}
      </p>
      {stage.kind === "finished" && (
        <Button asChild className="mt-4">
          <Link
            to="/brackets/$bracketId/matchups/$matchupId/result"
            params={{ bracketId, matchupId }}
          >
            See the result
          </Link>
        </Button>
      )}

      {stage.kind === "choosing" ? (
        <VoteForm
          bracketId={bracketId}
          matchupId={matchupId}
          contenders={contenders}
          onVoted={setResponse}
        />
      ) : (
        <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {contenders.map((item) => {
            const chosen = stage.kind === "voted" && stage.itemId === item.id;
            const votes =
              stage.kind === "voted" && stage.counts ? (stage.counts[item.id] ?? 0) : null;
            return (
              <Contender key={item.id} item={item} marked={chosen}>
                {votes !== null && (
                  <p className="text-stencil mt-4 text-2xl text-primary">
                    {votes} vote{votes === 1 ? "" : "s"}
                  </p>
                )}
                {chosen && <p className="mt-2 text-sm font-semibold text-primary">Your vote</p>}
              </Contender>
            );
          })}
        </div>
      )}

      {stage.kind === "blocked" && (
        <div className="arena-panel mt-6 p-6">
          <p className="text-muted-foreground">{stage.message}</p>
          <Button
            className="mt-4"
            onClick={() =>
              navigate({
                to: "/auth",
                search: { returnTo: `/brackets/${bracketId}/matchups/${matchupId}` },
              })
            }
          >
            Sign in
          </Button>
        </div>
      )}

      {stage.kind === "voted" && (
        <div ref={confirmation} tabIndex={-1} className="mt-6 space-y-1 text-sm outline-none">
          {response?.alreadyVoted && (
            <p>You had already voted on this matchup, so your first vote counts.</p>
          )}
          <p className="text-success">Your vote is locked in.</p>
        </div>
      )}

      {isOpen && (
        <section aria-labelledby="comments-heading" className="mt-10">
          <h2 id="comments-heading" className="text-stencil text-xl">
            Comments
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-8 sm:grid-cols-2">
            {contenders.map((item) => (
              <ContenderComments
                key={item.id}
                item={item}
                comments={data.comments}
                onRemove={removal.canRemove ? removal.remove : null}
              />
            ))}
          </div>
          <p role="status" className="sr-only">
            {removal.status}
          </p>
        </section>
      )}

      {links}
    </div>
  );
}
