import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { bracketService, ServiceError, type BracketDetail } from "@/services";
import { queryKeys } from "@/lib/queryKeys";
import { timingFormFrom, timingRequests, type TimingForm } from "./timing";

/**
 * The timing on screen, shared by "Save timing" and "Publish bracket" so that
 * both save the same values.
 */
export function useTiming(bracket: BracketDetail) {
  const queryClient = useQueryClient();
  const fieldsRef = useRef<HTMLFieldSetElement>(null);
  // Null until something is edited, so an untouched panel follows the server.
  const [edited, setEdited] = useState<TimingForm | null>(null);
  const form = edited ?? timingFormFrom(bracket);

  /** Saves the timing on screen, or throws the reason it can't be saved. */
  async function saveTiming() {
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

    const { roundDuration, schedule } = timingRequests(form);
    await bracketService.updateRoundDuration(bracket.id, roundDuration);
    const saved = await bracketService.updateSchedule(bracket.id, schedule);

    setEdited(timingFormFrom(saved));
    // Cancelled first, so a refetch already under way can't bring back the old timing.
    const queryKey = queryKeys.bracket(bracket.id);
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueryData<BracketDetail>(
      queryKey,
      (current) => current && { ...current, ...saved },
    );
  }

  // By default a mutation started offline waits for a connection instead of failing.
  const save = useMutation({ mutationFn: saveTiming, networkMode: "always" });

  function change(changes: Partial<TimingForm>) {
    setEdited({ ...form, ...changes });
    save.reset();
  }

  return { form, change, save, saveTiming, fieldsRef };
}

export type Timing = ReturnType<typeof useTiming>;
