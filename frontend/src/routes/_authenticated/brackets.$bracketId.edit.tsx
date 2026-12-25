import { useState } from "react";
import { createFileRoute, Link, useBlocker, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/status-pill";
import { bracketService, toServiceError, type BracketDetail } from "@/services";
import { pageMeta } from "@/lib/pageMeta";
import { queryKeys } from "@/lib/queryKeys";
import { publishBlockReason } from "./brackets.$bracketId.edit/contenderInput";
import { ItemsPanel, type TrackSave } from "./brackets.$bracketId.edit/ItemsPanel";
import { StructurePreview } from "./brackets.$bracketId.edit/StructurePreview";
import { TimingPanel } from "./brackets.$bracketId.edit/TimingPanel";
import { useContenderQueue } from "./brackets.$bracketId.edit/useContenderQueue";
import { useTiming } from "./brackets.$bracketId.edit/useTiming";

export const Route = createFileRoute("/_authenticated/brackets/$bracketId/edit")({
  head: () => ({
    meta: pageMeta({
      title: "Edit bracket — Faceoff Brackets",
      description:
        "Add contenders, set round timers, choose a start time, and publish your bracket.",
      ogDescription: "Add contenders, set round timers, choose a start time, and publish.",
    }),
  }),
  component: EditBracket,
});

function EditBracket() {
  const { bracketId } = Route.useParams();
  const { data: bracket, isLoading } = useQuery({
    queryKey: queryKeys.bracket(bracketId),
    queryFn: () => bracketService.get(bracketId),
  });

  if (isLoading) {
    return <p className="mx-auto max-w-4xl px-4 pt-10 text-sm text-muted-foreground">Loading…</p>;
  }
  if (!bracket) {
    return (
      <p className="mx-auto max-w-4xl px-4 pt-10 text-sm text-muted-foreground">
        This bracket could not be found.
      </p>
    );
  }

  // Keyed so that contenders still being saved never carry over to another bracket.
  return <BracketEditor key={bracketId} bracket={bracket} />;
}

function BracketEditor({ bracket }: { bracket: BracketDetail }) {
  const bracketId = bracket.id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [publishError, setPublishError] = useState<string | null>(null);
  const [hasUnsavedName, setHasUnsavedName] = useState(false);
  const { queue, entries } = useContenderQueue(bracketId);
  const timing = useTiming(bracket);

  // Edits, image changes and removals under way, on top of the queue's new contenders.
  const [changesSaving, setChangesSaving] = useState(0);
  const trackSave: TrackSave = async (request) => {
    setChangesSaving((count) => count + 1);
    try {
      return await request;
    } finally {
      setChangesSaving((count) => count - 1);
    }
  };

  const failed = entries.filter((entry) => entry.status === "failed").length;
  const saving = entries.length - failed + changesSaving;
  const blockReason = publishBlockReason({ saving, failed, hasUnsavedName });

  const hasUnsavedContenders = () => queue.getSnapshot().length > 0 || changesSaving > 0;
  useBlocker({
    shouldBlockFn: () =>
      hasUnsavedContenders() &&
      !window.confirm(
        "Some contenders are still saving or failed to save. If you leave now, they may be lost. Leave anyway?",
      ),
    enableBeforeUnload: hasUnsavedContenders,
  });

  const publish = useMutation({
    // Publishing can't be undone, so it uses the timing on screen, saved or not.
    // An unchanged start is sent too: only saving checks that it is still ahead.
    mutationFn: async () => {
      await timing.saveTiming();
      return bracketService.publish(bracketId);
    },
    // Offline, fail with a message instead of publishing once reconnected.
    networkMode: "always",
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.myBrackets() });
      await queryClient.invalidateQueries({ queryKey: queryKeys.discover() });
      navigate({ to: "/brackets/$bracketId", params: { bracketId } });
    },
    onError: (caught) => setPublishError(toServiceError(caught).message),
  });

  // The API accepts changes to drafts only.
  const locked = bracket.status !== "DRAFT";

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 pb-24 pt-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="label-kicker">Creator desk</p>
          <h1 className="text-stencil mt-3 text-4xl">{bracket.title}</h1>
          {bracket.description && (
            <p className="mt-2 max-w-xl text-muted-foreground">{bracket.description}</p>
          )}
        </div>
        <div className="flex items-center gap-3">
          <StatusPill status={bracket.status} />
          <Link to="/brackets/$bracketId" params={{ bracketId }}>
            <Button variant="outline" size="sm">
              View public page
            </Button>
          </Link>
        </div>
      </div>

      <ItemsPanel
        bracketId={bracketId}
        locked={locked}
        publishing={publish.isPending}
        queue={queue}
        entries={entries}
        trackSave={trackSave}
        onHasUnsavedNameChange={setHasUnsavedName}
      />
      <StructurePreview bracketId={bracketId} />
      {!locked && (
        <TimingPanel
          bracketId={bracketId}
          timing={timing}
          publishing={publish.isPending}
          onSave={() => {
            setPublishError(null);
            timing.save.mutate();
          }}
        />
      )}

      {!locked && (
        <section className="arena-panel p-6">
          <h2 className="text-stencil text-xl">Publish</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Publishing locks the field and builds the bracket. This can't be undone.
          </p>
          {blockReason && (
            <p id="publish-block-reason" className="mt-3 text-sm">
              {blockReason}
            </p>
          )}
          {publishError && <p className="mt-3 text-sm text-destructive">{publishError}</p>}
          <Button
            className="arena-glow mt-4"
            disabled={publish.isPending || timing.save.isPending || blockReason !== null}
            aria-describedby={blockReason ? "publish-block-reason" : undefined}
            onClick={() => {
              setPublishError(null);
              timing.save.reset();
              publish.mutate();
            }}
          >
            {publish.isPending ? "Publishing…" : "Publish bracket"}
          </Button>
        </section>
      )}
    </div>
  );
}
