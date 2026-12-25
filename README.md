# Faceoff Brackets

[![CI](https://github.com/munyanjacob/faceoff-brackets/actions/workflows/ci.yml/badge.svg)](https://github.com/munyanjacob/faceoff-brackets/actions/workflows/ci.yml)

**Timed, head-to-head voting brackets on any topic, built by a team of AI
agents with defined roles.** Creators build a bracket of items; voters pick a
winner in each matchup; winners advance automatically when the round ends,
until one champion is left.

**[Try it live](https://faceoff-brackets.onrender.com)** (free hosting, so the first load can take a minute)

| Vote in a matchup | Follow the bracket |
|---|---|
| ![Voting page with two contenders, a countdown, a comment box with a Vote button, and the comments left for each contender](docs/images/matchup.png) | ![Finished bracket tree with the champion at the top](docs/images/tree.png) |

## How it was built

The project is also a demonstration of running AI coding agents like an
engineering team. Every feature was a GitHub issue that passed through
separate agents, each with a written brief and no authority over the next
one's job:

| Role | Job |
|---|---|
| [Orchestrator](docs/workflow/roles/orchestrator.md) | Picks issues, launches the other agents, closes an issue only on a QA pass |
| [Product manager](docs/workflow/roles/pm.md) | Turns an issue into checkable acceptance criteria |
| [Software engineer](docs/workflow/roles/software-engineer.md) | Implements it, with tests |
| [QA engineer](docs/workflow/roles/qa-engineer.md) | Tests against the criteria and posts PASS or FAIL. Never fixes anything |

All 68 closed issues for the MVP and the frontend/backend split have a
recorded QA pass, and five were sent back first. In one, QA exploited an
[unauthenticated data leak](docs/workflow/case-studies.md) in code that met
every acceptance criterion.

- [The workflow](docs/workflow/README.md): lifecycle, rules, and reasoning
- [Case studies](docs/workflow/case-studies.md): what QA caught, and where the process fell short
- [Closed issues](https://github.com/munyanjacob/faceoff-brackets/issues?q=is%3Aissue+is%3Aclosed): the actual criteria, hand-offs, and verdicts

The frontend started as a [Lovable](https://lovable.dev) prototype, imported
with its git history and reworked to run against the real backend.

## Features

- **Bracket builder** — add items manually with optional image uploads; any
  number of items, with uneven brackets padded automatically using byes
- **Timed rounds** — a default round duration with per-round overrides, and
  an immediate or scheduled start
- **Automatic advancement** — a cron-driven sweep closes expired rounds,
  promotes winners, and generates the next round
- **Fair tie-breaking** — tied matchups get a short tie-breaker revote, then
  fall back to a random pick if they tie again
- **Flexible access** — public or private (link-only) brackets; the creator
  decides whether voters need an account. Anonymous voters are tracked with a
  signed cookie, so it's still one vote per voter per matchup
- **Comments** — voters can leave an optional comment with their vote
- **Live results and bracket tree** — follow the bracket round by round
  through to the winner
- **Discover page** — browse public brackets

## Architecture

```
┌──────────────────────────┐   REST (/api, OpenAPI)  ┌──────────────────────────┐
│ frontend/                │ ──────────────────────▶ │ backend/                 │
│ TanStack Start + React   │                         │ Next.js 16 route handlers│
│ TanStack Router / Query  │                         │ Prisma ORM               │
│ Tailwind + Radix UI      │                         │ Scheduled round advance  │
└────────────┬─────────────┘                         └────────────┬─────────────┘
             │ Supabase Auth (browser)                            │
             ▼                                                    ▼
       ┌───────────────────────────────────────────────────────────────┐
       │ Supabase — Postgres · Auth · Storage (item images)            │
       └───────────────────────────────────────────────────────────────┘
```

- The **backend** owns the database and every business rule: the bracket
  status machine, bye placement, vote rate limiting, tie-breakers, and round
  advancement.
- The **frontend** is a separate app that talks to the backend only through
  the REST contract in [`docs/openapi.yaml`](docs/openapi.yaml). Leave
  `VITE_API_BASE_URL` unset and it runs against an in-browser **mock
  backend** that re-implements the same rules, so the UI can be developed
  without a database.
- The repo-root **`Dockerfile`** bundles both apps into one container on a
  single origin.

## Tech stack

| Layer | Tools |
|---|---|
| Frontend | React 19, TypeScript, TanStack Start / Router / Query, Tailwind CSS, Radix UI |
| Backend | Next.js 16 (App Router), TypeScript, Prisma 7 |
| Data & auth | Supabase (Postgres, Auth, Storage) |
| Testing | Vitest — unit and integration tests for the backend |
| Infra | Docker or Vercel, GitHub Actions (CI and scheduled round advancement) |

## Repository layout

```
backend/            Next.js API, Prisma schema and migrations
frontend/           Voter and creator UI
docs/
  product/          Requirements, architecture, original backlog
  workflow/         Agent process, role briefs, case studies
  openapi.yaml      REST contract between the two apps
  deployment.md     Hosting guide
AGENTS.md           Entry point for AI agents
Dockerfile          Single image serving both apps
```

## Running locally

### Prerequisites

- Node.js 24
- A [Supabase](https://supabase.com) project (free tier is fine) — or none
  at all if you only want to run the frontend against its mock backend

### Frontend only (no database needed)

Add the line `VITE_API_BASE_URL=` (empty value) to `frontend/.env.local`
(git-ignored; create it if needed). This switches the app to the in-browser
mock backend. Then:

```
cd frontend
npm install
npm run dev
```

Remove that line to go back to the real backend. See
[`frontend/README.md`](frontend/README.md) for details.

### Full stack

All backend commands run from inside `backend/`.

1. **Install dependencies**

   ```
   cd backend
   npm install
   ```

2. **Create a Supabase project**, then collect:
   - Project Settings → API: the Project URL, `anon` public key, and `service_role` key
   - Project Settings → Database: the pooled "Transaction" connection string and a direct connection string

   For image uploads, also create a public Storage bucket named
   `bracket-item-images` (5 MB limit; PNG, JPEG, and WebP only).

3. **Configure environment variables**: copy `backend/.env.example` to
   `backend/.env.local` and fill in the values from step 2, plus:
   - `CRON_SECRET`: any random string. Authorizes the round-advancement cron endpoint
   - `VOTE_COOKIE_SECRET`: any random string. Signs the anonymous-voter cookie (optional locally; without it the backend uses an insecure dev default and logs a console warning)
   - `FRONTEND_ORIGIN`: the frontend dev server's origin (e.g. `http://localhost:3001`), the only origin CORS allows

   ```
   cp .env.example .env.local
   ```

4. **Apply the database schema**

   ```
   npx prisma migrate dev
   ```

5. **Start the backend**: `npm run dev` (runs at http://localhost:3000)

6. **Start the frontend** in a second terminal: `cd frontend && npm install && npm run dev`.
   It uses the next free port, http://localhost:3001

### Running round advancement locally

In production, a scheduler calls `/api/cron/advance-rounds` (see
[`docs/deployment.md`](docs/deployment.md#3-round-advancement)). Locally,
trigger it by hand with the backend running:

```
curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/advance-rounds
```

Use the same value you set for `CRON_SECRET` in `backend/.env.local`.

### Backend commands

Run from inside `backend/`:

| Command | Purpose |
|---|---|
| `npm test` | Run the whole test suite (Vitest) |
| `npm run lint` | Lint the codebase |
| `npm run build` | Production build |
| `npx prisma studio` | Browse/edit database rows locally |
| `npx prisma migrate dev` | Apply schema changes to the database |

### Docker (both apps in one image)

The `Dockerfile` builds `frontend/` as a static SPA and bundles it into
`backend/`'s Next.js server. That server serves the UI on every non-`/api`
path and the REST API under `/api`, so both come from one container and one
origin. Run from the repo root:

```
docker build -t faceoff-brackets .
docker run -p 3000:3000 --env-file backend/.env.local faceoff-brackets
```

The app is then at http://localhost:3000. Runtime env vars are the same as
`backend/.env.example`'s (`NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY` are required, and anonymous voting needs
`VOTE_COOKIE_SECRET`). `FRONTEND_ORIGIN` is unused
in this setup. The frontend's Supabase values are baked in at build time
from the checked-in `frontend/.env` unless overridden with `--build-arg`.

The image doesn't run migrations: apply them with `npx prisma migrate
deploy` from `backend/` first. It doesn't schedule round advancement either,
so call `/api/cron/advance-rounds` from an external scheduler as described
above.

## Deployment

See [`docs/deployment.md`](docs/deployment.md).
