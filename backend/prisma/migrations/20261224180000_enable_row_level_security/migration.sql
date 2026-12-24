-- Deny direct Data API access to every application table.
--
-- Supabase serves the `public` schema over PostgREST, and the key that
-- authenticates as its `anon` role ships in the frontend bundle, so it is
-- public. All reads and writes are meant to go through the backend, which
-- enforces ownership, voting, and rate-limit rules; a direct table request
-- would skip every one of them.
--
-- Row-level security is enabled with no policies on purpose: that denies all
-- rows to `anon` and `authenticated` whatever table grants the project has.
-- The backend is unaffected, because Prisma connects as the tables' owner and
-- owners bypass RLS (unless FORCE is set). The same goes for the SECURITY
-- DEFINER signup trigger that inserts into `profiles`.
ALTER TABLE "profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "brackets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bracket_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rounds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "matchups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "votes" ENABLE ROW LEVEL SECURITY;

-- Prisma's own bookkeeping table lives in the same schema. It may not exist
-- in the shadow database `prisma migrate dev` replays migrations against.
ALTER TABLE IF EXISTS "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
