import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_BATCH_SIZE,
  MAX_IMAGE_SIZE_BYTES,
  batchLimitMessage,
  contendersFromFiles,
  imageProblem,
  parseNames,
  publishBlockReason,
  titleFromFileName,
} from "./contenderInput.ts";

function file(name: string, type = "image/png", size = 1): File {
  return new File([new Uint8Array(size)], name, { type });
}

test("parseNames gives one trimmed name per line in order", () => {
  assert.deepEqual(parseNames("  Alien \nHeat\n\tJaws\t"), ["Alien", "Heat", "Jaws"]);
});

test("parseNames handles Windows and old Mac line endings and skips blank lines", () => {
  assert.deepEqual(parseNames("Alien\r\n\r\n   \r\nHeat\rJaws\r\n"), ["Alien", "Heat", "Jaws"]);
});

test("parseNames keeps numbering, inner spacing and duplicates", () => {
  assert.deepEqual(parseNames("1. Alien\n1. Alien\nThe  Thing"), [
    "1. Alien",
    "1. Alien",
    "The  Thing",
  ]);
});

test("parseNames finds one name in a single line with a trailing newline, none in blanks", () => {
  assert.deepEqual(parseNames("Alien\r\n"), ["Alien"]);
  assert.deepEqual(parseNames(" \n \r\n"), []);
});

test("batchLimitMessage allows exactly the limit and states it above that", () => {
  assert.equal(batchLimitMessage(MAX_BATCH_SIZE, "names"), null);
  assert.match(batchLimitMessage(MAX_BATCH_SIZE + 1, "names") ?? "", /64 names .* 65/);
  assert.match(batchLimitMessage(100, "images") ?? "", /64 images .* 100/);
});

test("titleFromFileName drops only the last extension", () => {
  assert.equal(titleFromFileName("Pulp Fiction.jpg"), "Pulp Fiction");
  assert.equal(titleFromFileName("Mr. Robot.final.webp"), "Mr. Robot.final");
  assert.equal(titleFromFileName("No extension"), "No extension");
});

test("titleFromFileName never returns an empty title", () => {
  assert.equal(titleFromFileName(".png"), ".png");
  assert.equal(titleFromFileName("  .png"), ".png");
});

test("imageProblem accepts the three image types up to exactly 5MB", () => {
  for (const type of ["image/png", "image/jpeg", "image/webp"]) {
    assert.equal(imageProblem(file("a", type)), null);
  }
  assert.equal(imageProblem(file("a.png", "image/png", MAX_IMAGE_SIZE_BYTES)), null);
});

test("imageProblem explains wrong type, too large and empty", () => {
  assert.equal(
    imageProblem(file("a.gif", "image/gif")),
    "Image must be a PNG, JPEG, or WebP file.",
  );
  assert.equal(
    imageProblem(file("a.png", "image/png", MAX_IMAGE_SIZE_BYTES + 1)),
    "Image must be 5MB or smaller.",
  );
  assert.equal(imageProblem(file("a.png", "image/png", 0)), "Image file is empty.");
});

test("contendersFromFiles keeps valid files in order and names the rejected ones", () => {
  const first = file("Heat.png");
  const last = file("Alien.webp", "image/webp");
  const { contenders, rejected } = contendersFromFiles([
    first,
    file("notes.txt", "text/plain"),
    last,
  ]);
  assert.deepEqual(
    contenders.map((contender) => contender.title),
    ["Heat", "Alien"],
  );
  assert.equal(contenders[0]?.image, first);
  assert.equal(contenders[1]?.image, last);
  assert.deepEqual(rejected, [
    { name: "notes.txt", reason: "Image must be a PNG, JPEG, or WebP file." },
  ]);
});

test("publishBlockReason names every reason, and is null when nothing is outstanding", () => {
  const clear = { listLoaded: true, saving: 0, failed: 0, hasUnsavedName: false };
  assert.equal(publishBlockReason(clear), null);
  assert.match(publishBlockReason({ ...clear, listLoaded: false }) ?? "", /list has loaded/);
  assert.match(publishBlockReason({ ...clear, saving: 1 }) ?? "", /still saving/);
  assert.match(publishBlockReason({ ...clear, failed: 1 }) ?? "", /failed to save/);
  assert.match(publishBlockReason({ ...clear, hasUnsavedName: true }) ?? "", /name field/);
  assert.match(
    publishBlockReason({ listLoaded: false, saving: 1, failed: 1, hasUnsavedName: true }) ?? "",
    /list has loaded.*still saving.*failed to save.*name field/,
  );
});
