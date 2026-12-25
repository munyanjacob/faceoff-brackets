import type { Bracket, UpdateRoundDurationRequest, UpdateScheduleRequest } from "@/services";

/** The Timing panel's fields, holding the text exactly as typed. */
export interface TimingForm {
  defaultMinutes: string;
  /** Minutes by round number. A blank entry means the round uses the default. */
  overrides: Record<string, string>;
  startMode: "immediate" | "scheduled";
  /** A `datetime-local` value: local time to the minute, without a zone. */
  startAt: string;
  /** The stored start this form was filled from, as the API sent it. */
  storedStartAt: string | null;
}

type StoredTiming = Pick<
  Bracket,
  "defaultRoundDurationMinutes" | "roundDurationOverrides" | "scheduledStartAt"
>;

/** Shows a stored UTC time as a `datetime-local` value in the browser's time zone. */
export function toLocalInputValue(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number, length = 2) => String(value).padStart(length, "0");
  return (
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/** Turns a `datetime-local` value into UTC, or undefined if it isn't a complete time. */
function toStoredTime(local: string): string | undefined {
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function timingFormFrom(bracket: StoredTiming): TimingForm {
  const { scheduledStartAt } = bracket;
  return {
    defaultMinutes: String(bracket.defaultRoundDurationMinutes),
    overrides: Object.fromEntries(
      Object.entries(bracket.roundDurationOverrides ?? {}).map(([round, minutes]) => [
        round,
        String(minutes),
      ]),
    ),
    startMode: scheduledStartAt ? "scheduled" : "immediate",
    startAt: scheduledStartAt ? toLocalInputValue(scheduledStartAt) : "",
    storedStartAt: scheduledStartAt,
  };
}

/** Builds the two timing requests. Invalid values are passed on for the server to explain. */
export function timingRequests(form: TimingForm): {
  roundDuration: UpdateRoundDurationRequest;
  schedule: UpdateScheduleRequest;
} {
  const { startMode, startAt, storedStartAt } = form;
  // The field drops seconds and can't tell the two passes of a repeated hour
  // (clocks going back) apart, so an unchanged start is sent back as stored.
  const unchanged = storedStartAt !== null && startAt === toLocalInputValue(storedStartAt);

  return {
    roundDuration: {
      // NaN becomes null in JSON, which the server reports as missing. Number("") would be 0.
      defaultRoundDurationMinutes: form.defaultMinutes === "" ? NaN : Number(form.defaultMinutes),
      overrides: Object.fromEntries(
        Object.entries(form.overrides)
          .filter(([, minutes]) => minutes !== "")
          .map(([round, minutes]) => [round, Number(minutes)]),
      ),
    },
    schedule:
      startMode === "scheduled"
        ? { startMode, scheduledStartAt: unchanged ? storedStartAt : toStoredTime(startAt) }
        : { startMode },
  };
}
