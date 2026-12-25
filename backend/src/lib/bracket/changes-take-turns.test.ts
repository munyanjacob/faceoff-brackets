import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  inBracketTurn,
  MAX_RUNNING,
  MAX_WAIT_MS,
  MAX_WAITING,
} from "./change-line";

/**
 * Every change to a draft bracket waits for its turn before it asks for a
 * database connection to save (issue #124). The API routes and Server Actions
 * are the real ones. Only sign-in, `next/cache`, the image upload and Prisma
 * are replaced.
 */
const bracket = {
  id: "bracket-1",
  creatorId: "creator-1",
  status: "DRAFT",
  scheduledStartAt: null,
  defaultRoundDurationMinutes: 60,
  roundDurationOverrides: null,
};
const item = { id: "item-1", bracketId: "bracket-1" };
/** Called when a change asks for the connection it saves with. */
const connect = vi.fn();
const upload = vi.fn();

vi.mock("@/lib/prisma", () => {
  const tx = {
    bracket: {
      findUniqueOrThrow: async () => bracket,
      update: async () => bracket,
    },
    bracketItem: {
      findFirst: async () => item,
      findMany: async () => [item, { ...item, id: "item-2" }],
      create: async () => item,
      update: async () => item,
      delete: async () => item,
    },
    round: { create: async () => ({}) },
    // The query that locks the bracket and reads its status.
    $queryRaw: async () => [{ status: "DRAFT" }],
  };
  return {
    prisma: {
      bracket: {
        findFirst: async () => bracket,
        updateManyAndReturn: async () => {
          connect();
          return [bracket];
        },
      },
      bracketItem: { findFirst: async () => item, count: async () => 2 },
      $transaction: async (run: (db: typeof tx) => Promise<unknown>) => {
        connect();
        return run(tx);
      },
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
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/app/dashboard/brackets/[id]/edit/image-upload", () => ({
  uploadBracketItemImage: async () => {
    upload();
    return "https://example.test/new.png";
  },
}));

const itemsRoute = await import("@/app/api/brackets/[bracketId]/items/route");
const itemRoute = await import(
  "@/app/api/brackets/[bracketId]/items/[itemId]/route"
);
const roundDurationRoute = await import(
  "@/app/api/brackets/[bracketId]/round-duration/route"
);
const scheduleRoute = await import(
  "@/app/api/brackets/[bracketId]/schedule/route"
);
const publishRoute = await import(
  "@/app/api/brackets/[bracketId]/publish/route"
);
const { addItem, updateItem, removeItem } = await import(
  "@/app/dashboard/brackets/[id]/edit/actions"
);
const { updateRoundDuration } = await import(
  "@/app/dashboard/brackets/[id]/edit/round-duration-actions"
);
const { updateScheduledStart } = await import(
  "@/app/dashboard/brackets/[id]/edit/scheduled-start-actions"
);
const { publishBracket } = await import(
  "@/app/dashboard/brackets/[id]/edit/publish-actions"
);

const params = {
  params: Promise.resolve({ bracketId: "bracket-1", itemId: "item-1" }),
};
const requestFor = (method: string, body?: BodyInit) =>
  new Request("http://localhost/", {
    method,
    headers: { authorization: "Bearer token" },
    body,
  });

function formData(fields: Record<string, string | File>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }
  return data;
}

const contender = () =>
  formData({
    title: "New",
    image: new File(["x"], "poster.png", { type: "image/png" }),
  });
const NO_ERROR = { error: null };
const MESSAGE = "Something went wrong. Please try again.";

const CHANGES = [
  {
    name: "adding a contender",
    uploads: 1,
    api: () => itemsRoute.POST(requestFor("POST", contender()), params),
    action: () => addItem("bracket-1", NO_ERROR, contender()),
  },
  {
    name: "editing a contender",
    uploads: 1,
    api: () => itemRoute.PATCH(requestFor("PATCH", contender()), params),
    action: () => updateItem("bracket-1", "item-1", NO_ERROR, contender()),
  },
  {
    name: "removing a contender",
    uploads: 0,
    api: () => itemRoute.DELETE(requestFor("DELETE"), params),
    action: () => removeItem("bracket-1", "item-1", NO_ERROR, new FormData()),
  },
  {
    name: "saving round lengths",
    uploads: 0,
    api: () =>
      roundDurationRoute.PATCH(
        requestFor("PATCH", '{"defaultRoundDurationMinutes":90}'),
        params
      ),
    action: () =>
      updateRoundDuration(
        "bracket-1",
        NO_ERROR,
        formData({ defaultRoundDurationMinutes: "90" })
      ),
  },
  {
    name: "saving the start time",
    uploads: 0,
    api: () =>
      scheduleRoute.PATCH(
        requestFor("PATCH", '{"startMode":"immediate"}'),
        params
      ),
    action: () =>
      updateScheduledStart(
        "bracket-1",
        NO_ERROR,
        formData({ startMode: "immediate" })
      ),
  },
  {
    name: "publishing",
    uploads: 0,
    api: () => publishRoute.POST(requestFor("POST"), params),
    action: () => publishBracket("bracket-1", NO_ERROR, new FormData()),
  },
];

describe("a change to a bracket that already has two changes running", () => {
  /** Ends the changes that are running. */
  let finish: () => void;
  let turns: Promise<unknown>[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    connect.mockClear();
    upload.mockClear();
    const running = new Promise<void>((resolve) => (finish = resolve));
    turns = Array.from({ length: MAX_RUNNING }, () =>
      inBracketTurn("bracket-1", () => running)
    );
  });
  afterEach(async () => {
    finish();
    await Promise.all(turns);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** Gives a request time to get as far as it can. */
  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  describe.each(CHANGES)("$name", ({ uploads, api, action }) => {
    it.each([
      ["API", api],
      ["Server Action", action],
    ])(
      "waits for its turn before it connects, but not to upload (%s)",
      async (_, run) => {
        let done = false;
        const result = run().finally(() => (done = true));
        await settle();
        expect(done).toBe(false);
        expect(connect).not.toHaveBeenCalled();
        expect(upload).toHaveBeenCalledTimes(uploads);

        finish();
        const reply = await result;
        expect(connect).toHaveBeenCalledTimes(1);
        if (reply instanceof Response) {
          expect(reply.ok).toBe(true);
        } else {
          expect(reply).toEqual(NO_ERROR);
        }
      }
    );

    describe.each(["the line is full", "the wait is too long"])(
      "is refused when %s",
      (reason) => {
        async function refused<T>(run: () => Promise<T>): Promise<T> {
          if (reason === "the line is full") {
            for (let i = 0; i < MAX_WAITING; i++) {
              turns.push(inBracketTurn("bracket-1", async () => {}));
            }
            return run();
          }
          const result = run();
          await settle();
          await vi.advanceTimersByTimeAsync(MAX_WAIT_MS);
          return result;
        }

        it("with 500 UNEXPECTED through the API", async () => {
          const response = await refused(api);
          expect(response.status).toBe(500);
          await expect(response.json()).resolves.toEqual({
            code: "UNEXPECTED",
            message: MESSAGE,
          });
          expect(connect).not.toHaveBeenCalled();
        });

        it("with the existing message through the Server Action", async () => {
          await expect(refused(action)).resolves.toEqual({ error: MESSAGE });
          expect(connect).not.toHaveBeenCalled();
        });
      }
    );
  });
});
