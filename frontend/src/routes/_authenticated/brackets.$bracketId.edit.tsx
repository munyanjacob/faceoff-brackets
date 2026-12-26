import { useEffect, useState } from "react";
import { createFileRoute, Link, useBlocker, useNavigate, useRouter } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { LoadProblem } from "@/components/load-problem";
import { StatusPill } from "@/components/status-pill";
import {
  authService,
  bracketService,
  toServiceError,
  type BracketDetail,
  type BracketItem,
} from "@/services";
import { addLeaveGuard } from "@/lib/leaveGuard";
import { loadProblem, type LoadProblem as Problem } from "@/lib/loadProblem";
import { pageMeta } from "@/lib/pageMeta";
import { queryKeys } from "@/lib/queryKeys";
import { publishBlockReason } from "./brackets.$bracketId.edit/contenderInput";
import { isCreatorOnly } from "./brackets.$bracketId.edit/creatorOnly";
import {
  draftRequestOptions,
  refreshAfterFailure,
  storePublished,
} from "./brackets.$bracketId.edit/draftRequests";
import { ItemsPanel, type TrackSave } from "./brackets.$bracketId.edit/ItemsPanel";
import { StructurePreview } from "./brackets.$bracketId.edit/StructurePreview";
import { TimingPanel } from "./brackets.$bracketId.edit/TimingPanel";
import { useContenderQueue } from "./brackets.$bracketId.edit/useContenderQueue";
import type { TimingForm } from "./brackets.$bracketId.edit/timing";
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
  // Keyed so that contenders still being saved never carry over to another bracket.
  return <EditPage key={bracketId} bracketId={bracketId} />;
}

function EditPage({ bracketId }: { bracketId: string }) {
  const bracketQuery = useQuery({
    queryKey: queryKeys.bracket(bracketId),
    queryFn: () => bracketService.get(bracketId),
  });
  const bracket = bracketQuery.data;

  const itemsQuery = useQuery({
    queryKey: queryKeys.items(bracketId),
    queryFn: () => bracketService.listItems(bracketId),
    enabled: bracket !== undefined,
  });
  const [wasCreatorOnly, setCreatorOnly] = useState(false);
  const creatorOnly = isCreatorOnly(itemsQuery, wasCreatorOnly);
  if (creatorOnly !== wasCreatorOnly) setCreatorOnly(creatorOnly);

  if (bracket && !creatorOnly) {
    return (
      <BracketEditor
        bracket={bracket}
        items={itemsQuery.data}
        itemsProblem={loadProblem([itemsQuery])}
      />
    );
  }

  const problem: Problem | null = bracket
    ? { kind: "missing", message: "Only this bracket's creator can edit it." }
    : loadProblem([bracketQuery]);

  return (
    <div className="mx-auto max-w-4xl px-4 pb-24 pt-10">
      {!problem && <p className="text-sm text-muted-foreground">Loading…</p>}
      <LoadProblem problem={problem}>
        <Button asChild variant="outline">
          {bracket ? (
            <Link to="/brackets/$bracketId" params={{ bracketId }}>
              View public page
            </Link>
          ) : (
            <Link to="/dashboard">My brackets</Link>
          )}
        </Button>
      </LoadProblem>
    </div>
  );
}

function BracketEditor({
  bracket,
  items,
  itemsProblem,
}: {
  bracket: BracketDetail;
  /** Undefined until the contender list has loaded. */
  items: BracketItem[] | undefined;
  itemsProblem: Problem | null;
}) {
  const bracketId = bracket.id;
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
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
  const blockReason = publishBlockReason({
    listLoaded: items !== undefined,
    saving,
    failed,
    hasUnsavedName,
  });

  const hasUnsavedContenders = () => queue.getSnapshot().length > 0 || changesSaving > 0;
  const confirmLoss = (question: string) =>
    !hasUnsavedContenders() ||
    window.confirm(`Some contenders are still saving or failed to save. ${question}`);
  useBlocker({
    shouldBlockFn: () => !confirmLoss("If you leave now, they may be lost. Leave anyway?"),
    enableBeforeUnload: hasUnsavedContenders,
  });
  // Added again after every render, so that it sees the current state.
  useEffect(() =>
    addLeaveGuard(() => {
      if (!confirmLoss("If you sign out now, they may be lost. Sign out anyway?")) return false;
      // Signing out takes a moment, and this page stays open until it is done.
      queue.stop();
      return true;
    }),
  );

  const publish = useMutation({
    ...draftRequestOptions(bracketId, "publish"),
    // Publishing can't be undone, so it uses the timing on screen, saved or not.
    // An unchanged start is sent too: only saving checks that it is still ahead.
    mutationFn: async (form: TimingForm) => {
      // Three requests, all for the account that pressed the button.
      const sameAccount = authService.holdAccount();
      await timing.saveTiming(form, sameAccount);
      sameAccount();
      return bracketService.publish(bracketId);
    },
    onError: (error) => refreshAfterFailure(queryClient, bracketId, toServiceError(error)),
    onSuccess: async (published) => {
      await storePublished(queryClient, published);
      // This also runs after leaving the page, which must not move the creator again.
      if (router.latestLocation.pathname === `/brackets/${bracketId}/edit`) {
        navigate({ to: "/brackets/$bracketId", params: { bracketId } });
      }
    },
  });

  // Not `publish.isPending`: publishing may have started on an earlier visit to this page.
  const publishRequest = timing.request?.kind === "publish" ? timing.request : undefined;
  const publishing = publishRequest?.status === "pending";

  // The API accepts changes to drafts only.
  const locked = bracket.status !== "DRAFT";

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 pb-24 pt-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="wrap-anywhere">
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
        items={items}
        problem={itemsProblem}
        locked={locked}
        publishing={publishing}
        queue={queue}
        entries={entries}
        trackSave={trackSave}
        onHasUnsavedNameChange={setHasUnsavedName}
      />
      <StructurePreview items={items} />
      {!locked && <TimingPanel items={items} timing={timing} />}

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
          {publishRequest?.status === "error" && (
            <p className="mt-3 text-sm text-destructive">
              {toServiceError(publishRequest.error).message}
            </p>
          )}
          <Button
            className="arena-glow mt-4"
            disabled={timing.request?.status === "pending" || blockReason !== null}
            aria-describedby={blockReason ? "publish-block-reason" : undefined}
            onClick={() => timing.submit(publish.mutate)}
          >
            {publishing ? "Publishing…" : "Publish bracket"}
          </Button>
        </section>
      )}
    </div>
  );
}
