# Case studies

What the [workflow](README.md) looked like in practice, taken from the public
issue threads.

## By the numbers

| Issues | Scope | Outcome |
|---|---|---|
| #1–#71 (68 closed) | MVP, then the frontend/backend split | All 68 record a QA pass; 5 of them failed QA first |
| #72–#88 (17 closed) | Code-quality cleanup | Closed with a fix summary; no QA verdict was posted |
| #69, #70 (open) | Hands-on browser testing against the live backend | Needs a person |

Issue #42 is missing because that number is a pull request.

## QA caught a data leak that met every acceptance criterion ([#7](https://github.com/munyanjacob/faceoff-brackets/issues/7))

The task was a database trigger that creates a profile row on signup. To make
it testable, the engineer added a small lookup function and flagged it as a
deviation from the issue.

QA found all acceptance criteria met, then examined the addition anyway. It
called the function with only the public API key and no session, and got a
user's email address back. Postgres lets anyone execute new functions by
default, and this one bypassed row-level security. QA returned a FAIL even
though every checkbox passed.

The engineer removed the function from the migration history and the database.
QA re-ran its own exploit against the fix before passing it.

**Takeaway:** an independent reviewer with permission to look past the
checklist found what the checklist missed.

## The engineer's self-review was wrong ([#63](https://github.com/munyanjacob/faceoff-brackets/issues/63))

The engineer audited every route against the design system, reported it clean,
and explained away one inconsistency by pointing to a similar pattern
elsewhere. QA opened that other file and found it did the opposite. The
inconsistency was real and was fixed.

**Takeaway:** QA checks claims against the code, not against the explanation.

## "Works on my machine", caught by a clean checkout ([#47](https://github.com/munyanjacob/faceoff-brackets/issues/47))

The frontend build passed for the engineer. QA ran it in a fresh checkout and
it failed: the build tool had been picking up a config file, and a package,
from the parent directory. The engineer reproduced it, pinned the config, and
QA passed the second attempt.

**Takeaway:** QA reproduces from a clean state instead of trusting a reported
result.

## Stopping to ask about a dependency ([#39](https://github.com/munyanjacob/faceoff-brackets/issues/39))

Linting was broken because the linter did not support TypeScript 7. The issue
ruled out new dependencies, so the engineer documented why no fix was possible
within the constraints and stopped. After the owner approved one package, the
engineer found that the approved approach would silently switch the production
build to an older compiler, and reported that too instead of shipping it. The
final version isolates the workaround to the lint process. The reasoning is in
[`architecture.md`](../product/architecture.md).

**Takeaway:** constraints written into the issue turned a risky shortcut into
a decision for the owner.

## Where it fell short

- **QA was not applied evenly.** The cleanup issues (#72–#88) have no recorded
  QA pass. A later review of the repo found `npm run build` in `backend/`,
  lint in both apps, and the frontend type-check all failing on `main`.
- **Nothing ran automatically.** Every check depended on an agent choosing to
  run it. [CI](../../.github/workflows/ci.yml) now runs them on every push.
- **Agents share blind spots.** No role noticed that the UI carried a
  different product name from the repo. Product-level review still needs a
  person.
