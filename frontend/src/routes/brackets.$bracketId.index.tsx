import { useEffect } from "react";
import { createFileRoute, Link, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { LoadProblem } from "@/components/load-problem";
import { StatusPill } from "@/components/status-pill";
import { bracketService, votingService, type MatchupSummary } from "@/services";
import { loadProblem } from "@/lib/loadProblem";
import { pageMeta } from "@/lib/pageMeta";
import { queryKeys } from "@/lib/queryKeys";

export const Route = createFileRoute("/brackets/$bracketId/")({
  head: () => ({
    meta: pageMeta({
      title: "Vote in this bracket — Faceoff Brackets",
      description: "Pick a side in every open matchup before the round clock runs out.",
    }),
  }),
  // Part of the main bundle, so that a link to this page also opens it offline.
  codeSplitGroupings: [],
  component: BracketPage,
});

function MatchupCard({ bracketId, matchup }: { bracketId: string; matchup: MatchupSummary }) {
  const body = (
    <div className="arena-panel p-6 transition-transform hover:-translate-y-1">
      <StatusPill status={matchup.status} />
      <div className="mt-4 flex items-center justify-between gap-4">
        <span className="text-lg font-semibold">{matchup.itemA.title}</span>
        <span className="text-stencil text-primary">vs</span>
        <span className="text-lg font-semibold">{matchup.itemB ? matchup.itemB.title : "Bye"}</span>
      </div>
    </div>
  );

  if (matchup.status === "COMPLETED" || !matchup.itemB) {
    return (
      <Link
        to="/brackets/$bracketId/matchups/$matchupId/result"
        params={{ bracketId, matchupId: matchup.id }}
      >
        {body}
      </Link>
    );
  }
  return (
    <Link
      to="/brackets/$bracketId/matchups/$matchupId"
      params={{ bracketId, matchupId: matchup.id }}
    >
      {body}
    </Link>
  );
}

function isBracketPage(pathname: string, bracketId: string): boolean {
  return pathname.replace(/\/$/, "") === `/brackets/${bracketId}`;
}

function BracketPage() {
  const { bracketId } = Route.useParams();
  const navigate = useNavigate();
  const router = useRouter();

  const bracketQuery = useQuery({
    queryKey: queryKeys.bracket(bracketId),
    queryFn: () => bracketService.get(bracketId),
  });

  const matchupsQuery = useQuery({
    queryKey: queryKeys.matchups(bracketId),
    queryFn: () => votingService.getVotableMatchups(bracketId),
  });

  const bracket = bracketQuery.data;
  const data = matchupsQuery.data;
  const problem = loadProblem([bracketQuery, matchupsQuery]);

  // Exactly one votable matchup: skip the list and go straight to it.
  // See docs/frontend-rework-specification.md §5 on the `/brackets/:id` "redirect hub" behavior.
  const soleMatchup =
    data?.kind === "matchups" && data.matchups.length === 1 ? data.matchups[0] : null;
  const soleMatchupId = soleMatchup ? soleMatchup.id : null;

  // This page stays up while another one loads. Opening the matchup then would
  // undo a press of Back, such as to the edit page right after publishing. The
  // visitor can also return before the other page is up, so this is watched.
  const isStaying = useLocation({
    select: (location) => isBracketPage(location.pathname, bracketId),
  });

  useEffect(() => {
    // The router is asked again, as it may have moved on since this render.
    if (soleMatchupId && isStaying && isBracketPage(router.latestLocation.pathname, bracketId)) {
      navigate({
        to: "/brackets/$bracketId/matchups/$matchupId",
        params: { bracketId, matchupId: soleMatchupId },
        replace: true,
      });
    }
  }, [soleMatchupId, isStaying, bracketId, navigate, router]);

  return (
    <div className="mx-auto max-w-4xl px-4 pb-24 pt-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="label-kicker">Bracket</p>
          <h1 className="text-stencil mt-3 text-4xl">
            {bracket?.title ?? (problem ? "Matchups" : "Loading…")}
          </h1>
          {bracket?.description && (
            <p className="mt-2 max-w-xl text-muted-foreground">{bracket.description}</p>
          )}
        </div>
        <div className="flex items-center gap-3">
          {bracket && <StatusPill status={bracket.status} />}
          {problem?.kind !== "missing" && (
            <Link to="/brackets/$bracketId/tree" params={{ bracketId }}>
              <Button variant="outline" size="sm">
                See the tree
              </Button>
            </Link>
          )}
        </div>
      </div>

      {!data && !problem && <p className="mt-8 text-sm text-muted-foreground">Loading matchups…</p>}

      <LoadProblem problem={problem}>
        <Button asChild variant="outline">
          <Link to="/discover">Discover brackets</Link>
        </Button>
      </LoadProblem>

      {data?.kind === "message" && (
        <p className="arena-panel mt-8 p-6 text-muted-foreground">{data.message}</p>
      )}

      {soleMatchupId && (
        <p className="mt-8 text-sm text-muted-foreground">Taking you to the open matchup…</p>
      )}

      {data?.kind === "matchups" && data.matchups.length > 1 && (
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {data.matchups.map((matchup) => (
            <MatchupCard key={matchup.id} bracketId={bracketId} matchup={matchup} />
          ))}
        </div>
      )}
    </div>
  );
}
