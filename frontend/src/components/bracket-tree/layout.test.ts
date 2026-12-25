import assert from "node:assert/strict";
import { test } from "node:test";
import type { BracketItem, BracketTreeRound, MatchupCell } from "@/services";
import { contendersOf, fillRounds, matchupRoute, twoSidedColumns } from "./layout.ts";

function item(index: number): BracketItem {
  return {
    id: `item-${index}`,
    bracketId: "bracket",
    title: `C${index}`,
    description: null,
    imageUrl: null,
    seed: null,
    createdAt: new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString(),
  };
}

/** Plays a bracket the way the backend does: byes first, then consecutive pairs. */
function playedRounds(contenders: number, roundsPlayed = Infinity): BracketTreeRound[] {
  const totalRounds = Math.ceil(Math.log2(contenders));
  const byes = 2 ** totalRounds - contenders;
  let items = Array.from({ length: contenders }, (_, index) => item(index));
  const rounds: BracketTreeRound[] = [];

  for (let n = 1; n <= totalRounds; n++) {
    const base = { roundNumber: n, label: n === totalRounds ? "Final" : `Round ${n}` };
    if (n > roundsPlayed) {
      rounds.push({ ...base, status: "NOT_STARTED", cells: [] });
      continue;
    }
    const cells: MatchupCell[] = [];
    const winners: BracketItem[] = [];
    let next = 0;
    while (next < items.length) {
      const matchupId = `r${n}m${cells.length}`;
      if (n === 1 && cells.length < byes) {
        const advancingItem = items[next++]!;
        cells.push({ kind: "bye", matchupId, advancingItem });
        winners.push(advancingItem);
        continue;
      }
      const a = items[next++]!;
      const b = items[next++]!;
      // Alternate, so that both upper and lower contenders win some.
      const [winner, loser] = cells.length % 2 === 0 ? [b, a] : [a, b];
      cells.push({ kind: "completed", matchupId, winner, loser });
      winners.push(winner);
    }
    rounds.push({ ...base, status: "COMPLETED", cells });
    items = winners;
  }
  return rounds;
}

test("a draft has nothing to lay out", () => {
  assert.equal(
    fillRounds([{ roundNumber: 1, status: "NOT_STARTED", label: "Final", cells: [] }]),
    null,
  );
  assert.equal(fillRounds([]), null);
});

test("rounds without cells are filled with half as many placeholders each", () => {
  const filled = fillRounds(playedRounds(33, 2))!;
  assert.deepEqual(
    filled.map((round) => round.cells.length),
    [32, 16, 8, 4, 2, 1],
  );
  assert.ok(filled.slice(2).every((r) => r.cells.every((c) => c.kind === "upcoming")));
});

test("placeholders sent by the API are kept as they are", () => {
  const rounds = playedRounds(5, 1);
  rounds[1]!.cells = [
    { kind: "upcoming", label: "Semifinal" },
    { kind: "upcoming", label: "Semifinal" },
  ];
  const filled = fillRounds(rounds)!;
  assert.equal(filled[1]!.cells, rounds[1]!.cells);
  assert.equal(filled[2]!.cells.length, 1);
});

test("two contenders get only the final", () => {
  const columns = twoSidedColumns(fillRounds(playedRounds(2))!);
  assert.equal(columns.length, 1);
  assert.equal(columns[0]!.side, null);
  assert.equal(columns[0]!.slots[0]!.connector, null);
});

for (const size of [2, 3, 5, 8, 16, 33]) {
  test(`${size} contenders: rounds mirror around a single final`, () => {
    const rounds = fillRounds(playedRounds(size, 1))!;
    const columns = twoSidedColumns(rounds);
    const middle = rounds.length - 1;

    assert.equal(columns.length, 2 * rounds.length - 1);
    assert.equal(columns[middle]!.slots.length, 1);
    rounds.slice(0, -1).forEach((round, index) => {
      const left = columns[index]!;
      const right = columns[columns.length - 1 - index]!;
      assert.equal(left.side, "left");
      assert.equal(right.side, "right");
      assert.equal(left.slots.length, right.slots.length);
      assert.deepEqual(
        [...left.slots, ...right.slots].map((slot) => slot.cell),
        round.cells,
      );
    });
  });

  test(`${size} contenders: every line leads to the matchup its winner plays next`, () => {
    const columns = twoSidedColumns(fillRounds(playedRounds(size))!);
    const middle = (columns.length - 1) / 2;

    columns.forEach((column, index) => {
      if (index === middle) return;
      const target = columns[index + (index < middle ? 1 : -1)]!;
      column.slots.forEach(({ cell, connector }, i) => {
        const winner = contendersOf(cell).find(
          (c) => c.outcome === "winner" || c.outcome === "advances",
        )!;
        const next = contendersOf(target.slots[Math.floor(i / 2)]!.cell);
        // In the final, the left side's contender is on top.
        const isUpper = target.side === null ? column.side === "left" : i % 2 === 0;

        assert.equal(next[isUpper ? 0 : 1].name, winner.name);
        assert.equal(connector, target.side === null ? "straight" : isUpper ? "down" : "up");
      });
    });
  });
}

test("a finished matchup keeps its order whoever won", () => {
  const upper = item(1);
  const lower = item(2);
  for (const [winner, loser] of [
    [upper, lower],
    [lower, upper],
  ] as const) {
    const contenders = contendersOf({ kind: "completed", matchupId: "m", winner, loser });
    assert.deepEqual(
      contenders.map((c) => c.name),
      ["C1", "C2"],
    );
    assert.equal(contenders.find((c) => c.outcome === "winner")!.name, winner.title);
  }
});

test("undecided matchups open the voting page, decided ones their result", () => {
  const voting = "/brackets/$bracketId/matchups/$matchupId";
  const result = `${voting}/result`;
  const [itemA, itemB] = [item(1), item(2)];
  const matchupId = "m";

  assert.equal(matchupRoute({ kind: "active", matchupId, itemA, itemB }), voting);
  assert.equal(
    matchupRoute({ kind: "active", matchupId, itemA, itemB, isTieBreaker: true }),
    voting,
  );
  assert.equal(matchupRoute({ kind: "pending", matchupId, itemA, itemB }), voting);
  assert.equal(matchupRoute({ kind: "completed", matchupId, winner: itemA, loser: itemB }), result);
  assert.equal(matchupRoute({ kind: "bye", matchupId, advancingItem: itemA }), result);
  assert.equal(matchupRoute({ kind: "upcoming", label: "Final" }), null);
});

test("byes, open matchups and unknown contenders", () => {
  const shown = (cell: MatchupCell) => contendersOf(cell).map((c) => [c.name, c.outcome]);
  assert.deepEqual(shown({ kind: "bye", matchupId: "m", advancingItem: item(1) }), [
    ["C1", "advances"],
    ["Bye", null],
  ]);
  assert.deepEqual(shown({ kind: "active", matchupId: "m", itemA: item(1), itemB: item(2) }), [
    ["C1", null],
    ["C2", null],
  ]);
  assert.deepEqual(shown({ kind: "pending", matchupId: "m", itemA: item(1), itemB: null }), [
    ["C1", null],
    ["TBD", null],
  ]);
  assert.deepEqual(shown({ kind: "upcoming", label: "Final" }), [
    ["TBD", null],
    ["TBD", null],
  ]);
});
