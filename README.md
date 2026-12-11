# ronda — live multiplayer games

Kahoot-style live games for remote teams. A host shares their screen in a video call; players join from their phones with a PIN and a nickname. v1 ships the **quiz** game; new game types plug into the same engine.

## Layout

| Path | What it is |
| --- | --- |
| `packages/game-sdk` | The contract every game type implements (`GameDefinition`) and the registry |
| `packages/quiz` | Quiz rules, scoring and config schema (pure, unit-tested) |
| `apps/server` | Fastify + Socket.IO server: auth, API, in-memory rooms, Postgres via Drizzle |
| `apps/web` | React app: player screen (`/`), host screen (`/host/:id`), admin (`/app`) |

## Develop

```bash
pnpm install
```

```bash
pnpm --filter @mg/web build && pnpm --filter @mg/server dev
```

The server serves the built web app at http://localhost:3000 and uses an embedded PGlite database in `apps/server/.data` (no Docker needed). For hot reload of the web app run `pnpm --filter @mg/web dev` (port 5173, proxies to the server) and set `APP_ORIGIN=http://localhost:5173` in `apps/server/.env`.

```bash
pnpm typecheck && pnpm test
```

## Deploy

`Dockerfile` builds one image (web + server). Environment variables are listed in `.env.example`. Migrations run on start. Reset a password from inside the container:

```bash
node dist/cli.js reset-password someone@example.com 'new-password'
```

## Adding a game type

1. Create `packages/<game>` exporting a `GameDefinition` (config schema, actions, views, results).
2. Register it in `apps/server/src/app.ts`.
3. Add its host screen, player screen and editor in `apps/web/src/games/<game>/` and list them in `apps/web/src/games/registry.ts`.
