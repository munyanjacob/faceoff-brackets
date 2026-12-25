import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import type { BracketTreeRound } from "@/services";
import { twoSidedColumns, type BracketColumn, type Connector } from "./layout";
import { MatchupLink } from "./matchup-link";
import { RoundStatus } from "./round-status";

/**
 * Starts the scroll area on its middle, the final, then keeps whatever point
 * the visitor scrolled to in the middle when the window changes size. That
 * covers the bracket first appearing when a narrow window is widened.
 */
function useCenteredScroll() {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    let center = 0.5;

    const remember = () => {
      if (area.clientWidth === 0) return;
      center = (area.scrollLeft + area.clientWidth / 2) / area.scrollWidth;
    };
    const observer = new ResizeObserver(() => {
      area.scrollLeft = center * area.scrollWidth - area.clientWidth / 2;
    });

    area.addEventListener("scroll", remember, { passive: true });
    observer.observe(area);
    return () => {
      area.removeEventListener("scroll", remember);
      observer.disconnect();
    };
  }, []);

  return ref;
}

/**
 * The lines in the gaps (gap-4) beside a matchup: one out to the next round,
 * turning halfway towards the matchup it feeds, and a short one in from the
 * two matchups that feed this one. The short one overlaps by 1px so that
 * fractional column widths can't leave a break.
 */
function Lines({
  side,
  connector,
  hasFeeders,
}: {
  side: "left" | "right";
  connector: Connector;
  hasFeeders: boolean;
}) {
  const line = "pointer-events-none absolute border-muted-foreground/60";
  const outward = side === "left" ? "left-full" : "right-full";
  const inward = side === "left" ? "right-full" : "left-full";

  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          line,
          outward,
          connector === "straight" && "top-1/2 w-4 border-t",
          connector === "down" && "top-1/2 h-1/2 w-2 border-t",
          connector === "up" && "bottom-1/2 h-1/2 w-2 border-b",
          connector !== "straight" && (side === "left" ? "border-r" : "border-l"),
        )}
      />
      {hasFeeders && (
        <span
          aria-hidden="true"
          className={cn(line, inward, "top-1/2 w-[calc(0.5rem+1px)] border-t")}
        />
      )}
    </>
  );
}

function Column({ bracketId, column }: { bracketId: string; column: BracketColumn }) {
  const { side, roundNumber } = column;

  return (
    // At min-w-39 and gap-4, the 7 columns of a 16-contender bracket fit a 1280px window.
    <section className="@container flex min-w-39 max-w-56 flex-1 flex-col first:ml-auto last:mr-auto">
      <div className="flex flex-col items-center gap-1.5 text-center">
        <h2 className="text-stencil text-sm">
          {column.label}
          {side && <span className="sr-only"> ({side} side)</span>}
        </h2>
        <RoundStatus status={column.status} />
      </div>
      {/* Every column is equally tall and shares its height equally between its
          slots, which is what centers a matchup between the two that feed it. */}
      <ol className="mt-2 flex flex-1 flex-col">
        {column.slots.map(({ cell, connector }, index) => (
          <li key={index} className="relative flex min-h-24 flex-1 items-center">
            <MatchupLink bracketId={bracketId} cell={cell} compact />
            {side && <Lines side={side} connector={connector} hasFeeders={roundNumber > 1} />}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Wide screens: both halves of the bracket, meeting at the final in the middle. */
export function TwoSidedBracket({
  bracketId,
  rounds,
}: {
  bracketId: string;
  rounds: BracketTreeRound[];
}) {
  const scrollArea = useCenteredScroll();

  return (
    // relative, so that the visually hidden text inside is clipped with the rest.
    <div ref={scrollArea} className="relative flex gap-4 overflow-x-auto px-3 pb-4">
      {twoSidedColumns(rounds).map((column) => (
        <Column
          key={`${column.roundNumber}-${column.side}`}
          bracketId={bracketId}
          column={column}
        />
      ))}
    </div>
  );
}
