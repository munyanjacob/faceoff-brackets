import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { bracketService, toServiceError } from "@/services";
import { totalRoundsFor, roundLabel } from "@/lib/bracket-logic";
import { queryKeys } from "@/lib/queryKeys";
import type { Timing } from "./useTiming";

export function TimingPanel({ bracketId, timing }: { bracketId: string; timing: Timing }) {
  const { form, change, save, request, fieldsRef } = timing;
  const saveRequest = request?.kind === "save" ? request : undefined;
  const { defaultMinutes, overrides, startMode, startAt } = form;

  const { data: items } = useQuery({
    queryKey: queryKeys.items(bracketId),
    queryFn: () => bracketService.listItems(bracketId),
  });
  const rounds = totalRoundsFor(items?.length ?? 0);

  return (
    <section className="arena-panel p-6">
      {/* What is being saved or published must stay what is on screen. */}
      <fieldset
        ref={fieldsRef}
        disabled={request?.status === "pending"}
        className="min-w-0 space-y-5"
      >
        <div>
          <h2 className="text-stencil text-xl">Timing</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Each round closes automatically when its clock runs out.
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="default-minutes">Default round length (minutes)</Label>
          <Input
            id="default-minutes"
            type="number"
            min={1}
            value={defaultMinutes}
            onChange={(e) => change({ defaultMinutes: e.target.value })}
            className="max-w-40"
          />
        </div>

        {rounds > 0 && (
          <div className="space-y-2">
            <Label id="round-lengths-label">Per-round overrides</Label>
            <div
              role="group"
              aria-labelledby="round-lengths-label"
              className="grid gap-3 sm:grid-cols-2"
            >
              {Array.from({ length: rounds }, (_, i) => i + 1).map((roundNumber) => (
                <div key={roundNumber} className="flex items-center gap-3">
                  <span className="w-28 text-sm text-muted-foreground">
                    {roundLabel(roundNumber, rounds)}
                  </span>
                  <Input
                    type="number"
                    min={1}
                    placeholder={defaultMinutes}
                    data-round={roundNumber}
                    aria-label={`${roundLabel(roundNumber, rounds)} length (minutes)`}
                    value={overrides[String(roundNumber)] ?? ""}
                    onChange={(e) =>
                      change({ overrides: { ...overrides, [roundNumber]: e.target.value } })
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-3">
          <Label id="start-label">Start</Label>
          <div role="group" aria-labelledby="start-label" className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={startMode === "immediate" ? "default" : "outline"}
              size="sm"
              aria-pressed={startMode === "immediate"}
              onClick={() => change({ startMode: "immediate" })}
            >
              As soon as I publish
            </Button>
            <Button
              type="button"
              variant={startMode === "scheduled" ? "default" : "outline"}
              size="sm"
              aria-pressed={startMode === "scheduled"}
              onClick={() => change({ startMode: "scheduled" })}
            >
              At a set time
            </Button>
          </div>
          {startMode === "scheduled" && (
            <Input
              type="datetime-local"
              aria-label="Start date and time"
              value={startAt}
              onChange={(e) => change({ startAt: e.target.value })}
              className="max-w-64"
            />
          )}
        </div>

        {saveRequest?.status === "error" && (
          <p className="text-sm text-destructive">{toServiceError(saveRequest.error).message}</p>
        )}
        {saveRequest?.status === "success" && <p className="text-sm text-success">Timing saved.</p>}
        <Button onClick={save} variant="outline">
          {saveRequest?.status === "pending" ? "Saving…" : "Save timing"}
        </Button>
      </fieldset>
    </section>
  );
}
