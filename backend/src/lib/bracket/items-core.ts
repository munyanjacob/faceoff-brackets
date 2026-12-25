import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { withLockedDraft } from "@/lib/bracket/publish-core";
import {
  validateBracketItemForm,
  validateNewItemId,
} from "@/app/dashboard/brackets/[id]/edit/validation";
import { uploadBracketItemImage } from "@/app/dashboard/brackets/[id]/edit/image-upload";

/**
 * The `BracketItem` add/update/remove business rules (issue #11, extended
 * by #12) shared between `../../app/dashboard/brackets/[id]/edit/
 * actions.ts`'s `addItem`/`updateItem`/`removeItem` Server Actions and
 * `../../app/api/brackets/[bracketId]/items/route.ts` +
 * `items/[itemId]/route.ts`'s REST route handlers (issue #77) - previously
 * the ownership/DRAFT-gated item lookup, validation-error mapping, and
 * image-upload-then-persist logic was re-derived in both.
 *
 * Takes the already ownership-looked-up `Bracket` row (each entry point
 * still owns its own auth/ownership lookup - see `publish-core.ts`'s
 * doc-comment for the identical reasoning) and a `FormData` - both entry
 * points already read a `BracketItem` add/edit as `FormData`
 * (`validateBracketItemForm`'s own long-standing input shape, kept as-is by
 * the REST routes via `request.formData()` since it's the natural fit for
 * an endpoint that can also carry an uploaded image file), so there's no
 * JSON-vs-FormData translation needed here.
 *
 * Each function first checks the bracket it was given, so that a late request
 * uploads nothing. It then saves through `withLockedDraft`, which checks
 * again: the bracket may have been published in the meantime (issue #99).
 */

export const IMAGE_UPLOAD_ERROR = "Failed to upload the image. Please try again.";

/** The row shape every function here needs from the owning `Bracket` -
 * inferred from `prisma.bracket.findFirst`'s own return type, the same
 * pattern `@/lib/api/require-owned-bracket`'s `OwnedBracket` and
 * `./publish-core.ts`'s `PublishableBracket` use. */
export type ItemOwningBracket = NonNullable<
  Awaited<ReturnType<typeof prisma.bracket.findFirst>>
>;

type UsedIdOutcome =
  | { kind: "itemIdConflict" }
  | {
      kind: "alreadyAdded";
      item: NonNullable<Awaited<ReturnType<typeof prisma.bracketItem.findUnique>>>;
    };

/** What adding an item with this ID must return, or null if the ID is free. */
async function findUsedId(
  bracketId: string,
  id: string
): Promise<UsedIdOutcome | null> {
  const item = await prisma.bracketItem.findUnique({ where: { id } });
  if (!item) {
    return null;
  }
  return item.bracketId === bracketId
    ? { kind: "alreadyAdded", item }
    : { kind: "itemIdConflict" };
}

type AddItemOutcome =
  | { kind: "notDraft" }
  | { kind: "validationError"; message: string }
  | UsedIdOutcome
  | { kind: "imageUploadFailed" }
  | { kind: "created"; item: Awaited<ReturnType<typeof prisma.bracketItem.create>> };

/**
 * Order mirrors both entry points exactly: DRAFT status (409/`NOT_DRAFT`)
 * -> form validation (400) -> ID already used, if one was sent -> image
 * upload, if any (502/`IMAGE_UPLOAD_FAILED`) -> create, unless the bracket
 * was published meanwhile (409/`NOT_DRAFT`). Only a validated, non-null
 * `image` triggers an upload; a rejected title never reaches this (validation
 * ran first), so a bad title can never trigger a needless upload.
 *
 * A caller that sends an `id` can safely repeat the request (issue #97): the
 * saved item comes back as it is now, whatever else the repeat contains.
 */
export async function addBracketItemCore(
  bracket: ItemOwningBracket,
  formData: FormData
): Promise<AddItemOutcome> {
  if (bracket.status !== "DRAFT") {
    return { kind: "notDraft" };
  }

  const validated = validateBracketItemForm(formData);
  if (!validated.ok) {
    return { kind: "validationError", message: validated.error };
  }
  const validatedId = validateNewItemId(formData);
  if (!validatedId.ok) {
    return { kind: "validationError", message: validatedId.error };
  }
  const { id } = validatedId;

  if (id) {
    const used = await findUsedId(bracket.id, id);
    if (used) {
      return used;
    }
  }

  let imageUrl: string | null = null;
  if (validated.data.image) {
    try {
      imageUrl = await uploadBracketItemImage(bracket.id, validated.data.image);
    } catch {
      return { kind: "imageUploadFailed" };
    }
  }

  try {
    return await withLockedDraft(bracket.id, async (tx) => {
      const item = await tx.bracketItem.create({
        data: {
          id,
          bracketId: bracket.id,
          title: validated.data.title,
          description: validated.data.description,
          imageUrl,
        },
      });
      return { kind: "created", item };
    });
  } catch (err) {
    // A simultaneous request with the same ID was saved after the check above.
    // The error ended the transaction, so the lookup has to run outside it.
    if (
      id &&
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      const used = await findUsedId(bracket.id, id);
      if (used) {
        return used;
      }
    }
    throw err;
  }
}

/**
 * Scoped to `bracketId` (never `itemId` alone), so an item id can never be
 * used to reach into a bracket the caller doesn't own, or a different bracket
 * of their own.
 */
function findItem(
  db: Prisma.TransactionClient,
  bracketId: string,
  itemId: string
) {
  return db.bracketItem.findFirst({ where: { id: itemId, bracketId } });
}

type UpdateItemOutcome =
  | { kind: "notDraft" }
  | { kind: "itemNotFound" }
  | { kind: "validationError"; message: string }
  | { kind: "imageUploadFailed" }
  | { kind: "updated"; item: Awaited<ReturnType<typeof prisma.bracketItem.update>> };

/**
 * Order mirrors both entry points exactly: DRAFT status (409) -> item
 * lookup scoped to `bracketId` (404) -> form validation (400) -> image
 * upload, if any (502) -> update, unless the bracket was published (409) or
 * the item removed (404) meanwhile.
 *
 * When no new file was chosen, `imageUrl` stays `undefined`, so the spread
 * below omits the key entirely and Prisma leaves the existing `image_url`
 * untouched - the image is optional and replacing it only happens when a
 * new file is actually uploaded.
 */
export async function updateBracketItemCore(
  bracket: ItemOwningBracket,
  itemId: string,
  formData: FormData
): Promise<UpdateItemOutcome> {
  if (bracket.status !== "DRAFT") {
    return { kind: "notDraft" };
  }
  if (!(await findItem(prisma, bracket.id, itemId))) {
    return { kind: "itemNotFound" };
  }

  const validated = validateBracketItemForm(formData);
  if (!validated.ok) {
    return { kind: "validationError", message: validated.error };
  }

  let imageUrl: string | undefined;
  if (validated.data.image) {
    try {
      imageUrl = await uploadBracketItemImage(bracket.id, validated.data.image);
    } catch {
      return { kind: "imageUploadFailed" };
    }
  }

  return withLockedDraft(bracket.id, async (tx) => {
    if (!(await findItem(tx, bracket.id, itemId))) {
      return { kind: "itemNotFound" };
    }
    const item = await tx.bracketItem.update({
      where: { id: itemId },
      data: {
        title: validated.data.title,
        description: validated.data.description,
        ...(imageUrl ? { imageUrl } : {}),
      },
    });
    return { kind: "updated", item };
  });
}

type RemoveItemOutcome =
  | { kind: "notDraft" }
  | { kind: "itemNotFound" }
  | { kind: "removed"; item: NonNullable<Awaited<ReturnType<typeof prisma.bracketItem.findFirst>>> };

/** Order mirrors both entry points exactly: DRAFT status (409) -> item
 * lookup scoped to `bracketId` (404) -> delete. */
export async function removeBracketItemCore(
  bracket: ItemOwningBracket,
  itemId: string
): Promise<RemoveItemOutcome> {
  if (bracket.status !== "DRAFT") {
    return { kind: "notDraft" };
  }

  return withLockedDraft(bracket.id, async (tx) => {
    const item = await findItem(tx, bracket.id, itemId);
    if (!item) {
      return { kind: "itemNotFound" };
    }
    await tx.bracketItem.delete({ where: { id: itemId } });
    return { kind: "removed", item };
  });
}
