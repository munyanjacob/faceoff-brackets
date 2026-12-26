# Faceoff Brackets — Backend/Frontend Split & Frontend Rework Specification

**Status:** Implemented (issues #44-#67; reconciled against the shipped code in issue #68 — see §9 for how every open decision below actually landed).
**Audience:** A frontend-development agent (human or AI) redesigning the UI, and whoever implements the `backend/` extraction this spec assumes. Now also the reference for how `backend/` (Next.js, `backend/src/app/api/**/route.ts`) and `frontend/` (TanStack Start) actually work, post-split.
**Companion file:** [`openapi.yaml`](./openapi.yaml) in this same folder — the machine-readable API contract this document describes in prose. The two must be kept in sync; `openapi.yaml` is the source of truth for exact request/response shapes, this document is the source of truth for *why* and for the business rules that don't fit in a schema.

This document originally reverse-engineered the single pre-split Next.js app (server actions + server-rendered pages) into the plan that issues #44-#67 then executed:

1. A **`backend/`** service: the REST API in `openapi.yaml`, owning Prisma/Postgres, Supabase Storage (service-role), the round-advancement cron job, and all business-rule enforcement.
2. A **`frontend/`** app: a new UI, free to be redesigned from scratch, that talks to the backend exclusively through a **services layer** (one module per resource area, cataloged in §7) plus Supabase Auth directly (see §6 for why).
3. A **`docs/`** folder (this file + `openapi.yaml`), the shared contract both sides build against.

That plan has since shipped as described. §1-§8 below are largely unchanged from the original analysis (the business rules and contract they describe are what got built); where the split forced a real decision instead of a mechanical port, it's called out in **§9 Decisions & Open Questions**, which issue #68 updated to record what was actually decided, with the deciding issue number, rather than leaving those as open questions.

---

## 1. What this application does (product summary)

A timed, head-to-head bracket/tournament voting app. A signed-in creator builds a bracket from manually-entered items (title + optional description + optional image), configures visibility, voting-account requirements, round durations, and start timing, then publishes it. Voters (who may or may not need an account, per the creator's choice) vote on one item per matchup, optionally with a comment. Rounds close automatically on a timer; winners advance; ties trigger a short revote, then a random tie-break; the bracket ends with a single champion. Full product rules: `docs/product/plan.md`.

The current UI is the unmodified `create-next-app` scaffold plus minimal unstyled server-rendered forms — there is no design system to preserve. The frontend agent has full visual/UX latitude; what must be preserved is the **behavior**: every validation rule, error message, state transition, and timing rule cataloged below.

---

## 2. Current architecture (what's being split apart)

Single Next.js 16 (App Router) app, `src/app/`. Every mutation is a Server Action (`"use server"` files); every read is a Server Component doing a direct `prisma` query at render time — there is no existing REST/JSON API. Auth is Supabase Auth via `@supabase/ssr`, session carried in cookies, refreshed on every request by `src/proxy.ts`. Anonymous (no-account) voting is identified by an HMAC-signed, httpOnly cookie (`voter_id`) minted by the vote action itself. Images upload to Supabase Storage using the **service-role key** from server-only code — ownership is enforced entirely at the application layer (Prisma bypasses Postgres RLS; the Storage bucket has no anon/authenticated insert policy).

Stack (pinned in `docs/product/architecture.md`, not to be changed without asking, per `AGENTS.md`):
- Next.js 16.5.3, TypeScript 7.0.2, React 19.2.8
- Prisma 7.10.0 + `@prisma/adapter-pg` against Postgres 17 (Supabase-hosted)
- Supabase Auth (`@supabase/supabase-js` 2.116.0, `@supabase/ssr` 0.12.7) + Supabase Storage
- No validation library is actually installed despite `architecture.md` mentioning Zod — all validation in the current code is hand-rolled (`validation.ts` files per feature).
- Tailwind CSS 4.3.3 (present, essentially unused beyond scaffold defaults)

This spec does not require abandoning this stack for the backend — `backend/` can simply be "the same Next.js app, minus the pages, plus Route Handlers instead of Server Actions." That is the path of least resistance and is what §8 assumes. The frontend is free to be a new Next.js app, a Vite SPA, or anything else that can call a JSON API and hold a Supabase session — that choice is explicitly left to whoever builds `frontend/`, not decided here.

---

## 3. Data model

Source of truth: `prisma/schema.prisma`. Reproduced here for the frontend agent, who won't have direct DB access.

### Entities

**Profile** — mirrors a Supabase `auth.users` row (created by a DB trigger on signup, not app code).
- `id` (string, = Supabase auth user id), `email` (unique), `displayName` (nullable), `createdAt`

**Bracket**
- `id` (uuid), `creatorId` → Profile, `title`, `description` (nullable)
- `visibility`: `PUBLIC | PRIVATE`
- `votingRequirement`: `ACCOUNT_REQUIRED | ANONYMOUS_ALLOWED`
- `defaultRoundDurationMinutes` (int, NOT NULL, no DB default — see §9.1 on the `60`-minute creation placeholder)
- `roundDurationOverrides` (nullable JSON: `Record<roundNumber, minutes>`, e.g. `{"3": 2880}` overrides only round 3)
- `scheduledStartAt` (nullable datetime; `null` = start immediately on publish)
- `status`: `DRAFT | SCHEDULED | ACTIVE | COMPLETED`
- `createdAt`, `publishedAt` (nullable, set at publish time)

**BracketItem**
- `id`, `bracketId`, `title`, `description` (nullable), `imageUrl` (nullable), `seed` (nullable int, currently unused by any read path), `createdAt`
- Unique on `(bracketId, seed)`

**Round**
- `id`, `bracketId`, `roundNumber` (1-based), `durationMinutes`, `startsAt` (nullable), `endsAt` (nullable), `status`: `PENDING | ACTIVE | COMPLETED`

**Matchup**
- `id`, `roundId`, `itemAId` (nullable), `itemBId` (nullable — `null` means this is a bye), `winnerItemId` (nullable), `status`: `PENDING | ACTIVE | TIE_BREAKER | COMPLETED`, `tieBreakerEndsAt` (nullable)

**Vote**
- `id`, `matchupId`, `itemId`, `userId` (nullable), `anonymousVoterIdentifier` (nullable), `comment` (nullable, ≤500 chars), `phase`: `ORIGINAL | TIE_BREAKER` (default `ORIGINAL`), `createdAt`
- Unique on `(matchupId, userId, phase)` and `(matchupId, anonymousVoterIdentifier, phase)` — one vote per identity per matchup **per phase**, enforced at the DB level. This is the actual source of truth against race conditions; the API's "did I already vote" checks are a courtesy, not the guarantee.

### Entity-relationship summary

```
Profile 1──* Bracket 1──* BracketItem
                │              │
                │              ├──(itemA)──┐
                1──* Round 1──* Matchup ────┤
                                │  (itemB)──┘
                                │
                                1──* Vote *──1 BracketItem
                                              *──1 Profile (nullable)
```

---

## 4. Domain state machines & business rules

This is the part a redesigned UI must not get wrong — it's the actual product logic, currently spread across 6+ files.

### 4.1 BracketStatus

`DRAFT → SCHEDULED | ACTIVE → COMPLETED`. No transition ever goes backward (no un-publish, no re-opening a completed bracket).

- **Created** as `DRAFT`.
- **`DRAFT → SCHEDULED`**: publish with a future `scheduledStartAt` set.
- **`DRAFT → ACTIVE`**: publish with no scheduled start (immediate).
- **`SCHEDULED → ACTIVE`**: cron-driven, when `scheduledStartAt` is in the past (see §4.5).
- **`ACTIVE → COMPLETED`**: when closing a round leaves exactly one winner (the champion).

**Locking rule:** once a bracket leaves `DRAFT`, its structure is permanently locked — items can no longer be added/edited/removed, round durations can't change, the scheduled start can't change, and publish can't be re-run. Every one of these actions independently re-checks `status === DRAFT` server-side on every call — never trust that the UI only rendered the control while it was valid.

### 4.2 RoundStatus

`PENDING → ACTIVE → COMPLETED`. Round 1 is created `PENDING` (scheduled bracket) or `ACTIVE` (immediate). Every later round is created directly `ACTIVE` (never `PENDING` — only round 1 can be gated on a scheduled start). A round stays `ACTIVE` while any of its matchups is in a tie-breaker, even past its own `endsAt` — round-level closing waits for every matchup to resolve.

### 4.3 MatchupStatus

`PENDING → ACTIVE → (TIE_BREAKER →) COMPLETED`, or a **bye** shortcut straight to `COMPLETED` at creation time (no vote ever happens on a bye).

- **Bye** (`itemBId === null`): created `COMPLETED` immediately, `winnerItemId` = the lone item.
- **Non-bye, round 1 of a scheduled bracket**: created `PENDING` (visible, not yet votable).
- **Non-bye, everything else**: created `ACTIVE`.
- **`PENDING → ACTIVE`**: bulk-flipped when the bracket's scheduled start arrives (§4.5).
- **`ACTIVE → COMPLETED`**: round closes, `determineWinner` finds a strict majority.
- **`ACTIVE → TIE_BREAKER`**: round closes, vote counts equal (including 0–0). Sets `tieBreakerEndsAt = now + max(round.durationMinutes × 60,000ms × 0.25, 3,600,000ms)` — **exactly 25% of the round's duration, minimum 1 hour, no maximum**.
- **`TIE_BREAKER → COMPLETED`**: `tieBreakerEndsAt` passes; tallies **only** `TIE_BREAKER`-phase votes; still tied → uniform random pick between the two items.

Votable statuses (i.e. a vote button should render): `ACTIVE` and `TIE_BREAKER` only. `PENDING` and `COMPLETED` are never votable.

### 4.4 VotePhase

Set by the backend from the matchup's status **at the moment the vote is cast**, never accepted from the client: `TIE_BREAKER` if the matchup is currently `TIE_BREAKER`, else `ORIGINAL`. This is what lets one voter cast one original vote and, independently, one tie-breaker revote on the same matchup.

### 4.5 Round-advancement engine (currently a cron job; must stay a backend-owned background process)

A single scheduled job (today: `GET /api/cron/advance-rounds`, `Authorization: Bearer <CRON_SECRET>`, exact string comparison, 401 on any mismatch or unset secret) runs three independent sweeps every invocation, each isolated so one failure doesn't block the others:

1. **Expired active rounds** (`Round.status = ACTIVE AND endsAt < now`) → evaluate each:
   - Tally votes per item per undecided matchup (`Vote.count`, both phases — a matchup reaching this branch shouldn't have tie-breaker votes yet, but the count isn't phase-filtered here).
   - Decisive → matchup `COMPLETED` + `winnerItemId`.
   - Tied → matchup `TIE_BREAKER` + `tieBreakerEndsAt` per the formula above; **the round does not close** while any matchup is `TIE_BREAKER`.
   - Once every matchup in the round is `COMPLETED`: round → `COMPLETED`. If exactly one winner across the round → bracket → `COMPLETED` (champion decided), else create round `N+1` (`ACTIVE`, `startsAt = now`, `endsAt = now + durationMinutes`, duration from `roundDurationOverrides[N+1]` else the bracket default) by pairing winners in bracket order — the same bye-generation algorithm as round 1 applies defensively (shouldn't trigger in practice since elimination halves the field each round, but isn't assumed).
   - "Bracket order" = `itemA.createdAt` ascending. There's no explicit seed/ordinal column consumed by this logic — a winning item's pairing position next round is inherited from its own original `createdAt`, not recomputed. **The API design must preserve an equivalent explicit ordering signal** (see §9.3).
2. **Expired tie-breakers** (`Matchup.status = TIE_BREAKER AND tieBreakerEndsAt < now`) → resolve via §4.3's tie-breaker-phase tally + random fallback, then re-run the round-closing check (resolving the last open tie-breaker may close the round).
3. **Due scheduled brackets** (`Bracket.status = SCHEDULED AND scheduledStartAt < now`) → bracket → `ACTIVE`; round 1 → `ACTIVE`, with `endsAt` **recomputed from the actual transition time** (not the original `scheduledStartAt`), so a late cron run doesn't shorten the round; every `PENDING` matchup in round 1 → `ACTIVE` (byes are already `COMPLETED` and untouched).

All three sweeps are idempotent against being re-run on stale data (e.g. resolving a tie-breaker twice, or starting an already-`ACTIVE` bracket, is a safe no-op) — this matters because a real cron scheduler can retry or double-fire.

### 4.6 Bracket generation / bye algorithm

Pure, framework-free logic (`generateFirstRound`) — port it verbatim to the frontend for the "preview structure" UI (see §9.2 for why this must not be reimplemented independently):

1. `bracketSize` = smallest power of 2 ≥ item count. Throws for fewer than 2 items.
2. `byeCount = bracketSize − itemCount`.
3. The first `byeCount` items (in creation order) each get a bye.
4. Remaining items pair up consecutively in creation order: `(items[byeCount], items[byeCount+1])`, `(items[byeCount+2], items[byeCount+3])`, …

### 4.7 Voting rules (`POST` a vote)

In order, every check below is a real, independent server-side re-check — never trust that the client only ever showed a reachable vote button:

1. Matchup must exist.
2. `itemId` must be one of the matchup's two items.
3. The matchup's round must be `ACTIVE` (not `PENDING`/`COMPLETED`).
4. The matchup itself must be votable (`ACTIVE` or `TIE_BREAKER`).
5. Voter identity resolution:
   - Signed in → identity = `userId`.
   - Not signed in, bracket requires an account (`votingRequirement = ACCOUNT_REQUIRED`) → rejected.
   - Not signed in, anonymous allowed → identity = a signed, httpOnly cookie value (minted on first vote if absent; existing invalid/tampered/unsigned cookie is treated as absent, silently re-minted — never a hard error).
6. If a vote already exists for this identity+matchup+phase → **not an error**: respond as if the vote succeeded, returning the *existing* choice (including the correct behavior when a genuine race loses to the DB's unique constraint — recover by re-reading the winning row, don't surface the constraint violation).
7. Rate limit: this identity has cast ≥20 votes (any matchup, any bracket) in the trailing 10 minutes → rejected. Only counted once steps 1–6 confirm this would be a genuinely new insert (resubmitting an already-voted matchup never counts against the limit).
8. Comment (optional): trimmed; whitespace-only → stored as `null`; over 500 characters → rejected.
9. Insert the vote; on success, the caller's client-side cache for this bracket and this matchup must be invalidated/refetched (no more automatic Next.js `revalidatePath` once split — see §8.3).

Exact current user-facing error strings (preserve unless the product owner asks to change copy — see the mapping table in §7.3 for the code these map to in the new API):

| Case | Message |
|---|---|
| Matchup doesn't exist | `This matchup no longer exists.` |
| `itemId` isn't in the matchup | `That's not a valid choice for this matchup.` |
| Round not active | `Voting has closed for this round.` |
| Matchup not in a votable status | `Voting isn't open for this matchup.` |
| Account required, not signed in | `Sign in to vote on this bracket.` |
| Rate limited | `You've cast a lot of votes very quickly - please wait a few minutes and try again.` |
| Comment too long | `Comments can be at most 500 characters.` |
| Any unexpected failure | `Something went wrong. Please try again.` |

### 4.8 Validation rules (creator-side forms)

**Create bracket**: `title` required (trimmed non-empty) → else `Title is required.`; `visibility` must be `PUBLIC`/`PRIVATE` → else `Choose a visibility: Public or Private.`; `votingRequirement` must be `ACCOUNT_REQUIRED`/`ANONYMOUS_ALLOWED` → else `Choose whether voting requires an account.`; `description` optional, trimmed, empty → `null`.

**Bracket item** (add/edit): `title` required → else `Title is required.`; `description` optional, trimmed, empty → `null`; `image` optional file — must be PNG/JPEG/WebP (`Image must be a PNG, JPEG, or WebP file.`), ≤5MB (`Image must be 5MB or smaller.`); an empty/zero-size file input is treated as "no file chosen," not an error.

**Round duration**: `defaultRoundDurationMinutes` required, positive integer minutes (`Default round duration is required.` / `Default round duration must be a positive number of minutes.`); per-round overrides keyed by **absolute round number** (1, 2, 3…, never a name like "Final" — display names are a pure derived hint: `Final` if it's the last round, `Semifinal` if it's second-to-last and there are ≥2 rounds, else no hint), each optional, and if present must be a positive whole number of minutes (`Round {n}'s duration must be a whole number of minutes.` / `Round {n}'s duration must be a positive number of minutes.`). The valid round-number range is always recomputed server-side from the bracket's *current* item count (`⌈log2(itemCount)⌉`) — never trust a client-supplied total-rounds value.

**Scheduled start**: mode is either `immediate` or `scheduled`. Immediate mode never validates the datetime field at all (it's ignored). Scheduled mode requires a real parseable date/time (`A scheduled start requires a valid date and time.`) strictly after the current server time (`The scheduled start time must be in the future.`). See §9.4 for a timezone caveat the new API should fix rather than carry forward.

### 4.9 Authorization pattern (creator-owned resources)

Every creator-mutating endpoint re-derives the caller's identity from their auth token and looks the bracket up **scoped to `id AND creatorId = caller`** — never by `id` alone. Not found *or* not owned → **404**, not 403 (don't leak whether a bracket with that id exists to a non-owner). A bracket that exists and is owned but in the wrong state (e.g. not `DRAFT`) is a different case — that's a **409**-style business error with its own specific message (see the table in §4.1), not a 404. Item lookups are additionally scoped to the parent bracket id, so an item id can't be reused across brackets even by the same creator.

### 4.10 Anti-abuse / anonymous-identity design (must be preserved)

- The anonymous voter cookie is HMAC-SHA256 signed (`id.hexSignature`) with a server-only secret, `httpOnly`, and verified with a timing-safe comparison — a voter cannot hand-edit the cookie to impersonate a different identity or reset their own rate-limit/vote-history without the signing secret. A missing or invalid-signature cookie is *not* an error; it's treated as "first-time voter," which mints and signs a fresh one. This is an accepted, documented gap (clearing cookies resets identity) — not something the new backend needs to close, just preserve as-is.
- The 20-votes-per-10-minutes rate limit is deliberately generous for real usage and only meaningfully blunts scripted abuse; it is **not** meant to be airtight (see the file comment in the current code for the full reasoning) — don't tighten it without a product decision.

---

## 5. Screen / route inventory

For the frontend agent designing the new UI. Each entry: current route, who can see it, what data it needs (→ services layer call from §7), and current gaps worth deliberately improving (the product rules are fixed; the *presentation* is wide open).

| Route (current) | Audience | Data needed | Current UI honesty check |
|---|---|---|---|
| `/` | anyone | none | Unmodified scaffold — total blank slate for the new frontend's landing/marketing page. |
| `/signup` | signed-out | — | Redirects away if already signed in. |
| `/login` | signed-out | — | Same. |
| `/dashboard` | signed-in (creator) | `bracketService.listMine()` | Lists **only the caller's own brackets**, grouped Drafts/Scheduled/Active/Completed, every group always shown (even empty, with a "No … yet." message). Click-through: Draft/Scheduled → edit page; Active/Completed → public bracket page. |
| `/dashboard/brackets/new` | signed-in | `bracketService.create()` | One form: title, description, visibility, voting requirement. |
| `/dashboard/brackets/:id/edit` | signed-in creator, owner only | `bracketService.get()`, `.listItems()`, `.updateRoundDuration()`, `.updateSchedule()`, `.addItem/.updateItem/.removeItem()`, `.publish()` | The "everything" screen: item CRUD w/ image upload, round-duration config (only while ≥2 items exist do overrides make sense — but is enterable regardless), scheduled-start toggle, a read-only "preview structure" (bye/pairing preview, computed live from current items), and the publish action (only offered once ≥2 items exist). All controls disabled/hidden once not `DRAFT`. |
| `/brackets/:id` | anyone (public link) | `votingService.getVotableMatchups()` | Not a real page in the new design necessarily — today it's a redirect hub: 0 votable matchups shows a status message, exactly 1 auto-navigates to the matchup page, >1 shows a plain list of links. The frontend can collapse this into client-side routing logic rather than a distinct screen. |
| `/brackets/:id/matchups/:matchupId` | anyone | `votingService.getMatchup()`, `votingService.castVote()`; to check for the creator and remove comments, `bracketService.isOwner()`, `.removeComment()` | The actual voting screen — two items side by side, a live countdown, an optional comment field, one **Vote** button, and (only once you've voted) both items' vote counts. Choosing an item only selects it; pressing **Vote** casts the vote with any comment. An unsent selection and comment are kept when a tie-breaker starts; the form starts empty only if the page was showing the visitor's vote. Below that, the comments left so far are listed per item, newest first, without the voters' names; they are visible to everyone while the matchup is open, before voting and without signing in. The bracket's creator also gets a **Remove** button on each comment. This is the dominant screen of the product — per the product philosophy, voting should be the most prominent action in the whole app. |
| `/brackets/:id/matchups/:matchupId/result` | anyone | `resultsService.getMatchupResult()`; to check for the creator and remove comments, `bracketService.isOwner()`, `.removeComment()` | Shown once a matchup is decided: winner/loser panels with vote totals, a "decided by tie-breaker" banner when applicable, and a comment list, where the bracket's creator gets a **Remove** button on each comment. Bye matchups get a distinct "no voting took place" variant. |
| `/brackets/:id/tree` | anyone | `resultsService.getBracketTree()` | Full tournament visualization across every round (including not-yet-reached rounds shown as placeholders), plus a champion banner with final tally once completed. |
| `/discover` | anyone | `discoveryService.listPublic()` | Three fixed sections — Recent (published, not yet started), Active, Completed — public brackets only, newest-published first, no algorithmic ranking (explicitly out of scope per the product doc). |

---

## 6. Auth & identity model for the split (Decision)

**Decision: the frontend talks to Supabase Auth directly** (via the `supabase-js` browser client), not through the new backend. The backend only ever *verifies* a bearer token; it never issues or manages sessions itself.

Why: Supabase already owns the credential store, password rules, email confirmation flow, and session refresh entirely outside this app's database — proxying it through a custom backend would mean re-implementing session/token refresh logic for no product benefit. This also means **there is no `/auth/*` path in `openapi.yaml`** — that surface belongs to Supabase's own API, which the frontend calls with the public anon key exactly as `src/lib/supabase/client.ts` does today.

What the frontend's `authService` (§7.1) must still replicate, because it's genuine business logic currently living in this app's server actions, not Supabase's:

| Case | Current behavior | Where it must move |
|---|---|---|
| Login, rejected by Supabase (any reason) | Always the generic `Incorrect email or password.` — never Supabase's raw error, to avoid confirming an email is registered. | `authService.login()` returns this fixed string for any final rejection. |
| Login or signup, not decided by Supabase (it can't be reached or has a server error; for login also "too many requests" or 409) | `Something went wrong. Please try again.` This doesn't reveal whether an email is registered either. | `authService.login()` and `authService.signup()`. |
| Signup, email already registered+confirmed | Supabase's `signUp()` doesn't error for this — it returns a user with `identities: []`. Detected explicitly and turned into `This email is already registered. Try logging in instead.` | `authService.signup()` must inspect `data.user.identities.length === 0` itself. |
| Signup, genuine new account | `Check your email to confirm your account before logging in.` | Same. If email confirmation is turned off, `signUp()` returns a session and there is no message. |
| Signup, Supabase-side rejection (e.g. weak password) | Supabase's raw `error.message` is shown as-is (this is the one path that *isn't* genericized). | Same passthrough. |

**Checking the sign-in before a signed-in page.** Before opening `/dashboard`, `/brackets/new` or `/brackets/{id}/edit`, the frontend asks Supabase whether the stored sign-in is valid (`authService.checkSignIn()`). There are two ways this can go wrong:

- **Not signed in.** No sign-in is stored, or Supabase answers that it is no longer valid: `AuthSessionMissingError`, or an `AuthApiError` with a 4xx status other than 408, 409 and 429. A rejected sign-in is removed from this browser, and the sign-in page opens. A sign-in that has replaced it meanwhile, for example from another tab, is kept and checked instead.
- **Couldn't check.** Any other error, for example because Supabase can't be reached, has a server error, answers "too many requests" or answers 409 (two renewals of the same sign-in collided). The stored sign-in stays, and so does the address. The page shows `We couldn't check whether you're signed in. Please try again.` with a **Try again** button. If the browser is offline, it shows the usual offline message instead, and checks again by itself once the connection is back.

`meansNotSignedIn()` in `frontend/src/lib/signInCheck.ts` tells the two apart. If another tab has renewed the sign-in first, the frontend asks again instead of showing the message. See `checkedUser()` in `frontend/src/lib/storedSignIn.ts`.

**Renewing an expired sign-in.** When this fails, Supabase's client deletes the stored sign-in and sends `SIGNED_OUT` to every tab, unless the status is one that it treats as temporary. 408, 409, 429 and 507, for example, are not. `renewalAnswer()` in `frontend/src/lib/signInRenewal.ts` therefore turns every answer into a 503 that neither contains a new sign-in nor rejects the old one. A rejection is JSON with a 4xx status other than 408, 409 and 429. While the old sign-in can still be used, answers are not changed, because the client then keeps using that one.

If the stored sign-in was due for renewal, Supabase's client retries for up to about 30 seconds, and then reuses a failed answer for up to a minute. **Try again** can show the message again during that time. A renewal that gets no answer is given up after 15 seconds, which counts as a failed try.

**While an expired sign-in can't be renewed.** The person isn't treated as signed out, because the sign-in is still stored and may work again later:

- **Requests that need the sign-in wait for the renewal.** If it fails, nothing is sent, and the service function throws `SIGN_IN_UNCHECKED` with the message above. The pages show it where they show other errors, and what was entered stays. These requests are everything in `bracketService` except `get()`, and `getMatchup()` and `castVote()` in `votingService`. A vote is therefore never stored for the browser instead of the account while the sign-in may still be valid.
- **Requests for what everyone sees don't wait** and are sent without the sign-in: `bracketService.get()`, `votingService.getVotableMatchups()`, `resultsService` and `discoveryService`.
- **The site header** shows **My brackets** and **Sign out** as long as a sign-in is stored, also before it has been checked. It shows **Sign in** once Supabase has rejected the sign-in, or after signing out in any tab.
- **The sign-in page** shows the form, and only moves on once a sign-in has been checked or someone signs in.

**A request is only sent for the account that made it.** While it waits for the sign-in, someone can sign out or in, also in another tab. If the account is then no longer the same, including someone signing in where nobody was, nothing is sent and the service function throws `SIGN_IN_UNCHECKED`. A renewal of the same account's sign-in changes nothing. An action with several requests (saving the timing, publishing, and adding several contenders) checks this before each of them. A request already sent is not recalled. Two cases differ: once Supabase has rejected the sign-in, a request is sent without it, and on opening a confirmation link, requests are for the account that the link signs in.

**Signing out.** **Sign out** waits up to 2 seconds for a renewal, if one is needed, and up to 2 seconds for Supabase to end the sign-in. This normally signs the account out on its other devices too. If the renewal fails or takes longer, the app removes the stored sign-in itself and sends `SIGNED_OUT` to every tab, because Supabase's client would keep it. Other devices then stay signed in. A renewal that finishes later doesn't bring the sign-in back, and a request that was still waiting for it in that tab isn't sent, also if the same account has signed in again. See `frontend/src/lib/storedSignIn.ts`.

**Return page after signing in.** A visitor who signs in or creates an account from a bracket's public pages goes back to the page they came from. **Sign in** in the site header and on the voting page put that page in the sign-in page's address, as `/auth?returnTo=/brackets/{id}/matchups/{matchupId}`. Without a return page, signing in leads to `/dashboard`.

Anyone can send out a sign-in link with a different return page, so only these four are accepted, as a path without a domain:

- `/brackets/{id}`
- `/brackets/{id}/tree`
- `/brackets/{id}/matchups/{matchupId}`
- `/brackets/{id}/matchups/{matchupId}/result`

`returnPage()` in `frontend/src/lib/returnPage.ts` matches the whole value against these. IDs contain only letters, digits and hyphens, and `/brackets/new` is not a bracket. Anything else, including one of these paths with a query string or `#` added, is ignored without an error.

- Before opening the return page, the sign-in page drops the cached data, which was loaded while signed out. It also replaces itself in the browser history, so that Back doesn't lead to the form.
- The link in the confirmation email opens the return page itself, after the same check, or `/dashboard` without one. If the link has expired, the page still opens and the visitor can sign in from there.
- If email confirmation is turned off in Supabase, creating an account signs the visitor in and opens the return page.

**Authenticated calls to the backend** (creator-only endpoints) send `Authorization: Bearer <supabase access token>`. The backend verifies it against Supabase (e.g. `supabase.auth.getUser(token)` using the anon key, or JWT-secret verification) to recover the caller's user id — it does not need the service-role key for this. If Supabase can't check the token (it can't be reached, has an error or answers "too many requests"), the backend answers `500 UNEXPECTED` instead of treating the caller as signed out, except on `GET /brackets/{bracketId}`, which answers with `viewerIsOwner: false`. The backend's older pages follow the same rule when they renew an expired sign-in: only a rejection by Supabase deletes the cookies.

**Anonymous voter identity** stays a **backend-set, httpOnly, signed cookie** (`voter_id`) — it must *not* move to `localStorage` or any client-readable/settable storage, since the entire point of the HMAC signature is that the voter's own browser JS can't forge or tamper with it. This has a real deployment consequence: the frontend origin and backend origin need a cookie relationship that survives the split.

**Decision (issue #48): topology (a) — one parent domain.** The frontend and backend are hosted as subdomains of a single parent domain (e.g. `app.example.com` frontend, `api.example.com` backend, both under `.example.com`), *not* as genuinely cross-site origins. This is a final decision, not conditional on deployment specifics — there is no stated hosting constraint that forces a cross-site topology, so the cross-site option ((b): `SameSite=None; Secure` + explicit-origin CORS) is rejected. If a future hosting constraint makes a shared parent domain impossible, that's a new decision to revisit explicitly, not a fallback silently taken here.

The vote-cast endpoint (#56) must set the `voter_id` cookie with exactly these attributes:

| Attribute | Value |
|---|---|
| `Domain` | `.example.com` (the shared parent domain — leading dot so it's sent to both `app.example.com` and `api.example.com`) |
| `SameSite` | `Lax` |
| `Secure` | `true` |
| `httpOnly` | `true` |
| `Path` | `/` |

`Secure` is set even though `SameSite=Lax` doesn't strictly require it, because the parent-domain hosting is expected to be HTTPS end-to-end in every deployed environment. Local development implication: a `Secure` cookie is dropped by the browser over plain `http://localhost`, so local dev must either run both apps over HTTPS on loopback (e.g. via a local TLS proxy) or use real subdomains of a shared parent domain (e.g. `app.localtest.dev` / `api.localtest.dev` with a dev certificate) — plain `http://localhost:3000` + `http://localhost:3001` will silently fail to persist the cookie. This is a local-dev setup detail, not a change to the attributes above.

The backend's CORS policy (#50), for every Route Handler under the REST API surface, must be exactly:

- **Allowed origin:** the frontend's exact origin (`https://app.example.com` in production; the equivalent per-environment origin elsewhere, e.g. a staging subdomain) — an explicit origin, never `*`, since credentials are involved and a wildcard origin is incompatible with `Access-Control-Allow-Credentials: true`
- **`Access-Control-Allow-Credentials`:** `true`
- **Allowed methods:** `GET, POST, PATCH, DELETE, OPTIONS`
- **Allowed headers:** `Authorization, Content-Type`

Every frontend fetch to the backend must set `credentials: "include"` so the browser attaches the `voter_id` cookie (and, on relevant requests, sends the `Authorization` header) cross-subdomain.

**Image uploads** must go through the backend (`POST /brackets/{id}/items` as `multipart/form-data`, or an update with a new image file) — the frontend must never hold the Supabase **service-role key**; only the backend does. If a presigned-upload flow is preferred later for large files, that's an additive change to `openapi.yaml`, not required for parity with current behavior.

---

## 7. Frontend services layer

One module per resource area. Every function's request/response shape is exactly `openapi.yaml`'s schema for that operation — treat this section as the "why," `openapi.yaml` as the "exact wire shape." All functions throw a single `ServiceError { code: string; message: string; status: number }` on any non-2xx response (`code` is the stable machine-readable slug from §7.3; `message` is the human-facing copy, defaulting to the server's message but overridable by the UI for localization/tone later).

### 7.1 `authService` (wraps Supabase directly — see §6)
```ts
signup(email: string, password: string, returnTo?: string): Promise<{ message: string | null }>  // returnTo: see §6; no message if already signed in
login(email: string, password: string): Promise<{ session: Session }>  // throws ServiceError{code:"INVALID_CREDENTIALS"} if Supabase rejects it, or the generic {code:"UNEXPECTED"} if Supabase can't decide
checkSignIn(): Promise<User | null>  // null: not signed in; throws ServiceError{code:"SIGN_IN_UNCHECKED", status:0} if it couldn't be checked (see §6)
logout(): Promise<void>  // always signs out of this browser, within a few seconds (see §6)
withAnswer(user: User | null, reload: () => Promise<void>): Promise<void>  // a check during reload returns this answer; dropped afterwards, used or not
holdAccount(): () => void  // returns a check that throws SIGN_IN_UNCHECKED once the account has changed
getSession(): Promise<Session | null>  // renewed if needed; null: not signed in; throws ServiceError{code:"SIGN_IN_UNCHECKED", status:0} if it couldn't be renewed or the account has changed (see §6)
hasStoredSignIn(): boolean  // whether a sign-in is stored in this browser, checked or not
onAuthStateChange(cb: (session: Session | null, signedIn: boolean) => void): Unsubscribe  // signedIn: also true while the stored sign-in can't be renewed
```

### 7.2 `bracketService` (creator-owned resource management — all except `get` require an authenticated session)
```ts
listMine(): Promise<BracketWithRounds[]>
create(input: { title: string; description?: string; visibility: Visibility; votingRequirement: VotingRequirement }): Promise<Bracket>
get(bracketId: string): Promise<BracketDetail>              // as anyone sees it: sent without the sign-in, so viewerIsOwner is always false
isOwner(bracketId: string): Promise<boolean>                  // the same request with the sign-in
listItems(bracketId: string): Promise<BracketItem[]>          // owner-only
addItem(bracketId: string, input: { title: string; description?: string; image?: File; id?: string }): Promise<BracketItem>
  // `id`: a UUID chosen by the caller. Repeating it returns the saved item unchanged, so a retry never adds a second one.
  // Used by another bracket: ServiceError{code:"ITEM_ID_CONFLICT", status:409}. NOT_DRAFT is also 409, so check `code`.
updateItem(bracketId: string, itemId: string, input: { title: string; description?: string; image?: File }): Promise<BracketItem>
removeItem(bracketId: string, itemId: string): Promise<void>
updateRoundDuration(bracketId: string, input: { defaultRoundDurationMinutes: number; overrides: Record<number, number> }): Promise<Bracket>
updateSchedule(bracketId: string, input: { startMode: "immediate" | "scheduled"; scheduledStartAt?: string /* ISO 8601, UTC */ }): Promise<Bracket>
publish(bracketId: string): Promise<Bracket>
removeComment(bracketId: string, matchupId: string, commentId: string): Promise<void>  // owner-only; the vote still counts
```

### 7.3 `votingService` (public — no auth required, but `getMatchup` and `castVote` send the auth header when present so signed-in voters are recognized)
```ts
getVotableMatchups(bracketId: string): Promise<VotableMatchupsResponse>   // discriminated union: {kind:"message", message} | {kind:"matchups", matchups: MatchupSummary[]}
getMatchup(bracketId: string, matchupId: string): Promise<MatchupVotingView>
castVote(matchupId: string, input: { itemId: string; comment?: string }): Promise<{ votedItemId: string; alreadyVoted: boolean }>
```

`getMatchup` and `castVote` first wait for the sign-in, if one is stored. If it can't be renewed, they throw `ServiceError{code:"SIGN_IN_UNCHECKED", status:0}` without sending anything, as they do if the account changes while they wait (see §6). `getVotableMatchups` never waits for it.

Error → code mapping `castVote` (and the UI) must branch on:

| HTTP status | `code` | Meaning |
|---|---|---|
| 404 | `MATCHUP_NOT_FOUND` | matchup id doesn't exist |
| 400 | `INVALID_ITEM` | itemId not one of this matchup's two items |
| 409 | `ROUND_CLOSED` | round no longer active |
| 409 | `MATCHUP_NOT_VOTABLE` | matchup pending/already completed |
| 401 | `SIGN_IN_REQUIRED` | account-required bracket, no session |
| 429 | `RATE_LIMITED` | >20 votes/10min for this identity |
| 400 | `COMMENT_TOO_LONG` | comment over 500 chars |
| 500 | `UNEXPECTED` | anything else |
| 0 | `SIGN_IN_UNCHECKED` | the stored sign-in couldn't be checked, or the account changed while waiting for it; no vote was sent |
| 200 | — | success, including the "you already voted" non-error case (`alreadyVoted: true`) |

### 7.4 `resultsService` (public)
```ts
getMatchupResult(bracketId: string, matchupId: string): Promise<MatchupResult>   // discriminated union: bye | decided | not_completed
getBracketTree(bracketId: string): Promise<BracketTree>                          // rounds of cells + optional champion section
```

`MatchupResult`'s `decided.comments` items are `MatchupComment { id, itemId, comment, createdAt }` — `id` is the underlying `Vote` row's id (§3), included specifically so the frontend has a stable React list key instead of array index.

`BracketTree.rounds[].cells` is `MatchupCell[]`, a **discriminated union** on `kind` (`bye | completed | active | pending | upcoming`), matching `openapi.yaml` exactly — not a flatter `{status, itemA, itemB, winnerItemId}` shape. This is deliberate (see issue #49): a flat shape can represent illegal states (e.g. `status: "COMPLETED"` with a `null winnerItemId`, or a `winnerItemId` that isn't either item's id) that the union makes unrepresentable. Each round (`BracketTreeRound`) also carries its own `status` (`PENDING | ACTIVE | COMPLETED | NOT_STARTED`) and a `label`, and the top-level `BracketTree` carries `bracketTitle`, `bracketStatus`, and `totalRounds` alongside `rounds`/`champion` — these three were added to `openapi.yaml` because the tree page's header needs them and re-fetching `getBracket` just for a title/status would be strictly worse. `BracketTree.champion` uses `{ item, finalTally }` (not `{ winner, tally }`) to match the frontend's already-working naming.

### 7.5 `discoveryService` (public)
```ts
listPublic(): Promise<{ recent: DiscoverRow[]; active: DiscoverRow[]; completed: DiscoverRow[] }>
```

### 7.6 Cross-cutting rules for the services layer

- **No client-side caching layer is assumed or required by this spec** — the current app relies on Next's `revalidatePath`, which has no meaning once the frontend is a separate app. Each service call is a plain request; it's up to the frontend's own data-fetching approach (React Query, SWR, plain refetch-on-mutation, etc. — frontend agent's choice) to decide when to refetch after a mutation. At minimum, every mutation in `bracketService`/`votingService` should be followed by a refetch of the screen's own data — there is no server-push/websocket layer, so live vote counts and countdowns are client-side polling/timers, exactly as today (`CountdownDisplay` ticks every 1s locally against a fixed end timestamp; it does not poll the server for the countdown itself — only re-fetch matchup data on vote or on a slower interval if "other people's votes updating live" is wanted, which is not a current feature).
- **The bye/pairing preview algorithm (§4.6) is duplicated, deliberately, as a small ported pure function in the frontend** for the live "preview structure" UI — *not* fetched from the backend on every keystroke/item change. This is safe specifically because it's a pure, stateless function with no business rule beyond arithmetic; if it ever needs a rule change, change it in both places (backend's authoritative publish-time version, and this ported copy) — flagged here so it's a deliberate, documented duplication rather than an accidental drift risk.
- Every other rule in §4 is enforced **only** server-side; the frontend may mirror validation for responsiveness (e.g. disable the vote button once a comment exceeds 500 characters) but must always treat the server's response as authoritative and display its returned error, not assume its own pre-check was sufficient.

---

## 8. Backend responsibilities (for whoever builds `backend/`)

Not the frontend agent's concern, but stated for completeness since the split is bidirectional:

1. Every Route Handler wraps its logic in the same generic-500 pattern as today (catch, log, return `{code:"UNEXPECTED", message:"Something went wrong. Please try again."}`) — never leak a raw stack trace or DB error to the client.
2. The round-advancement job (§4.5) must keep running on a real scheduler independent of any request — this is not something an HTTP handler can trigger lazily; a request coming in doesn't advance rounds, only the scheduled job does. Preserve its three-independent-sweeps, one-failure-doesn't-block-others structure.
3. `SUPABASE_SERVICE_ROLE_KEY` lives only in the backend's environment, used only for Storage uploads. Never sent to or reachable from the frontend.
4. `VOTE_COOKIE_SECRET` and `CRON_SECRET` also stay backend-only, unchanged in purpose from today's `.env.example`.
5. CORS: allow exactly the frontend's origin(s), `Access-Control-Allow-Credentials: true` (required for the anonymous-voter cookie to travel), and explicitly enumerate allowed methods/headers (`Authorization`, `Content-Type`) — no wildcard origin, since credentials are involved.

---

## 9. Decisions & open questions

Flagged explicitly rather than silently resolved — a product/engineering call, not something the frontend agent should decide unilaterally. Every subsection below was an open question as of this document's first draft; all seven are now resolved, reconciled against what issues #50-#61 actually shipped (issue #68).

### 9.1 `defaultRoundDurationMinutes` is hardcoded to 60 at creation — Resolved (issue #51): kept as-is

The create-bracket form never asks for a round duration; every new bracket is created with a placeholder `60`-minute default, changed afterward via the round-duration screen on the edit page. **Decision: this spec's original sequencing was kept exactly as proposed.** `POST /brackets` (issue #51, `backend/src/app/api/brackets/route.ts`) does not accept a duration field — `CreateBracketRequest` in `docs/openapi.yaml` has no `defaultRoundDurationMinutes` property, and the route creates every bracket with the same `PLACEHOLDER_DEFAULT_ROUND_DURATION_MINUTES = 60` constant its own top comment names, reusing `validateCreateBracketForm` unmodified from the pre-split Server Action. The "collect it up front instead" alternative this section raised was not taken; still changed afterward via `PATCH /brackets/{id}/round-duration` (issue #53).

### 9.2 Should "preview structure" be a backend endpoint instead of a ported pure function? — Resolved: ported pure function, per §7.6's recommendation

**Decision: the ported-function approach was kept, not replaced with an endpoint.** `frontend/src/lib/bracket-logic.ts` (present since the frontend was first imported, issue #44, and unchanged by the backend-split issues) ports `generateFirstRound`/`totalRoundsFor`/`roundLabel` verbatim from `backend/src/lib/bracket/generate-first-round.ts` — that backend file's own top comment says as much: "Deliberately duplicated so the 'preview structure' UI can render without a round-trip. If the rule changes, change both copies." `StructurePreview` in `frontend/src/routes/_authenticated/brackets.$bracketId.edit.tsx` calls it directly against the currently-fetched item list, with no network round-trip. No `GET /brackets/{id}/preview` operation exists in `docs/openapi.yaml` or under `backend/src/app/api/` — issues #51-#58 never added one. The drift risk this section named (two copies of the algorithm) is accepted, not mitigated; if the pairing rule ever changes, both `generate-first-round.ts` and `bracket-logic.ts` need the change, same as before.

### 9.3 Bracket-order / seeding has no explicit column today — Resolved: kept implicit; `seed` stays unpopulated

**Decision: the recommended schema/behavior improvement was not taken.** No endpoint issue (#51-#58) populates `BracketItem.seed` at creation — `POST /brackets/{id}/items` (`backend/src/app/api/brackets/[bracketId]/items/route.ts`) never sets it — or reads it for ordering. Every ordering-sensitive path still sorts by `createdAt` ascending exactly as before the split: round 1 generation (`publish/route.ts`'s `orderBy: { createdAt: "asc" }` feeding `buildRoundOnePlan`), later-round pairing (`evaluateRound`'s bracket-order pairing, per §4.5), the tree view (`tree/route.ts`), and `/discover`'s own bracket-level ordering. `seed` remains in `prisma/schema.prisma` and in `docs/openapi.yaml`'s `BracketItem.seed` as a nullable, genuinely-dead column — kept in the wire contract for forward-compatibility, not because anything reads it. This is a deliberate no-change decision, not an oversight; `openapi.yaml`'s `BracketItem.seed` description was updated in issue #68 to say so explicitly instead of the old "before relying on it" hedge.

### 9.4 Scheduled-start timezone handling is currently server-local-time, likely a latent bug — Resolved (issue #53): fixed exactly as recommended

**Decision: the recommended fix was implemented, not carried forward as a bug.** `PATCH /brackets/{id}/schedule` (issue #53, `backend/src/app/api/brackets/[bracketId]/schedule/route.ts`) deliberately does *not* reuse the pre-split Server Action's `parseDatetimeLocalValue` (server-local-time parsing) — the route's own top comment flags this explicitly as "Behavior change, not a pure wrap." It requires a full timezone-aware ISO-8601 `scheduledStartAt`, parsed via `validateScheduleRequest` → `parseIsoDatetimeValue`, which hands the raw string straight to `new Date(...)` with no local-timezone reinterpretation — matching this section's own recommended contract and `docs/openapi.yaml`'s `UpdateScheduleRequest.scheduledStartAt` description ("must be a full timezone-aware ISO-8601 value"). The frontend's `TimingPanel` (`frontend/src/routes/_authenticated/brackets.$bracketId.edit.tsx`) sends `new Date(startAt).toISOString()` — a real UTC instant computed from the browser's own timezone offset — not a naive local string. Flagged to the product owner via the issue #53 grooming/implementation comments, per this section's own instruction, rather than changed silently.

### 9.5 Frontend framework choice is unconstrained — Resolved (issue #47): TanStack Start (Vite) on Vercel

This spec assumes nothing about what `frontend/` is built with beyond "can call a JSON API, can hold a Supabase session, can set `credentials:'include'` on fetches." Next.js (App Router or Pages), a Vite+React SPA, Remix, etc. are all compatible with this contract. That decision belongs to whoever designs the frontend, not this document.

**Hosting decision (issue #47): Vercel.** `frontend/` is a TanStack Start (Vite) app; its `vite.config.ts` previously depended on `@lovable.dev/vite-tanstack-config`, a Lovable-platform-only preset that defaulted the Nitro build target to Cloudflare Workers. That dependency is removed; the config now calls Nitro's own `vercel` preset directly (`nitro({ preset: "vercel" })` from the `nitro` package already in `frontend/package.json`'s devDependencies — no new dependency was needed).

Why Vercel: it's a deployment-neutral, well-supported target for TanStack Start — Nitro ships a first-class `vercel` preset that compiles straight to Vercel's Build Output API (`.vercel/output/{static,functions}`), confirmed by a successful `npm run build`. It also keeps ops simple: `backend/` (the existing Next.js app) already targets Vercel (see `vercel.json` at the repo root), so hosting both apps on the same platform avoids a second hosting account/workflow, and Vercel supports the one-parent-domain subdomain topology §6 already finalized (issue #48) for the `voter_id` cookie (e.g. `app.example.com` frontend, `api.example.com` backend, both Vercel projects under the same parent domain).

This is the build-target decision only — provisioning the actual Vercel project/domain is out of scope here (see #47's "out of scope").

### 9.6 openapi.yaml ↔ frontend type reconciliation — Resolved (issue #49; re-verified issue #68)

`frontend/src/services/types.ts` was written against an earlier draft of `openapi.yaml` and had drifted in a few places by the time the frontend was imported (commit `da543c5`). Resolved as follows — `openapi.yaml` is now the exact source of truth again and `types.ts` matches it field-for-field:

- **`BracketTree`/`BracketTreeRound`/`MatchupCell`**: the frontend had a flatter, non-discriminated `TreeCell` (`{status, itemA, itemB, winnerItemId}`) in place of `openapi.yaml`'s discriminated `MatchupCell` union. **Kept the discriminated union** (changed the frontend) — a flat shape can represent illegal states (e.g. `COMPLETED` with a null `winnerItemId`) that the union can't. The frontend's round-level `status` (`NOT_STARTED` included) and the tree-level `bracketTitle`/`bracketStatus`/`totalRounds` fields were genuinely useful and had no correctness downside, so those were **added to `openapi.yaml`** instead of dropped. `champion.{winner,tally}` was renamed to `champion.{item,finalTally}` in `openapi.yaml` to match the frontend's existing naming (naming-only, no behavior difference).
- **`MatchupComment.id`**: missing from the frontend's type. **Added to the frontend type** (adopted `openapi.yaml`'s shape) — the underlying `Vote` row already has an id and the mock transport already generates one, so this was free, and it fixes a real React list-key-by-index anti-pattern in the result page.
- **`MatchupVotingView.countdownEndsAt`**: `openapi.yaml` didn't mark it nullable; the frontend already typed and handled it as `string | null` (a `PENDING` matchup in an unstarted round has no `endsAt` yet). **Marked nullable in `openapi.yaml`** — the frontend's typing was the accurate one.
- **`MatchupSummary.itemA`**: not in `openapi.yaml`'s `required` list; the frontend always treats it as present (per §4.6, only `itemB` can be absent, on a bye). **Added to `required` in `openapi.yaml`** — a documentation clarification, not a behavior change.

See §7.4 above for the resulting shapes. Re-checked against the fully-implemented `backend/src/app/api/**/route.ts` in issue #68 (§50-#60 having landed since #49): no further drift found — see `docs/openapi.yaml`'s own updated `info.description` for a summary of the #68 reconciliation pass, and this document's §9.1-9.4 above for the four substantive decisions #49 didn't cover (those were behavior/scope questions, not type-shape drift).

### 9.7 `mockTransport.ts`'s fate once the real backend exists — Resolved (issue #61)

`frontend/src/services/transport/mockTransport.ts` was written as a contract stand-in while `backend/` didn't exist yet (§7's services layer talks to `ApiTransport`, an interface `mockTransport.ts` and `httpTransport.ts` both implement). Now that `backend/` implements the full surface (#50-#60) and `frontend/src/services/transport/index.ts` can point at it via `VITE_API_BASE_URL`, `mockTransport.ts` isn't load-bearing for production use anymore.

**Decision: kept, as an opt-in dev/demo fallback** — `transport/index.ts` already selects it precisely when `VITE_API_BASE_URL` is unset, which is exactly the "opt-in" shape: set the env var (as `frontend/.env`/`frontend/.env.example` now document) to run against the real backend; leave it unset to run the frontend standalone (no `backend/` dev server, no Supabase project needed for data) against `localStorage`, seeded with a few demo brackets. That's still useful — frontend-only work, demos, and any environment without a reachable backend all benefit from it, and it already faithfully re-implements every business rule in §4 (status machines, byes, tie-breakers, the round-advancement sweep, the vote rate limit) so it doesn't silently drift into a worse stand-in over time. Deleting ~950 lines of working, self-contained code isn't warranted just because the primary path changed. If `mockTransport.ts` is ever found to bit-rot (e.g. `types.ts` changes and it isn't updated), that's a reason to revisit, not a reason to have deleted it preemptively here.

---

## 10. Non-functional carry-overs (must not regress)

- **Rate limit**: 20 votes / identity / rolling 10 minutes, across all brackets/matchups.
- **Comment limit**: 500 characters, trimmed, empty → stored as no comment.
- **Image limits**: PNG/JPEG/WebP only, ≤5MB.
- **Tie-breaker window**: 25% of the round's own duration, minimum 1 hour, no cap.
- **Anonymous voter cookie**: 1-year max-age, httpOnly, signed, `SameSite=Lax` (or `None` if genuinely cross-site — see §6).
- **404-not-403** for any creator-resource-ownership failure; a real-but-wrong-state resource is a distinct 409-style error with its own message, never conflated with "not found."
- **Generic 500 message** (`Something went wrong. Please try again.`) for every unhandled failure — never a raw error surfaced to the end user.
