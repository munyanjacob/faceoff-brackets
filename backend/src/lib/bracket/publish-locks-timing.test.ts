import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Publishes a bracket after a timing request has checked that it is a draft,
 * but before the request saves (issue #100). The API routes, the Server Actions
 * and publishing itself are the real ones. Only sign-in, `next/cache` and
 * Prisma are replaced, and all of them share one in-memory bracket.
 */
type BracketRecord = {
  id: string;
  creatorId: string;
  status: string;
  scheduledStartAt: Date | null;
  defaultRoundDurationMinutes: number;
  roundDurationOverrides: Record<string, number>;
};

let bracket: BracketRecord;
/** Runs once, just before a request outside a transaction saves. */
let beforeSave: (() => Promise<void>) | null;
const roundCreate = vi.fn();
const revalidatePath = vi.fn();

type UpdateArgs = {
  where: Partial<BracketRecord>;
  data: Partial<BracketRecord>;
};

vi.mock("@/lib/prisma", () => {
  const matches = (where: Partial<BracketRecord>) =>
    Object.entries(where).every(
      ([key, value]) => bracket[key as keyof BracketRecord] === value
    );
  const update = async ({ where, data }: UpdateArgs) => {
    if (!matches(where)) {
      throw new Error("No record was found for an update.");
    }
    bracket = { ...bracket, ...data };
    return { ...bracket };
  };
  const runBeforeSave = async () => {
    const run = beforeSave;
    beforeSave = null;
    await run?.();
  };
  const bracketItem = {
    count: async () => 4,
    findMany: async () => ["1", "2", "3", "4"].map((id) => ({ id })),
  };
  const tx = {
    bracket: { findUniqueOrThrow: async () => ({ ...bracket }), update },
    bracketItem,
    round: { create: roundCreate },
    // The query that locks the bracket and reads its status.
    $queryRaw: async () => [{ status: bracket.status }],
  };
  return {
    prisma: {
      bracket: {
        findFirst: async ({ where }: { where: Partial<BracketRecord> }) =>
          matches(where) ? { ...bracket } : null,
        update: async (args: UpdateArgs) => {
          await runBeforeSave();
          return update(args);
        },
        updateManyAndReturn: async (args: UpdateArgs) => {
          await runBeforeSave();
          return matches(args.where) ? [await update(args)] : [];
        },
      },
      bracketItem,
      $transaction: async (run: (db: typeof tx) => Promise<unknown>) => run(tx),
    },
  };
});
vi.mock("@/lib/api/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/auth")>()),
  getAuthenticatedUserId: async () => "creator-1",
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "creator-1" } } }) },
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath }));

const roundDurationRoute = await import(
  "@/app/api/brackets/[bracketId]/round-duration/route"
);
const scheduleRoute = await import(
  "@/app/api/brackets/[bracketId]/schedule/route"
);
const publishRoute = await import(
  "@/app/api/brackets/[bracketId]/publish/route"
);
const { updateRoundDuration } = await import(
  "@/app/dashboard/brackets/[id]/edit/round-duration-actions"
);
const { updateScheduledStart } = await import(
  "@/app/dashboard/brackets/[id]/edit/scheduled-start-actions"
);

const params = { params: Promise.resolve({ bracketId: "bracket-1" }) };

function requestFor(method: string, body?: unknown) {
  return new Request("http://localhost/brackets/bracket-1", {
    method,
    headers: { authorization: "Bearer token" },
    body: JSON.stringify(body),
  });
}

function formData(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }
  return data;
}

const NO_ERROR = { error: null };
const LENGTHS_LOCKED =
  "This bracket is no longer a draft, so its round durations can't be changed.";
const START_LOCKED =
  "This bracket is no longer a draft, so its start time can't be changed.";

const saveLengths = (body: unknown) =>
  roundDurationRoute.PATCH(requestFor("PATCH", body), params);
const saveStart = (body: unknown) =>
  scheduleRoute.PATCH(requestFor("PATCH", body), params);

const REQUESTS = [
  {
    name: "new round lengths",
    message: LENGTHS_LOCKED,
    api: () =>
      saveLengths({
        defaultRoundDurationMinutes: 90,
        overrides: { "1": 15, "2": 30 },
      }),
    action: () =>
      updateRoundDuration(
        "bracket-1",
        NO_ERROR,
        formData({
          defaultRoundDurationMinutes: "90",
          "roundOverride-1": "15",
          "roundOverride-2": "30",
        })
      ),
  },
  {
    name: "a new start time",
    message: START_LOCKED,
    api: () =>
      saveStart({
        startMode: "scheduled",
        scheduledStartAt: "2999-01-01T09:00:00.000Z",
      }),
    action: () =>
      updateScheduledStart(
        "bracket-1",
        NO_ERROR,
        formData({
          startMode: "scheduled",
          scheduledStartAt: "2999-01-01T09:00",
        })
      ),
  },
  {
    name: "no start time",
    message: START_LOCKED,
    api: () => saveStart({ startMode: "immediate" }),
    action: () =>
      updateScheduledStart(
        "bracket-1",
        NO_ERROR,
        formData({ startMode: "immediate" })
      ),
  },
];

describe.each([
  {
    status: "SCHEDULED",
    scheduledStartAt: new Date("2998-01-01T09:00:00.000Z"),
  },
  { status: "ACTIVE", scheduledStartAt: null },
])(
  "a bracket that becomes $status between a timing request's check and its save",
  ({ status, scheduledStartAt }) => {
    let published: BracketRecord | null;

    beforeEach(() => {
      roundCreate.mockReset();
      revalidatePath.mockReset();
      bracket = {
        id: "bracket-1",
        creatorId: "creator-1",
        status: "DRAFT",
        scheduledStartAt,
        defaultRoundDurationMinutes: 60,
        roundDurationOverrides: { "2": 45 },
      };
      published = null;
      beforeSave = async () => {
        const response = await publishRoute.POST(requestFor("POST"), params);
        expect(response.status).toBe(200);
        published = bracket;
      };
    });

    function expectOnlyPublished() {
      expect(published).toMatchObject({
        status,
        scheduledStartAt,
        defaultRoundDurationMinutes: 60,
        roundDurationOverrides: { "2": 45 },
      });
      expect(bracket).toEqual(published);
      expect(roundCreate).toHaveBeenCalledTimes(1);
    }

    it.each(REQUESTS)(
      "refuses $name through the API with 409 NOT_DRAFT",
      async ({ api, message }) => {
        const response = await api();

        expect(response.status).toBe(409);
        await expect(response.json()).resolves.toEqual({
          code: "NOT_DRAFT",
          message,
        });
        expectOnlyPublished();
      }
    );

    it.each(REQUESTS)(
      "refuses $name through the Server Action with the existing message",
      async ({ action, message }) => {
        await expect(action()).resolves.toEqual({ error: message });
        expectOnlyPublished();
      }
    );
  }
);
