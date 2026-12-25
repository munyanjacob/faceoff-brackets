import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmationAddress, returnPage } from "./returnPage.ts";

const ORIGIN = "https://app.example.com";
const BRACKET = "/brackets/3f2b8c1e-9a4d-4c57-8e21-0b6f5d7a9c13";
const MATCHUP = `${BRACKET}/matchups/A1-b2`;
const ACCEPTED = [BRACKET, `${BRACKET}/tree`, MATCHUP, `${MATCHUP}/result`];

const REJECTED: unknown[] = [
  // Other sites
  "https://example.com/brackets/1",
  "//example.com",
  "//example.com/brackets/1",
  "/\\example.com",
  "javascript:alert(1)",
  "/brackets/..//example.com",
  "/brackets/%2e%2e//example.com",
  "/brackets/../tree",
  // The app's other pages
  "/",
  "/auth",
  "/dashboard",
  "/discover",
  "/brackets/",
  "/brackets/new",
  "/brackets/New",
  `${BRACKET}/edit`,
  // Almost a public bracket page
  BRACKET.slice(1),
  `${BRACKET}/`,
  `${BRACKET}/matchups`,
  `${BRACKET}/result`,
  `${MATCHUP}/tree`,
  `${MATCHUP}/result/more`,
  "/brackets/$bracketId",
  // Not text, or empty
  "",
  undefined,
  null,
  1,
  true,
  [],
  [BRACKET],
  {},
  { toString: () => BRACKET },
];

for (const page of ACCEPTED) {
  for (const extra of ["?a=1", "?", "#a", "#", "\n", "\r", "\u2028", "\t", " ", "%0a"]) {
    REJECTED.push(page + extra, extra + page);
  }
}

test("accepts the four public bracket pages", () => {
  for (const page of ACCEPTED) assert.equal(returnPage(page), page);
});

test("ignores anything else", () => {
  for (const value of REJECTED) assert.equal(returnPage(value), undefined, JSON.stringify(value));
});

test("the confirmation email leads to an accepted page, and otherwise to the dashboard", () => {
  for (const page of ACCEPTED) assert.equal(confirmationAddress(ORIGIN, page), ORIGIN + page);
  for (const value of REJECTED) {
    assert.equal(confirmationAddress(ORIGIN, value), `${ORIGIN}/dashboard`, JSON.stringify(value));
  }
});
