import { Link } from "@tanstack/react-router";
import { StatusPill } from "@/components/status-pill";
import { cn } from "@/lib/utils";
import type { MatchupCell } from "@/services";
import { contendersOf, matchupRoute, type Contender } from "./layout";

function ContenderRow({ contender, compact }: { contender: Contender; compact: boolean }) {
  const { name, outcome, placeholder } = contender;
  const goesThrough = outcome === "winner" || outcome === "advances";

  return (
    <div
      // The compact layout cuts long names off; hovering shows them in full.
      title={compact && !placeholder ? name : undefined}
      className={cn(
        "flex items-center justify-between",
        compact ? "h-7 gap-0.5 px-1 text-xs @min-[12rem]:px-2 @min-[12rem]:text-sm" : "gap-2 p-3",
        goesThrough && "bg-primary/15 font-semibold text-primary",
        (outcome === "loser" || placeholder) && "text-muted-foreground",
      )}
    >
      <span className={compact ? "truncate" : "min-w-0 wrap-anywhere"}>{name}</span>
      {goesThrough && (
        <>
          <span className="sr-only">{outcome === "winner" ? " (winner)" : " (advances)"}</span>
          <svg
            aria-hidden="true"
            viewBox="0 0 12 12"
            className="size-3 shrink-0 fill-none stroke-current stroke-2"
          >
            <path d="M2 6.5 5 9.5 10 3" />
          </svg>
        </>
      )}
    </div>
  );
}

/**
 * One matchup, linked to where it can be voted on or its result seen. Compact
 * is the two-sided bracket's fixed-height version, where the tag sits above
 * the box so that every box is the same size.
 */
export function MatchupLink({
  bracketId,
  cell,
  compact = false,
}: {
  bracketId: string;
  cell: MatchupCell;
  compact?: boolean;
}) {
  const [top, bottom] = contendersOf(cell);
  const route = matchupRoute(cell);
  const isTieBreaker = cell.kind === "active" && Boolean(cell.isTieBreaker);

  const body = (
    <>
      {cell.kind === "active" && (
        <StatusPill
          status={isTieBreaker ? "TIE_BREAKER" : "ACTIVE"}
          className={
            compact
              ? "absolute bottom-full left-0 mb-0.5 px-1.5 py-0 text-[0.6rem] leading-4 tracking-widest"
              : "mb-1"
          }
        />
      )}
      <div
        className={cn(
          "divide-y divide-border overflow-hidden rounded-md border bg-card",
          cell.kind === "active" && (isTieBreaker ? "border-destructive" : "border-primary"),
          cell.kind === "upcoming" ? "border-dashed" : "group-hover:border-foreground",
        )}
      >
        <ContenderRow contender={top} compact={compact} />
        <ContenderRow contender={bottom} compact={compact} />
      </div>
    </>
  );

  if (cell.kind === "upcoming" || !route) return <div className="w-full">{body}</div>;

  return (
    <Link
      to={route}
      params={{ bracketId, matchupId: cell.matchupId }}
      className="group relative block w-full scroll-mx-4 rounded-md outline-offset-2 outline-ring focus-visible:outline-2"
    >
      {body}
    </Link>
  );
}
