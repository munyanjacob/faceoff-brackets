import type { BracketTreeRound } from "@/services";
import { MatchupLink } from "./matchup-link";
import { RoundStatus } from "./round-status";

/** Narrow screens: every round in turn, without sides or connecting lines. */
export function RoundList({
  bracketId,
  rounds,
}: {
  bracketId: string;
  rounds: BracketTreeRound[];
}) {
  return (
    <div className="space-y-10">
      {rounds.map((round) => (
        <section key={round.roundNumber}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-stencil text-lg">{round.label}</h2>
            <RoundStatus status={round.status} />
          </div>
          <ol className="mt-4 space-y-3">
            {round.cells.map((cell, index) => (
              <li key={index}>
                <MatchupLink bracketId={bracketId} cell={cell} />
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
