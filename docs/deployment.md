# Deployment

The app needs three things: a Supabase project, somewhere to run the app, and
something that calls the round-advancement endpoint every few minutes.

## 1. Supabase

1. Create a project (or restore a paused one; free projects pause when idle).
2. Create a Storage bucket named `bracket-item-images`: public, 5 MB limit,
   PNG/JPEG/WebP only.
3. Under Authentication → URL Configuration, set the Site URL to the app's
   public URL, and add the same URL followed by `/**` to Redirect URLs.
   Without both, signup emails link to `localhost`.
4. Fill in `backend/.env.local` (see [`.env.example`](../backend/.env.example))
   and apply the schema:

   ```
   cd backend
   npm ci
   npx prisma migrate deploy
   ```

5. If the project is new, put its URL, publishable key, and project ref in
   `frontend/.env`. They are public values and get compiled into the frontend.

Supabase's built-in email service only sends a few messages per hour, so
signups soon fail with "email rate limit exceeded". Before sharing the app,
either set up custom SMTP (Authentication → Emails) or turn off email
confirmation in the Email provider's settings.

## 2. The app

### Option A: one container (recommended)

The root [`Dockerfile`](../Dockerfile) serves the UI and the API from one
origin, so there is no CORS or cross-domain cookie setup. It runs on any host
that builds a Dockerfile, such as Render, Railway, or Fly.io.

**On Render**, [`render.yaml`](../render.yaml) sets this up. Choose New →
Blueprint, pick this repo, and paste `SUPABASE_SERVICE_ROLE_KEY` and
`DATABASE_URL` when asked. Render generates the other two secrets. Free
services sleep after 15 idle minutes and take about a minute to wake; the
schedule in step 3 usually keeps the app awake.

**On another host**, build the Dockerfile and set these:

| Runtime variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | From Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | From Supabase. Secret |
| `DATABASE_URL` | Pooled connection string. Secret |
| `CRON_SECRET` | Long random string. Secret |
| `VOTE_COOKIE_SECRET` | Long random string. Secret. Anonymous voting fails without it |

Generate secrets with `openssl rand -hex 32`. Leave `VOTER_COOKIE_DOMAIN`
unset, because the image already sets it correctly. The app listens on port
3000 unless the host sets `PORT`.

To use a different Supabase project without editing `frontend/.env`, pass
`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and
`VITE_SUPABASE_PROJECT_ID` as build arguments.

### Option B: two Vercel projects

Requires a custom domain. Anonymous voting relies on a cookie shared between
two subdomains, and browsers do not allow that on `*.vercel.app`.

| | Backend | Frontend |
|---|---|---|
| Root directory | `backend` | `frontend` |
| Domain | `api.yourdomain.com` | `app.yourdomain.com` |
| Variables | Everything in Option A, plus `FRONTEND_ORIGIN=https://app.yourdomain.com` and `VOTER_COOKIE_DOMAIN=.yourdomain.com` | `VITE_API_BASE_URL=https://api.yourdomain.com/api` |

Set `VITE_API_BASE_URL` before the first build. Otherwise the checked-in
default points the live site at `localhost`.

## 3. Round advancement

Rounds close, ties resolve, and scheduled brackets start only when something
calls `/api/cron/advance-rounds`. The schedule in `backend/vercel.json` is
daily, the most Vercel's free plan allows, which is too slow for hour-long
rounds.

[`advance-rounds.yml`](../.github/workflows/advance-rounds.yml) calls it every
10 minutes from GitHub Actions. It stays off until you add, under Settings →
Secrets and variables → Actions:

- a **variable** `BACKEND_URL`, such as `https://faceoff.example.com` (no
  trailing slash or `/api`)
- a **secret** `CRON_SECRET`, matching the app's

GitHub can delay scheduled runs, and disables them after 60 days without
repository activity. For tighter timing, point a service like cron-job.org at
the same URL with the header `Authorization: Bearer <CRON_SECRET>`.

## 4. Check it

- [ ] `/` and `/discover` load
- [ ] Signup sends an email whose link opens the live site
- [ ] A bracket with two items and an image can be published
- [ ] A signed-out browser can vote, and still shows the vote after a refresh
- [ ] The *Advance rounds* workflow run is green
- [ ] After a round's timer ends, the winner advances
