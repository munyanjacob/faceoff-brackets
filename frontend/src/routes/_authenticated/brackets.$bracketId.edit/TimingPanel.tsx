import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { bracketService, toServiceError } from "@/services";
import { totalRoundsFor, roundLabel } from "@/lib/bracket-logic";
import { queryKeys } from "@/lib/queryKeys";
import type { Timing } from "./useTiming";

export function TimingPanel({
  bracketId,
  timing,
  publishing,
  onSave,
}: {
  bracketId: string;
  timing: Timing;
  publishing: boolean;
  onSave: () => void;
}) {
  const { form, change, save, fieldsRef } = timing;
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
        disabled={publishing || save.isPending}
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
            <Label>Per-round overrides</Label>
            <div className="grid gap-3 sm:grid-cols-2">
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
          <Label>Start</Label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={startMode === "immediate" ? "default" : "outline"}
              size="sm"
              onClick={() => change({ startMode: "immediate" })}
            >
              As soon as I publish
            </Button>
            <Button
              type="button"
              variant={startMode === "scheduled" ? "default" : "outline"}
              size="sm"
              onClick={() => change({ startMode: "scheduled" })}
            >
              At a set time
            </Button>
          </div>
          {startMode === "scheduled" && (
            <Input
              type="datetime-local"
              value={startAt}
              onChange={(e) => change({ startAt: e.target.value })}
              className="max-w-64"
            />
          )}
        </div>

        {save.error && (
          <p className="text-sm text-destructive">{toServiceError(save.error).message}</p>
        )}
        {save.isSuccess && <p className="text-sm text-success">Timing saved.</p>}
        <Button onClick={onSave} variant="outline">
          {save.isPending ? "Saving…" : "Save timing"}
        </Button>
      </fieldset>
    </section>
  );
}
