# Faceoff Brackets: backend

Next.js 16 app that owns the database, the REST API, and every business rule.
Setup is in the [root README](../README.md#full-stack); hosting is in
[`docs/deployment.md`](../docs/deployment.md).

| Path | What's there |
|---|---|
| `src/app/api/` | REST route handlers, implementing [`docs/openapi.yaml`](../docs/openapi.yaml) |
| `src/lib/bracket/`, `src/lib/bracket-engine/` | Bracket generation, byes, publishing, winner determination |
| `src/lib/rounds/` | Round closing, tie-breakers, scheduled starts |
| `src/lib/vote/` | The vote-casting rules |
| `src/lib/api/` | Shared auth, CORS, and error handling for route handlers |
| `src/app/{dashboard,brackets,discover,login,signup}/` | The original server-rendered UI, from before `frontend/` existed |
| `prisma/` | Schema and migrations |

The original UI still works and shares its core rules with the REST API. In
the Docker image, `frontend/` replaces it at every path.

## Tests

`npm test` needs no database: tests that use a live Supabase project skip
themselves unless `.env.local` has credentials. With credentials they create
and delete real rows, so point `.env.local` at a development project, not
production.
