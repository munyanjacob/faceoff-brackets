/**
 * Pure rules for turning what a creator pastes or picks into contenders.
 * No React or service imports, so `npm test` can run it directly in Node.
 *
 * The image limits and messages mirror
 * backend/src/app/dashboard/brackets/[id]/edit/validation.ts, which stays the
 * authority. If a rule changes, change both copies.
 */

export interface NewContender {
  title: string;
  image?: File | undefined;
}

/** Most contenders one paste or one image pick can add. Not a bracket limit. */
export const MAX_BATCH_SIZE = 64;

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** One name per line, trimmed, blank lines dropped. Otherwise kept as written. */
export function parseNames(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function batchLimitMessage(count: number, noun: "names" | "images"): string | null {
  if (count <= MAX_BATCH_SIZE) return null;
  return `You can add up to ${MAX_BATCH_SIZE} ${noun} at once and this was ${count}, so nothing was added. Split it into smaller batches.`;
}

/** Why the server would refuse this image, or null if it is fine. */
export function imageProblem(file: File): string | null {
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type)) {
    return "Image must be a PNG, JPEG, or WebP file.";
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) return "Image must be 5MB or smaller.";
  // The server treats an empty file as "no image", which would silently add a
  // contender without its picture.
  if (file.size === 0) return "Image file is empty.";
  return null;
}

export function titleFromFileName(fileName: string): string {
  return fileName.replace(/\.[^.]*$/, "").trim() || fileName.trim();
}

export interface RejectedFile {
  name: string;
  reason: string;
}

/** Splits picked files into contenders to add and files to report, in pick order. */
export function contendersFromFiles(files: File[]): {
  contenders: NewContender[];
  rejected: RejectedFile[];
} {
  const contenders: NewContender[] = [];
  const rejected: RejectedFile[] = [];
  for (const file of files) {
    const reason = imageProblem(file);
    if (reason) rejected.push({ name: file.name, reason });
    else contenders.push({ title: titleFromFileName(file.name), image: file });
  }
  return { contenders, rejected };
}

/** What still stands between the creator and publishing, or null if nothing does. */
export function publishBlockReason(state: {
  /** Without the list, the creator can't see what they would be publishing. */
  listLoaded: boolean;
  saving: number;
  failed: number;
  hasUnsavedName: boolean;
}): string | null {
  const reasons: string[] = [];
  if (!state.listLoaded) reasons.push("You can publish once the contender list has loaded.");
  if (state.saving > 0) reasons.push("Contenders are still saving.");
  if (state.failed > 0) {
    reasons.push("Some contenders failed to save. Retry or dismiss them first.");
  }
  if (state.hasUnsavedName) {
    reasons.push(
      "There is text left in the contender name field. Press Enter to add it, or clear it.",
    );
  }
  return reasons.length > 0 ? reasons.join(" ") : null;
}
