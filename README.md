# Sky/Race

A React and Vite Flappy Bird race game. Supabase Realtime handles room
presence and messages, so the multiplayer client can run on GitHub Pages
without a separate Socket.IO server.

## Run locally

```sh
npm install
npm run dev
```

Copy `.env.example` to `.env.local` and set your Supabase project URL and
publishable key. You do not need a Supabase database table or anonymous
sign-in just to create and join Realtime rooms. Realtime must be enabled for
the Supabase project.
The optional saved leaderboard additionally needs anonymous sign-in enabled and
the SQL in `supabase/schema.sql`; room creation and races do not depend on it.

Open the Vite URL in two browser windows. One player creates a room and shares
the five-character code; the other joins. Both players need to ready up before
the host can start the race. Press Space, Arrow Up, or click/tap to flap.
Solo best scores are stored in the current browser.

## Supabase setup

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the
   Supabase project's Connect dialog. Never put a secret/service-role key in
   the frontend.
3. Ensure Realtime is enabled for the project.
4. Restart the Vite dev server.

Room state is exchanged over public Realtime channels and is temporary: rooms
disappear when their players disconnect. This is a learning-game prototype,
not a cheat-resistant game service. For durable or trusted results, validate
scores on a trusted backend before saving them.

## GitHub Pages

The GitHub Actions workflow builds the client and publishes it to Pages.
Set the repository Actions variables `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` so those values are present in the deployed
static build. The publishable key is intended for browser use; do not use a
Supabase secret key.

## Build and check

```sh
npm run lint
npm run build
```
