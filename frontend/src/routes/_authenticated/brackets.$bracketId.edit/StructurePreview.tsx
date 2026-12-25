import type { BracketItem } from "@/services";
import { generateFirstRound, roundLabel, totalRoundsFor } from "@/lib/bracket-logic";

export function StructurePreview({ items }: { items: BracketItem[] | undefined }) {
  if (!items || items.length < 2) return null;
  const rounds = totalRoundsFor(items.length);
  const pairings = generateFirstRound(items);

  return (
    <section className="arena-panel p-6">
      <h2 className="text-stencil text-xl">Preview structure</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {rounds} round{rounds === 1 ? "" : "s"} · first round is{" "}
        {roundLabel(1, rounds).toLowerCase()}
      </p>
      <ul className="mt-4 space-y-2 text-sm">
        {pairings.map((pair, index) => (
          <li
            key={index}
            className="break-words rounded border border-border bg-secondary/30 px-4 py-2"
          >
            {pair.b ? (
              <>
                <span className="font-semibold">{pair.a.title}</span> vs{" "}
                <span className="font-semibold">{pair.b.title}</span>
              </>
            ) : (
              <>
                <span className="font-semibold">{pair.a.title}</span>{" "}
                <span className="text-muted-foreground">advances on a bye</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
