# RealmStack Dashboard

[![CI](https://github.com/zykosince94/realmstack-frontend/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/zykosince94/realmstack-frontend/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-7-646CFF?logo=vite&logoColor=white)

**The open-source control panel for a live game: design quests, tune the economy, look after players and publish changes without a redeploy.**

[RealmStack](https://github.com/zykosince94/realmstack) is a self-hosted, multi-tenant game backend written in Go. This repository is its React dashboard, its built-in documentation and the Docker Compose files that run everything together.

## [Try the online demo](https://zykosince94.github.io/demos/realmstack/)

The real dashboard with a sample game project, in your browser. There is nothing to install: the sign-in is already filled in, and the demo is read-only.

![RealmStack dashboard with online players, concurrent players and daily active players](public/screenshots/dashboard.png)

[Tour](#tour) · [Features](#features) · [Engineering highlights](#engineering-highlights) · [Architecture](#architecture) · [Quick start](#quick-start) · [Self-hosting](#self-hosting) · [Development](#development) · [Contributing](#open-source)

## Tour

**Design quests on a canvas.** Drag between quests to add a prerequisite, drop one in a lane to change its chain, and edit stages and rewards alongside.

![Quest canvas with prerequisite connections and the quest editor open](public/screenshots/quests.png)

**Look after players.** Find a player, see everything they own and have done, and grant, correct, restore or ban from one place.

![Player profile with balances, management tabs, stats and flags](public/screenshots/players.png)

**Build achievements from conditions and rewards.** Validation errors appear next to the field that caused them.

![Achievement editor open beside the achievement cards](public/screenshots/achievements.png)

**Draft content with AI.** Ask for "10 enchanted swords", review the validated proposal and apply it to the draft. Nothing goes live until you publish.

![AI assistant with a generated proposal of enchanted swords](public/screenshots/ai-assistant.png)

<details>
<summary>More screens</summary>

| | |
|---|---|
| ![Item and currency catalog editors](public/screenshots/catalog.png) | ![Player inventory and balances](public/screenshots/player-inventory.png) |
| Inventory and economy catalog | Player inventory |
| ![Built-in documentation with search and API reference](public/screenshots/docs-page.png) | ![Test client for signing in a demo player](public/screenshots/test-client.png) |
| Built-in documentation | Test client |

</details>

## Features

| When you want to | You get |
|---|---|
| **Design the game** | Editors for items, currencies, XP curves, leaderboards, stats, achievements and quests |
| **Release safely** | A draft with field-level validation, immutable published versions, rollback, and import and export |
| **Support players** | Search, full profiles, every game action on a player's behalf, cloud saves and bans |
| **See what is happening** | Players online now, the 24-hour peak, and concurrent and daily active player charts |
| **Integrate a game** | Server credentials, a test client, guides, an API reference and a downloadable OpenAPI file |
| **Move faster** | An optional AI assistant that works with OpenAI or any compatible provider, using your own key |

## Engineering highlights

- **The API contract is checked at compile time.** The client is generated from the backend's OpenAPI file, so a changed route or field becomes a TypeScript error. No request or response type is written by hand. See [`client.ts`](src/api/client.ts).
- **Tenants never mix on screen.** Server data is cached by project and environment, so switching scope cannot show another game's data. See [`queries.ts`](src/hooks/queries.ts).
- **Sessions recover quietly.** Access tokens stay in memory and the refresh token in an httpOnly cookie. Because the API treats a reused refresh token as theft, startup, expiry and failed requests all share a single refresh. See [`App.tsx`](src/app/App.tsx).
- **The quest graph cannot contain a loop.** Connections that would create one are refused as you draw them, and the graph logic is pure and unit tested. See [`quests.ts`](src/lib/quests.ts).
- **Charts are accessible and dependency-free.** They are hand-drawn SVG with hover and keyboard readouts and a table view.
- **Heavy screens load on demand.** The quest canvas, AI assistant and documentation are separate chunks.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    Screens[Feature screens] --> Query[TanStack Query cache]
    Query --> Client[Generated API client]
  end
  Client -->|/v1 on the same origin| API[Go API]
  API --> PG[(PostgreSQL 17)]
  Contract[OpenAPI contract] -. generates types .-> Client
  Contract -. checked against routes .-> API
```

| Layer | Choice | Why |
|---|---|---|
| UI | **React 19, strict TypeScript** | Small components with types that come from the API contract |
| Server state | **TanStack Query 5** | Caching and refetching without a global store |
| API client | **openapi-fetch, openapi-typescript** | A typed client with almost no runtime code |
| Quest editor | **React Flow, dagre, dnd-kit** | Graph editing, automatic layout and accessible reordering |
| Styling | **Plain CSS** | One visual system and no runtime styling cost |
| Build and tests | **Vite 7, Vitest, Testing Library, ESLint** | One fast toolchain for development and CI |

There is no router. This is a console with a fixed set of screens, so screen state is enough; the trade-off is that individual screens have no shareable URL.

## Quick start

You need Git and Docker. The folder names matter: Compose builds the API from a sibling folder called `realmstack-backend`.

```sh
git clone https://github.com/zykosince94/realmstack.git realmstack-backend
git clone https://github.com/zykosince94/realmstack-frontend.git
cd realmstack-frontend
cp .env.example .env
docker compose up -d --build --wait
```

Open <http://localhost:5174> and sign in as `admin@realmstack.local` with `RealmStackLocal!2026`. The form is already filled in, and the demo project has content, players and a month of activity to explore.

| Service | Address |
|---|---|
| Dashboard | <http://localhost:5174> |
| Documentation | <http://localhost:5174/#/docs> |
| API | <http://localhost:8080> |
| PostgreSQL | `127.0.0.1:5434` |

<details>
<summary>Other demo credentials, ports and resetting</summary>

| Purpose | Value |
|---|---|
| Clean workspace, no projects | `admin` / `RealmStackLocal!2026` |
| Player | `player@realmstack.local` / `PlayerLocal!2026` |
| Public environment ID | `pub_realmstack_demo_dev` |
| Server credential | `rs_demo.realmstack-local-server-secret` |

These are public demo values and the ports bind to your machine only. Do not expose this stack to the internet.

Change `WEB_PORT`, `API_PORT` or `POSTGRES_PORT` in `.env` if a port is taken. `docker compose down` stops the stack and keeps its data; `docker compose down -v` also deletes the demo database.

</details>

## Self-hosting

For a server you control, use [`docker-compose.selfhost.yml`](docker-compose.selfhost.yml). It runs the API and a static nginx build of the dashboard against your own PostgreSQL 17, with optional Redis.

```sh
cp .env.selfhost.example .env.selfhost    # set the database URL and JWT secret
docker compose -f docker-compose.selfhost.yml --env-file .env.selfhost up -d --build --wait
```

Before opening it to the internet:

- Put TLS in front of the web port.
- Set `TRUSTED_PROXIES` to your proxy's address range. Otherwise all users share one sign-in rate limit.
- Decide who can reach `POST /v1/auth/register`. It is open, so anyone who can reach it can create a dashboard account.

The [self-hosting guide](src/features/docs/content/deployment-self-hosting.md) covers the first user, proxies, backups, Redis and AI setup.

## Development

You need Node 22. The dev server proxies `/v1` to `http://localhost:8080`; set `VITE_API_PROXY_TARGET` to change that.

```sh
npm ci
npm run dev    # http://localhost:5173
npm run lint && npm run typecheck && npm test && npm run build
```

CI runs the same four checks on every pull request.

<details>
<summary>After an API contract change</summary>

With the backend cloned alongside as `realmstack-backend`:

```sh
npm run generate:api     # regenerate the typed client
npm run sync:openapi     # refresh the downloadable contract
npm run check:openapi    # confirm the copy is current
```

The generated client is committed, so builds do not need the backend.

</details>

<details>
<summary>Project layout</summary>

```text
src/app/          app shell, session handling, workspace context
src/api/          typed client, errors, generated schema
src/hooks/        queries and player actions
src/lib/          pure helpers for configuration, quests, charts and docs
src/features/     one folder per screen
src/features/docs/content/    documentation, in Markdown
src/test/         API mock, fixtures and render helpers
deploy/           nginx configuration for self-hosting
```

`VITE_*` variables are compiled into the public bundle, so never put a secret in one.

</details>

## Open source

RealmStack is licensed under [Apache 2.0](LICENSE): use it, change it and run it commercially. Issues and pull requests are welcome; start with [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Release notes are in the [changelog](CHANGELOG.md).

Built by **Rishabh Pandey** · [zykosince94.github.io](https://zykosince94.github.io)
