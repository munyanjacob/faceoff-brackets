/**
 * Pure rules for where each matchup and contender goes on the bracket tree
 * page. No React or runtime service imports, so `npm test` can run it directly
 * in Node.
 */

import type { BracketItem, BracketTreeRound, MatchupCell, TreeRoundStatus } from "@/services";

/** A named contender, or the "Bye" / "TBD" text that stands in for one. */
export interface Contender {
  name: string;
  /** "advances" is a bye: through to the next round without a vote. */
  outcome: "winner" | "advances" | "loser" | null;
  placeholder: boolean;
}

/** Where a matchup's line turns on its way to the next round's matchup. */
export type Connector = "down" | "up" | "straight" | null;

export interface BracketSlot {
  cell: MatchupCell;
  connector: Connector;
}

export interface BracketColumn {
  roundNumber: number;
  label: string;
  status: TreeRoundStatus;
  /** null for the final, which belongs to neither side. */
  side: "left" | "right" | null;
  slots: BracketSlot[];
}

/**
 * Gives every round its full set of cells: a round without any gets half as
 * many "upcoming" ones as the round before. Returns null when round 1 has no
 * matchups yet (a draft), as there is nothing to lay out.
 */
export function fillRounds(rounds: BracketTreeRound[]): BracketTreeRound[] | null {
  if (!rounds[0]?.cells.length) return null;

  let previousCount = 0;
  return rounds.map((round) => {
    const cells: MatchupCell[] =
      round.cells.length > 0
        ? round.cells
        : Array.from({ length: Math.ceil(previousCount / 2) }, () => ({
            kind: "upcoming",
            label: round.label,
          }));
    previousCount = cells.length;
    return { ...round, cells };
  });
}

/**
 * Columns from left to right: the first half of every round moving inward, the
 * final, then the second half of every round moving back out. Within a round,
 * cells 2i and 2i + 1 feed cell i of the next one, so an even cell's line turns
 * down and an odd cell's turns up. The semifinals run straight into the final.
 */
export function twoSidedColumns(filledRounds: BracketTreeRound[]): BracketColumn[] {
  const final = filledRounds.at(-1);
  if (!final) return [];

  const sideColumn = (round: BracketTreeRound, side: "left" | "right"): BracketColumn => {
    const half = round.cells.length / 2;
    const cells = side === "left" ? round.cells.slice(0, half) : round.cells.slice(half);
    return {
      roundNumber: round.roundNumber,
      label: round.label,
      status: round.status,
      side,
      slots: cells.map((cell, index) => ({
        cell,
        connector: cells.length === 1 ? "straight" : index % 2 === 0 ? "down" : "up",
      })),
    };
  };

  const earlier = filledRounds.slice(0, -1);
  return [
    ...earlier.map((round) => sideColumn(round, "left")),
    {
      roundNumber: final.roundNumber,
      label: final.label,
      status: final.status,
      side: null,
      slots: final.cells.map((cell) => ({ cell, connector: null })),
    },
    ...earlier.map((round) => sideColumn(round, "right")).reverse(),
  ];
}

/**
 * The page a matchup opens: its result once it is decided, otherwise its
 * voting page, which also covers a matchup that hasn't opened yet. Null for a
 * "TBD" placeholder, which has no page.
 */
export function matchupRoute(cell: MatchupCell) {
  switch (cell.kind) {
    case "upcoming":
      return null;
    case "completed":
    case "bye":
      return "/brackets/$bracketId/matchups/$matchupId/result";
    case "active":
    case "pending":
      return "/brackets/$bracketId/matchups/$matchupId";
  }
}

/**
 * A matchup's two contenders, top one first. A completed cell doesn't say who
 * was where, but bracket order is creation order at every depth (see
 * backend/src/lib/rounds/evaluate-round.ts), so the earlier-created one is on top.
 */
export function contendersOf(cell: MatchupCell): [Contender, Contender] {
  const named = (item: BracketItem, outcome: Contender["outcome"] = null): Contender => ({
    name: item.title,
    outcome,
    placeholder: false,
  });
  const standIn = (name: string): Contender => ({ name, outcome: null, placeholder: true });

  switch (cell.kind) {
    case "upcoming":
      return [standIn("TBD"), standIn("TBD")];
    case "bye":
      return [named(cell.advancingItem, "advances"), standIn("Bye")];
    case "completed": {
      const winner = named(cell.winner, "winner");
      const loser = named(cell.loser, "loser");
      return Date.parse(cell.loser.createdAt) < Date.parse(cell.winner.createdAt)
        ? [loser, winner]
        : [winner, loser];
    }
    case "active":
    case "pending":
      return [named(cell.itemA), cell.itemB ? named(cell.itemB) : standIn("TBD")];
  }
}
