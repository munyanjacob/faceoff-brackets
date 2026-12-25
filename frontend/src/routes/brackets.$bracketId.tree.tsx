import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { LoadProblem } from "@/components/load-problem";
import { StatusPill } from "@/components/status-pill";
import { fillRounds } from "@/components/bracket-tree/layout";
import { RoundList } from "@/components/bracket-tree/round-list";
import { TwoSidedBracket } from "@/components/bracket-tree/two-sided-bracket";
import { resultsService } from "@/services";
import { loadProblem } from "@/lib/loadProblem";
import { pageMeta } from "@/lib/pageMeta";
import { queryKeys } from "@/lib/queryKeys";

export const Route = createFileRoute("/brackets/$bracketId/tree")({
  head: () => ({
    meta: pageMeta({
      title: "Bracket tree — Faceoff Brackets",
      description: "Every round of the tournament, from the opening matchups to the champion.",
    }),
  }),
  // Part of the main bundle, so that a link to this page also opens it offline.
  codeSplitGroupings: [],
  component: TreePage,
});

function TreePage() {
  const { bracketId } = Route.useParams();
  const query = useQuery({
    queryKey: queryKeys.tree(bracketId),
    queryFn: () => resultsService.getBracketTree(bracketId),
  });
  const { data } = query;
  const problem = loadProblem([query]);
  const rounds = data && fillRounds(data.rounds);

  return (
    <div className="pb-24 pt-10">
      <div className="mx-auto max-w-6xl px-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="label-kicker">Tournament tree</p>
            <h1 className="text-stencil mt-3 text-4xl wrap-anywhere">
              {data?.bracketTitle ?? (problem ? "Bracket" : "Loading…")}
            </h1>
          </div>
          <div className="flex items-center gap-3">
            {data && <StatusPill status={data.bracketStatus} />}
            {problem?.kind !== "missing" && (
              <Link to="/brackets/$bracketId" params={{ bracketId }}>
                <Button variant="outline" size="sm">
                  Back to bracket
                </Button>
              </Link>
            )}
          </div>
        </div>

        {!data && !problem && <p className="mt-8 text-sm text-muted-foreground">Loading tree…</p>}

        <LoadProblem problem={problem}>
          <Button asChild variant="outline">
            <Link to="/discover">Discover brackets</Link>
          </Button>
        </LoadProblem>

        {data?.champion && (
          <section className="arena-panel arena-glow mt-8 p-8 text-center">
            <p className="label-kicker">Champion</p>
            <h2 className="text-stencil mt-3 text-4xl text-primary wrap-anywhere">
              {data.champion.item.title}
            </h2>
            <ul className="mt-5 inline-flex flex-col gap-1 text-sm text-muted-foreground wrap-anywhere">
              {data.champion.finalTally.map((row) => (
                <li key={row.item.id}>
                  {row.item.title} — {row.votes} vote{row.votes === 1 ? "" : "s"}
                </li>
              ))}
            </ul>
          </section>
        )}

        {data && !rounds && (
          <p className="arena-panel mt-8 p-6 text-muted-foreground">
            This bracket hasn't been published yet, so it has no matchups to show.
          </p>
        )}
      </div>

      {/* Only one of the two is displayed, so screen readers meet each matchup once. */}
      {rounds && (
        <>
          <div className="mx-auto mt-10 max-w-2xl px-4 lg:hidden">
            <RoundList bracketId={bracketId} rounds={rounds} />
          </div>
          <div className="mt-10 hidden lg:block">
            <TwoSidedBracket key={bracketId} bracketId={bracketId} rounds={rounds} />
          </div>
        </>
      )}
    </div>
  );
}
