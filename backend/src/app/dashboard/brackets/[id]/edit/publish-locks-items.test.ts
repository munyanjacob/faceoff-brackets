import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * Proves issue #16's "after publishing, item add/edit/remove (#11) is no
 * longer usable, including via a direct request to the underlying
 * action/API, not just a hidden button" criterion for real, rather than by
 * code inspection alone: this calls the real (unmocked) `publishBracket`
 * from `./publish-actions.ts` to flip a bracket out of `DRAFT`, then calls
 * the real (unmocked) `addItem`/`updateItem`/`removeItem` from `./actions.ts`
 * directly - the same way a stale tab or a hand-crafted request would - and
 * asserts each is rejected.
 *
 * Only Prisma, the Supabase session lookup, `next/cache`, and the image
 * upload helper are mocked (the same infrastructure every other test in
 * this directory mocks, since they need a real Next.js/network context
 * Vitest doesn't provide). Crucially, `bracketFindFirst`/`bracketUpdate`
 * here read/write one shared mutable in-memory record used by both
 * `publish-actions.ts` and `actions.ts`, so `publishBracket`'s update is
 * actually visible to `addItem`/`updateItem`/`removeItem`'s subsequent
 * lookup - a true end-to-end proof of the lock, not two independently-mocked
 * stories.
 *
 * `./publish-actions.integration.test.ts` covers the same thing again
 * against the real, live database when one is configured.
 */
const getUser = vi.fn();
const bracketFindFirst = vi.fn();
const bracketUpdate = vi.fn();
const itemFindFirst = vi.fn();
const itemFindMany = vi.fn();
const itemCreate = vi.fn();
const itemUpdate = vi.fn();
const itemDelete = vi.fn();
const roundCreate = vi.fn();
const revalidatePath = vi.fn();
const uploadBracketItemImage = vi.fn();

type BracketRecord = {
  id: string;
  creatorId: string;
  status: string;
  scheduledStartAt: Date | null;
  defaultRoundDurationMinutes: number;
  roundDurationOverrides: unknown;
};

let bracket: BracketRecord;
let items: { id: string; bracketId: string }[];

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser },
  })),
}));

vi.mock("@/lib/prisma", () => {
  const db = {
    bracket: {
      findFirst: bracketFindFirst,
      findUniqueOrThrow: async () => ({ ...bracket }),
      update: bracketUpdate,
    },
    bracketItem: {
      findFirst: itemFindFirst,
      findMany: itemFindMany,
      create: itemCreate,
      update: itemUpdate,
      delete: itemDelete,
    },
    round: { create: roundCreate },
    // The query that locks the bracket and reads its status.
    $queryRaw: async () => [{ status: bracket.status }],
  };
  return {
    prisma: {
      ...db,
      $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
    },
  };
});

vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("./image-upload", () => ({ uploadBracketItemImage }));

const { publishBracket } = await import("./publish-actions");
const { initialPublishFormState } = await import("./publish-form-state");
const { addItem, updateItem, removeItem } = await import("./actions");
const { initialItemFormState } = await import("./item-form-state");

function formData(fields: Record<string, string | File>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }
  return data;
}

describe("publishing locks out #11's item actions for real, not just via a hidden button", () => {
  beforeEach(() => {
    getUser.mockReset();
    bracketFindFirst.mockReset();
    bracketUpdate.mockReset();
    itemFindFirst.mockReset();
    itemFindMany.mockReset();
    itemCreate.mockReset();
    itemUpdate.mockReset();
    itemDelete.mockReset();
    roundCreate.mockReset();
    revalidatePath.mockReset();
    uploadBracketItemImage.mockReset();

    getUser.mockResolvedValue({
      data: { user: { id: "creator-1" } },
      error: null,
    });

    bracket = {
      id: "bracket-1",
      creatorId: "creator-1",
      status: "DRAFT",
      scheduledStartAt: null,
      defaultRoundDurationMinutes: 60,
      roundDurationOverrides: null,
    };
    items = [
      { id: "item-1", bracketId: "bracket-1" },
      { id: "item-2", bracketId: "bracket-1" },
    ];

    // These share `bracket`/`items` across both `publishBracket` and
    // `addItem`/`updateItem`/`removeItem`'s own lookups, so a status change
    // made by one is actually visible to the other, the whole point of this
    // file.
    bracketFindFirst.mockImplementation(
      async ({ where }: { where: { id: string; creatorId: string } }) => {
        if (bracket.id === where.id && bracket.creatorId === where.creatorId) {
          return { ...bracket };
        }
        return null;
      }
    );
    bracketUpdate.mockImplementation(
      async ({ data }: { where: { id: string }; data: Partial<BracketRecord> }) => {
        bracket = { ...bracket, ...data };
        return { ...bracket };
      }
    );
    itemFindMany.mockImplementation(async () => [...items]);
    itemFindFirst.mockImplementation(
      async ({ where }: { where: { id: string; bracketId: string } }) =>
        items.find(
          (item) => item.id === where.id && item.bracketId === where.bracketId
        ) ?? null
    );
  });

  it("rejects addItem/updateItem/removeItem after a real publish flips the bracket to ACTIVE", async () => {
    const publishResult = await publishBracket(
      "bracket-1",
      initialPublishFormState,
      new FormData()
    );
    expect(publishResult).toEqual({ error: null });
    expect(bracket.status).toBe("ACTIVE");

    const addResult = await addItem(
      "bracket-1",
      initialItemFormState,
      formData({ title: "Too late" })
    );
    expect(addResult).toEqual({
      error:
        "This bracket is no longer a draft, so its items can't be changed.",
    });
    expect(itemCreate).not.toHaveBeenCalled();

    const updateResult = await updateItem(
      "bracket-1",
      "item-1",
      initialItemFormState,
      formData({ title: "Also too late" })
    );
    expect(updateResult).toEqual({
      error:
        "This bracket is no longer a draft, so its items can't be changed.",
    });
    expect(itemUpdate).not.toHaveBeenCalled();

    const removeResult = await removeItem(
      "bracket-1",
      "item-1",
      initialItemFormState,
      new FormData()
    );
    expect(removeResult).toEqual({
      error:
        "This bracket is no longer a draft, so its items can't be changed.",
    });
    expect(itemDelete).not.toHaveBeenCalled();
  });

  it("rejects addItem/updateItem/removeItem after a real publish flips the bracket to SCHEDULED", async () => {
    bracket.scheduledStartAt = new Date("2099-01-01T09:00:00.000Z");

    const publishResult = await publishBracket(
      "bracket-1",
      initialPublishFormState,
      new FormData()
    );
    expect(publishResult).toEqual({ error: null });
    expect(bracket.status).toBe("SCHEDULED");

    const addResult = await addItem(
      "bracket-1",
      initialItemFormState,
      formData({ title: "Too late" })
    );
    expect(addResult).toEqual({
      error:
        "This bracket is no longer a draft, so its items can't be changed.",
    });
    expect(itemCreate).not.toHaveBeenCalled();
  });

  it.each(["ACTIVE", "SCHEDULED"])(
    "refuses an add and an edit when the bracket becomes %s during their image upload (issue #99)",
    async (status) => {
      if (status === "SCHEDULED") {
        bracket.scheduledStartAt = new Date("2099-01-01T09:00:00.000Z");
      }
      const image = new File(["x"], "poster.png", { type: "image/png" });
      const fields = formData({ title: "Too late", image });
      const publish = () =>
        publishBracket("bracket-1", initialPublishFormState, new FormData());
      const add = () => addItem("bracket-1", initialItemFormState, fields);
      const edit = () =>
        updateItem("bracket-1", "item-1", initialItemFormState, fields);

      for (const change of [add, edit]) {
        bracket.status = "DRAFT";
        roundCreate.mockClear();
        uploadBracketItemImage.mockImplementationOnce(async () => {
          expect(await publish()).toEqual({ error: null });
          return "https://example.test/new.png";
        });

        expect(await change()).toEqual({
          error:
            "This bracket is no longer a draft, so its items can't be changed.",
        });
        expect(bracket.status).toBe(status);
        expect(roundCreate).toHaveBeenCalledTimes(1);
      }
      expect(uploadBracketItemImage).toHaveBeenCalledTimes(2);
      expect(itemCreate).not.toHaveBeenCalled();
      expect(itemUpdate).not.toHaveBeenCalled();
    }
  );
});
