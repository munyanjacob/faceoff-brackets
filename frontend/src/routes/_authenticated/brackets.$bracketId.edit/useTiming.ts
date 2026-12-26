import { useEffect, useRef, useState } from "react";
import { useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import {
  authService,
  bracketService,
  ServiceError,
  toServiceError,
  type BracketDetail,
} from "@/services";
import { queryKeys } from "@/lib/queryKeys";
import {
  clearFinishedRequests,
  draftRequestKey,
  draftRequestOptions,
  draftRequests,
  isDraftBusy,
  refreshAfterFailure,
  shownTiming,
} from "./draftRequests";
import { timingFormFrom, timingRequests, type TimingForm } from "./timing";

/**
 * The timing on screen, shared by "Save timing" and "Publish bracket" so that
 * both save the same values.
 */
export function useTiming(bracket: BracketDetail) {
  const bracketId = bracket.id;
  const queryClient = useQueryClient();
  const fieldsRef = useRef<HTMLFieldSetElement>(null);
  // Null until something is edited, so an untouched panel follows the server.
  const [edited, setEdited] = useState<TimingForm | null>(null);

  // This page stays open when someone signs out in another tab. The site header
  // forgets the requests then, and this forgets the timing entered here.
  useEffect(() => authService.onAccountChange(() => setEdited(null)), []);

  // Re-renders on every change; the requests may predate this visit to the page.
  useMutationState({ filters: { mutationKey: draftRequestKey(bracketId) } });
  const request = draftRequests(queryClient, bracketId).at(-1);
  const form = shownTiming(request, edited, timingFormFrom(bracket));

  // An outcome already seen here isn't shown again on the next visit.
  // In development, StrictMode also runs the cleanup once on arrival and then the
  // effect again. Waiting for that keeps a failure the creator has yet to see.
  const onPage = useRef(false);
  useEffect(() => {
    onPage.current = true;
    return () => {
      onPage.current = false;
      queueMicrotask(() => {
        if (!onPage.current) clearFinishedRequests(queryClient, bracketId);
      });
    };
  }, [queryClient, bracketId]);

  /** Saves the given timing, or throws the reason it can't be saved. */
  async function saveTiming(timing: TimingForm, sameAccount = authService.holdAccount()) {
    // Browsers report text that isn't a number, such as "1e", as empty. Without
    // this check the override would be cleared although it is still on screen.
    for (const input of fieldsRef.current?.querySelectorAll("input") ?? []) {
      const round = input.dataset["round"];
      if (round && input.validity.badInput) {
        throw new ServiceError(
          "VALIDATION_ERROR",
          `Round ${round}'s duration must be a whole number of minutes.`,
          400,
        );
      }
    }

    const { roundDuration, schedule } = timingRequests(timing);
    await bracketService.updateRoundDuration(bracketId, roundDuration);
    sameAccount();
    const saved = await bracketService.updateSchedule(bracketId, schedule);

    // Cancelled first, so a refetch already under way can't bring back the old timing.
    const queryKey = queryKeys.bracket(bracketId);
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<BracketDetail>(
      queryKey,
      (current) => current && { ...current, ...saved },
    );
  }

  const save = useMutation({
    ...draftRequestOptions(bracketId, "save"),
    mutationFn: (timing: TimingForm) => saveTiming(timing),
    onError: (error) => refreshAfterFailure(queryClient, bracketId, toServiceError(error)),
  });

  /** Starts saving or publishing the timing on screen, unless either is under way. */
  function submit(mutate: (timing: TimingForm) => void) {
    if (isDraftBusy(queryClient, bracketId)) return;
    clearFinishedRequests(queryClient, bracketId);
    mutate(form);
  }

  function change(changes: Partial<TimingForm>) {
    if (isDraftBusy(queryClient, bracketId)) return;
    setEdited({ ...form, ...changes });
    clearFinishedRequests(queryClient, bracketId, "save");
  }

  return {
    form,
    change,
    submit,
    // Once saved, follow the server again. Runs only if the creator is still here.
    save: () => submit((timing) => save.mutate(timing, { onSuccess: () => setEdited(null) })),
    saveTiming,
    request,
    fieldsRef,
  };
}

export type Timing = ReturnType<typeof useTiming>;
