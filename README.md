# Sky/Race

A React and Vite Flappy Bird game prototype with a Socket.IO race-room server.
Room data is currently held in server memory. Supabase anonymous guest sessions
are used to save online race scores to a public leaderboard.

## Run locally

Open two terminals in this directory:

```sh
npm run server
```

```sh
npm run dev
```

Open the Vite URL in two browser windows. One player creates a room and shares
the five-character code; the other joins. Both players need to ready up before
the host can start the race. Press Space, Arrow Up, or click/tap to flap.
Solo best scores are stored in the current browser.

The local game server listens on port `3001`. Set `CLIENT_ORIGIN` to a
comma-separated list of allowed browser origins when deploying it. The React
client reads `VITE_SOCKET_URL`; the local default is `http://localhost:3001`.

## Configure Supabase

1. Copy `.env.example` to `.env.local` and fill in the project URL and
   publishable key. Never put a Supabase secret/service-role key in the
   frontend.
2. In the Supabase dashboard, enable anonymous sign-ins under Authentication.
3. Run [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL
   Editor to create the leaderboard table and row-level security policies.
4. Restart the Vite dev server after changing `.env.local`.

The public leaderboard is readable without signing in. Score inserts require a
Supabase guest session and are restricted to that session's own user ID.
Players currently submit their own scores from the browser, so scores are not
tamper-resistant.

## Build and check

```sh
npm run lint
npm run build
```

## Planned multiplayer setup

- React client: GitHub Pages
- Node.js + Socket.IO race server: a separate WebSocket-capable host
- Supabase: guest sessions and saved leaderboard results

GitHub Pages only hosts the static client; it cannot run the Socket.IO server.

## Deploy the multiplayer server to Render

The repository includes `render.yaml` for a free Render Web Service.

1. Open Render and create a new Blueprint from this GitHub repository.
2. Select the `sky-race-server` service and approve its creation.
3. Wait until `/health` reports `{"status":"ok"}`.
4. Copy the public `https://...onrender.com` service URL.
5. In GitHub, open **Settings > Secrets and variables > Actions > Variables**.
6. Add `VITE_SOCKET_URL` with the Render URL.
7. Run **Deploy React app to GitHub Pages** again.

The blueprint sets `CLIENT_ORIGIN` to the GitHub Pages origin, so browsers
will only need to send Socket.IO connections to the deployed server.
