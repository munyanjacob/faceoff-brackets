import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { LoadProblem } from "@/components/load-problem";
import { RemoveComment } from "@/components/remove-comment";
import { Button } from "@/components/ui/button";
import { useCommentRemoval } from "@/hooks/useCommentRemoval";
import { resultsService, type BracketItem } from "@/services";
import { loadProblem } from "@/lib/loadProblem";
import { pageMeta } from "@/lib/pageMeta";
import { queryKeys } from "@/lib/queryKeys";

export const Route = createFileRoute("/brackets/$bracketId/matchups/$matchupId/result")({
  head: () => ({
    meta: pageMeta({
      title: "Matchup result — Faceoff Brackets",
      description: "See who advanced, the final tally, and voter comments.",
    }),
  }),
  // Start afresh on another matchup, so that "Comment removed." isn't announced
  // there, not even when the removal finishes after leaving.
  remountDeps: ({ params }) => params,
  component: ResultPage,
});

function Card({ item, votes, winner }: { item: BracketItem; votes: number; winner: boolean }) {
  return (
    <div className={`arena-panel p-6 ${winner ? "border-primary ring-2 ring-primary" : ""}`}>
      {item.imageUrl && (
        <img
          src={item.imageUrl}
          alt={item.title}
          className="mb-4 h-40 w-full rounded object-cover"
        />
      )}
      <p className="label-kicker">{winner ? "Advances" : "Eliminated"}</p>
      <h2 className="mt-2 text-xl font-semibold">{item.title}</h2>
      <p className="text-stencil mt-3 text-3xl text-primary">
        {votes} vote{votes === 1 ? "" : "s"}
      </p>
    </div>
  );
}

function ResultPage() {
  const { bracketId, matchupId } = Route.useParams();
  const query = useQuery({
    queryKey: queryKeys.matchupResult(bracketId, matchupId),
    queryFn: () => resultsService.getMatchupResult(bracketId, matchupId),
  });

  const { data, isError, isFetching, isFetchedAfterMount } = query;

  const removal = useCommentRemoval(bracketId, matchupId);

  // A cached "not completed" may be out of date, and is kept when refreshing it
  // fails, so only an answer received since this page opened counts.
  const notCompleted = data?.kind === "not_completed";
  if (notCompleted && isFetchedAfterMount && !isFetching && !isError) {
    return (
      <Navigate
        to="/brackets/$bracketId/matchups/$matchupId"
        params={{ bracketId, matchupId }}
        replace
      />
    );
  }

  // Without a newer answer, a "not completed" leaves nothing to show.
  const hasResult = data && !notCompleted;
  const problem = loadProblem([hasResult ? query : { ...query, data: undefined }]);

  return (
    <div className="mx-auto max-w-4xl px-4 pb-24 pt-10">
      <p className="label-kicker">Result</p>
      <h1 className="text-stencil mt-3 text-4xl">Matchup result</h1>

      {!hasResult && !problem && <p className="mt-8 text-sm text-muted-foreground">Loading…</p>}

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

      {data?.kind === "bye" && (
        <div className="arena-panel mt-8 p-6">
          <p className="label-kicker">Bye</p>
          <h2 className="mt-2 text-2xl font-semibold">{data.advancingItem.title}</h2>
          <p className="mt-2 text-muted-foreground">Advanced without a vote.</p>
        </div>
      )}

      {data?.kind === "decided" && (
        <>
          {data.decidedByTieBreaker && (
            <p className="mt-4 text-sm text-destructive">Decided by a sudden-death tie-breaker.</p>
          )}
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            <Card item={data.winner} votes={data.winnerVoteCount} winner />
            <Card item={data.loser} votes={data.loserVoteCount} winner={false} />
          </div>

          <section className="mt-10">
            <h2 tabIndex={-1} className="text-stencil text-xl outline-none">
              Voter comments
            </h2>
            {data.comments.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">No comments on this matchup.</p>
            ) : (
              <ul className="mt-4 space-y-3">
                {data.comments.map((comment) => (
                  <li key={comment.id} className="arena-panel break-words p-4">
                    <p id={`comment-${comment.id}`} className="text-sm">
                      {comment.comment}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      voted{" "}
                      {comment.itemId === data.winner.id ? data.winner.title : data.loser.title}
                    </p>
                    {removal.canRemove && (
                      <RemoveComment
                        textId={`comment-${comment.id}`}
                        onRemove={() => removal.remove(comment.id)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p role="status" className="sr-only">
              {removal.status}
            </p>
          </section>
        </>
      )}

      {problem?.kind !== "missing" && (
        <div className="mt-10 flex gap-3">
          <Link to="/brackets/$bracketId" params={{ bracketId }}>
            <Button variant="outline">Back to bracket</Button>
          </Link>
          <Link to="/brackets/$bracketId/tree" params={{ bracketId }}>
            <Button variant="ghost">See the tree</Button>
          </Link>
        </div>
      )}
    </div>
  );
}
