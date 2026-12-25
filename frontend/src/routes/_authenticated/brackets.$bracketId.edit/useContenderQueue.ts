import { useEffect, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { bracketService, toServiceError, type BracketItem } from "@/services";
import { queryKeys } from "@/lib/queryKeys";
import { ContenderQueue } from "./contenderQueue";

/**
 * The save queue for one bracket's new contenders. It belongs to the component
 * that calls this, which must be keyed by bracket id.
 */
export function useContenderQueue(bracketId: string) {
  const queryClient = useQueryClient();
  const [queue] = useState(
    () =>
      new ContenderQueue<BracketItem>({
        save: (contender) => bracketService.addItem(bracketId, contender),
        // Show each one straight away; refetch only once the batch is done.
        onSaved: (item) =>
          queryClient.setQueryData<BracketItem[]>(queryKeys.items(bracketId), (items) =>
            items && !items.some((existing) => existing.id === item.id) ? [...items, item] : items,
          ),
        onSettled: () => {
          void queryClient.invalidateQueries({ queryKey: queryKeys.items(bracketId) });
          void queryClient.invalidateQueries({ queryKey: queryKeys.bracket(bracketId) });
        },
        describeError: (error) => toServiceError(error).message,
      }),
  );

  // The creator has confirmed losing unsaved contenders by the time this unmounts.
  useEffect(() => {
    queue.start();
    return () => queue.stop();
  }, [queue]);

  const entries = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
  return { queue, entries };
}
