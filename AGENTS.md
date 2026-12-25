Documents

- `docs/README.md` - index of all documentation
- `docs/workflow/README.md` - how work is organized, with a brief per role in `docs/workflow/roles/`
- `docs/product/plan.md` and `docs/product/architecture.md` - full
  product requirements and the stack/data-model rationale - the source of
  truth the Rules below point to.

Commands

Two separate npm projects: the Next.js API in `backend/` and the TanStack
Start UI in `frontend/` (see `frontend/AGENTS.md`). In `backend/`:

- `npm install` - install dependencies
- `npm run dev` - start the dev server
- `npm test` - run the whole test suite
- `npm run lint` and `npm run build` - CI runs both; run them before finishing
- `npx prisma migrate dev` - apply schema changes to the database
- `npx prisma studio` - browse/edit database rows locally

Rules

- Give every issue and pull request you create a type label (`bug`, `enhancement`, `code-quality`, `documentation` or `maintenance`), plus `optional` if it is not really required. See "Labels" in `docs/workflow/README.md`.
- Dependencies and their versions are pinned in `docs/product/architecture.md`. Do not add or upgrade a dependency without asking.
- The stack and data model in `docs/product/architecture.md` are already decided (Next.js, Supabase, Prisma schema). Don't swap a piece of the stack or change the schema shape without checking first.
- Full product requirements live in `docs/product/plan.md` - check it for behavior questions (voting rules, tie-breaking, byes, etc.) before guessing.
- The backend/frontend split and the REST contract between them are decided in `docs/frontend-rework-specification.md` and `docs/openapi.yaml` - check those for API shape/behavior questions once you're past `backend/`'s own server-action-era rules.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
