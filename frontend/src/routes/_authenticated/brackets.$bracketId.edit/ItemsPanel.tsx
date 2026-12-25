import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { bracketService, type BracketItem, type UpsertItemInput } from "@/services";
import { queryKeys } from "@/lib/queryKeys";
import { useAsyncAction } from "@/hooks/useAsyncAction";
import { AddContenders } from "./AddContenders";
import { ALLOWED_IMAGE_MIME_TYPES, imageProblem } from "./contenderInput";
import type { ContenderQueue, QueueEntry } from "./contenderQueue";
import { ImagePicker } from "./ImagePicker";

/** Wraps a request so the page knows a contender is being saved. */
export type TrackSave = <T>(request: Promise<T>) => Promise<T>;

function EditItemForm({
  item,
  onSubmit,
  onCancel,
}: {
  item: BracketItem;
  onSubmit: (input: UpsertItemInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description ?? "");
  const [image, setImage] = useState<File | undefined>(undefined);
  const { busy, error, run } = useAsyncAction();

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => onSubmit({ title, description: description || undefined, image }));
      }}
    >
      <Input
        aria-label="Name"
        placeholder="Contender name"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Textarea
        rows={2}
        aria-label="Description (optional)"
        placeholder="Description (optional)"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <Input
        type="file"
        aria-label="Image (optional)"
        accept={ALLOWED_IMAGE_MIME_TYPES.join(",")}
        onChange={(e) => setImage(e.target.files?.[0] ?? undefined)}
      />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function ItemRow({
  item,
  locked,
  onEdit,
  onRemove,
  onReplaceImage,
}: {
  item: BracketItem;
  locked: boolean;
  onEdit: () => void;
  onRemove: () => Promise<void>;
  onReplaceImage: (image: File) => Promise<void>;
}) {
  const remove = useAsyncAction();
  const image = useAsyncAction();
  const busy = remove.busy || image.busy;
  const error = image.error ?? remove.error;

  function pickImage(file: File) {
    remove.setError(null);
    const problem = imageProblem(file);
    if (problem) image.setError(`${file.name}: ${problem}`);
    else void image.run(() => onReplaceImage(file));
  }

  return (
    <li className="arena-panel p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {item.imageUrl && (
          <img src={item.imageUrl} alt={item.title} className="h-14 w-14 rounded object-cover" />
        )}
        <div className="min-w-0 flex-1 basis-32">
          <p className="truncate font-semibold">{item.title}</p>
          {item.description && (
            <p className="truncate text-sm text-muted-foreground">{item.description}</p>
          )}
        </div>
        {!locked && (
          // Edit and Remove wait for an image save, which resends the current name.
          <div className="flex flex-wrap gap-1">
            <ImagePicker
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`${item.imageUrl ? "Replace image" : "Add image"} for ${item.title}`}
              onPick={([file]) => file && pickImage(file)}
            >
              {image.busy ? "Saving image…" : item.imageUrl ? "Replace image" : "Add image"}
            </ImagePicker>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`Edit ${item.title}`}
              onClick={onEdit}
            >
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`Remove ${item.title}`}
              onClick={() => {
                image.setError(null);
                void remove.run(onRemove);
              }}
            >
              Remove
            </Button>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 break-words text-sm text-destructive">
          {error}
        </p>
      )}
    </li>
  );
}

function FailedContenders({
  failed,
  queue,
  locked,
}: {
  failed: QueueEntry[];
  queue: ContenderQueue<BracketItem>;
  locked: boolean;
}) {
  return (
    <div className="mt-4 rounded-lg border border-destructive p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="alert" className="text-sm font-semibold text-destructive">
          {failed.length} not saved
        </p>
        {failed.length > 1 && (
          <div className="flex gap-1">
            {!locked && (
              <Button size="sm" variant="ghost" onClick={() => queue.retry()}>
                Retry all
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => queue.dismiss()}>
              Dismiss all
            </Button>
          </div>
        )}
      </div>
      <ul className="mt-2 space-y-2">
        {failed.map(({ id, contender, reason }) => (
          <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <div className="min-w-0 flex-1 basis-32">
              <p className="break-words font-semibold">{contender.title}</p>
              <p className="break-words text-sm text-destructive">{reason}</p>
            </div>
            <div className="flex gap-1">
              {!locked && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Retry ${contender.title}`}
                  onClick={() => queue.retry(id)}
                >
                  Retry
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Dismiss ${contender.title}`}
                onClick={() => queue.dismiss(id)}
              >
                Dismiss
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ItemsPanel({
  bracketId,
  locked,
  publishing,
  queue,
  entries,
  trackSave,
  onHasUnsavedNameChange,
}: {
  bracketId: string;
  locked: boolean;
  publishing: boolean;
  queue: ContenderQueue<BracketItem>;
  entries: readonly QueueEntry[];
  trackSave: TrackSave;
  onHasUnsavedNameChange: (hasText: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);

  const { data: items } = useQuery({
    queryKey: queryKeys.items(bracketId),
    queryFn: () => bracketService.listItems(bracketId),
  });

  const failed = entries.filter((entry) => entry.status === "failed");
  const saving = entries.filter((entry) => entry.status !== "failed");

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.items(bracketId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.bracket(bracketId) }),
    ]);

  async function update(itemId: string, input: UpsertItemInput) {
    const updated = await trackSave(bracketService.updateItem(bracketId, itemId, input));
    // Keep the list right even if the refetch fails: the next image change
    // resends whatever name and description are shown here.
    queryClient.setQueryData<BracketItem[]>(queryKeys.items(bracketId), (current) =>
      current?.map((item) => (item.id === updated.id ? updated : item)),
    );
    await refresh();
  }

  return (
    <section className="arena-panel p-6">
      {/* Publishing locks the field, so nothing here may change meanwhile. */}
      <fieldset disabled={publishing} className="min-w-0">
        <h2 className="text-stencil text-xl">Contenders</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {items ? `${items.length} in the field` : "Loading…"}
          {!locked && " — at least 2 are needed to publish."}
        </p>

        {!locked && (
          <AddContenders
            onAdd={(contenders) => queue.add(contenders)}
            onHasTextChange={onHasUnsavedNameChange}
          />
        )}

        <p role="status" className="mt-3 min-h-5 text-sm text-muted-foreground">
          {saving.length > 0 &&
            `Saving ${saving.length} contender${saving.length === 1 ? "" : "s"}…`}
        </p>

        {failed.length > 0 && <FailedContenders failed={failed} queue={queue} locked={locked} />}

        <ul className="mt-5 space-y-3">
          {items?.map((item) =>
            editingId === item.id && !locked ? (
              <li key={item.id} className="arena-panel p-4">
                <EditItemForm
                  item={item}
                  onCancel={() => setEditingId(null)}
                  onSubmit={async (input) => {
                    await update(item.id, input);
                    setEditingId(null);
                  }}
                />
              </li>
            ) : (
              <ItemRow
                key={item.id}
                item={item}
                locked={locked}
                onEdit={() => setEditingId(item.id)}
                onRemove={async () => {
                  await trackSave(bracketService.removeItem(bracketId, item.id));
                  await refresh();
                }}
                onReplaceImage={(image) =>
                  update(item.id, {
                    title: item.title,
                    description: item.description ?? undefined,
                    image,
                  })
                }
              />
            ),
          )}
          {saving.map(({ id, contender }) => (
            <li key={`saving-${id}`} className="arena-panel p-4 opacity-60">
              <p className="truncate font-semibold">{contender.title}</p>
              <p className="text-sm text-muted-foreground">Saving…</p>
            </li>
          ))}
        </ul>
      </fieldset>
    </section>
  );
}
