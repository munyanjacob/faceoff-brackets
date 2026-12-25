import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { timingFormFrom, timingRequests, toLocalInputValue, type TimingForm } from "./timing.ts";

const originalZone = process.env["TZ"];
afterEach(() => {
  if (originalZone === undefined) delete process.env["TZ"];
  else process.env["TZ"] = originalZone;
});

function formFor(
  scheduledStartAt: string | null,
  changes: Partial<TimingForm> = {},
  roundDurationOverrides: Record<string, number> = {},
): TimingForm {
  return {
    ...timingFormFrom({
      defaultRoundDurationMinutes: 60,
      roundDurationOverrides,
      scheduledStartAt,
    }),
    ...changes,
  };
}

for (const [zone, local, utc] of [
  ["UTC", "2030-01-15T21:30", "2030-01-15T21:30:00.000Z"],
  // Both of these fall on a different date in UTC.
  ["America/New_York", "2030-01-15T21:30", "2030-01-16T02:30:00.000Z"],
  ["Asia/Kolkata", "2030-01-15T03:15", "2030-01-14T21:45:00.000Z"],
] as const) {
  test(`a start time survives saving and reloading in ${zone}`, () => {
    process.env["TZ"] = zone;
    const typed = formFor(null, { startMode: "scheduled", startAt: local });
    assert.deepEqual(timingRequests(typed).schedule, {
      startMode: "scheduled",
      scheduledStartAt: utc,
    });

    const reloaded = formFor(utc);
    assert.equal(reloaded.startMode, "scheduled");
    assert.equal(reloaded.startAt, local);
    assert.equal(timingRequests(reloaded).schedule.scheduledStartAt, utc);
  });
}

test("a start time saved in one zone shows as the same moment in another", () => {
  const utc = "2030-07-01T20:00:00.000Z";
  process.env["TZ"] = "America/New_York";
  assert.equal(toLocalInputValue(utc), "2030-07-01T16:00");
  process.env["TZ"] = "Asia/Kolkata";
  assert.equal(toLocalInputValue(utc), "2030-07-02T01:30");
});

test("an unchanged start is sent back exactly as stored", () => {
  process.env["TZ"] = "America/New_York";
  // Seconds, and the second 1:30 AM on the night the clocks go back.
  for (const utc of ["2030-01-15T10:20:33.456Z", "2030-11-03T06:30:00.000Z"]) {
    assert.equal(timingRequests(formFor(utc)).schedule.scheduledStartAt, utc);
  }
});

test("a changed start replaces the stored one", () => {
  process.env["TZ"] = "Asia/Kolkata";
  const form = formFor("2030-01-15T10:20:33.456Z", { startAt: "2030-01-16T00:00" });
  assert.equal(timingRequests(form).schedule.scheduledStartAt, "2030-01-15T18:30:00.000Z");
});

test("a missing start time is left for the server to refuse", () => {
  const form = formFor("2030-01-15T10:20:00.000Z", { startAt: "" });
  assert.deepEqual(timingRequests(form).schedule, {
    startMode: "scheduled",
    scheduledStartAt: undefined,
  });
});

test("starting on publish sends no start time", () => {
  const form = formFor("2030-01-15T10:20:00.000Z", { startMode: "immediate" });
  assert.deepEqual(timingRequests(form).schedule, { startMode: "immediate" });
});

test("round lengths are sent as numbers, without cleared overrides", () => {
  const saved = { "1": 30, "2": 45 };
  assert.deepEqual(formFor(null, {}, saved).overrides, { "1": "30", "2": "45" });
  const form = formFor(null, { defaultMinutes: "90", overrides: { "1": "", "2": "50" } }, saved);
  assert.deepEqual(timingRequests(form).roundDuration, {
    defaultRoundDurationMinutes: 90,
    overrides: { "2": 50 },
  });
});

test("invalid round lengths are passed on instead of being corrected or dropped", () => {
  const form = formFor(null, { defaultMinutes: "1.5", overrides: { "1": "0", "2": "0.5" } });
  assert.deepEqual(timingRequests(form).roundDuration, {
    defaultRoundDurationMinutes: 1.5,
    overrides: { "1": 0, "2": 0.5 },
  });
  // An empty default must not turn into 0.
  const empty = timingRequests(formFor(null, { defaultMinutes: "" }));
  assert.ok(Number.isNaN(empty.roundDuration.defaultRoundDurationMinutes));
});
