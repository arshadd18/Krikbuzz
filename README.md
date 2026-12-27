# Krikbuzz Live

A real-time cricket match centre built for the **AccioJob India AI Open (Round 2)** using React, Vite, Express, PostgreSQL, Prisma, and WebSockets. It streams simulated ball-by-ball deliveries, updates live scoreboards and run rates, supports over-by-over run predictions with a ranked leaderboard, provides moderated fan chat, and integrates AI-powered ball commentary and database-grounded match Q&A.

## Key Features

- **Live Scoreboard & Ball Feed:** Real-time score, wickets, legal overs (`floor(legalBalls / 6) + "." + (legalBalls % 6)`), and run rate (`totalRuns * 6 / legalBalls`, or `0` when `legalBalls === 0`) across REST and WebSockets.
- **Automated & Admin-Triggered Simulation:** Background 3-second delivery simulator serialized with PostgreSQL row-level locking (`FOR UPDATE`), plus an `ADMIN`-only `POST /api/matches/:id/simulate` endpoint for manual delivery stepping.
- **Over Predictions & Leaderboard:** Authenticated users predict total team runs per over (`0-5`, `6-10`, `11+`) before the first ball of that over. Completed or innings-ending overs score **10** points (exact), **3** points (adjacent), or **0** points (non-adjacent).
- **Moderated Fan Chat:** Authenticated real-time chat broadcast over WebSockets, rate-limited per user, and moderated by the configured LLM with automatic local moderation fallback.
- **AI Commentary & Ask the Match:** Shared AI request coordinator giving interactive requests (`Ask the Match`, `chat moderation`) priority over background ball commentary, with strict fact-grounding and deterministic fallbacks.

## Technology Stack & Architecture Overview

- **Frontend:** React 19, Vite 8, CSS (`frontend/src/`)
- **Backend:** Node.js (ESM JavaScript), Express 5, `ws` WebSockets, Zod, `bcryptjs`, `jsonwebtoken` (`backend/src/`)
- **Database & ORM:** PostgreSQL, Prisma 7 (`@prisma/client`, `@prisma/adapter-pg`, `pg`)
- **Testing:** Node.js built-in test runner (`node --test`), Supertest

The backend runs as a single Node.js process hosting the Express REST API, `/ws` WebSocket server, 3-second match simulator, and shared AI coordinator, with PostgreSQL as the source of truth. See [ARCHITECTURE.md](./ARCHITECTURE.md) for full details and diagrams.

## Prerequisites

- **Node.js** 20 or later
- **npm** 10 or later
- **PostgreSQL** 14 or later

## Local Setup

1. **Install dependencies** from the repository root:

   ```sh
   npm install
   ```

   The root `postinstall` script (`scripts/setup-prisma-client-junction.js`) links `backend/node_modules/@prisma/client` to the hoisted root `@prisma/client` package.

2. **Configure environment variables** by copying `backend/.env.example` to `backend/.env`:

   ```sh
   cp backend/.env.example backend/.env
   ```

   Fill in `backend/.env` (never commit `backend/.env`):
   - **Required:**
     - `DATABASE_URL` — PostgreSQL connection string (e.g. `postgresql://USER:PASSWORD@localhost:5432/krikbuzz_live?schema=public`)
     - `JWT_SECRET` — Random secret string of at least 32 characters
   - **Optional:**
     - `PORT` (default `3000`), `JWT_EXPIRES_IN` (default `1h`)
     - `CORS_ORIGIN` — Comma-separated production frontend origins for CORS (`http://localhost:5173` and `http://127.0.0.1:5173` are always allowed)
     - `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` — Bootstrap `ADMIN` account created by `prisma db seed` (`ADMIN_PASSWORD` must be at least 10 characters when set)
     - `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` — OpenAI-compatible chat completions provider (must all be set together; when omitted, commentary uses rule-based fallback and chat uses local moderation)
     - `AI_PROVIDER_TIMEOUT_MS` (`15000`), `AI_INTERACTIVE_QUEUE_LIMIT` (`20`), `AI_COMMENTARY_REQUESTS_PER_DAY` (`1000`), `AI_RATE_LIMIT_FALLBACK_MS` (`60000`), `AI_RATE_LIMIT_MAX_BACKOFF_MS` (`86400000`)

3. **Create the PostgreSQL database, generate Prisma Client, migrate, and seed:**

   ```sh
   createdb krikbuzz_live
   npm run db:generate --workspace backend
   npm run db:migrate --workspace backend
   npm run db:seed --workspace backend
   ```

   For production/CI environments with existing migrations, use `npm run db:deploy --workspace backend` instead of `db:migrate`.

## Development, Build, and Test Commands

Run the backend and frontend in separate terminals from the repository root:

```sh
npm run dev:backend
npm run dev:frontend
```

- **Backend:** `http://localhost:3000` (health check: `GET /api/health`)
- **Frontend:** `http://localhost:5173` (Vite proxies `/api` and `/ws` to `http://127.0.0.1:3000` by default)

Build and test commands:

```sh
# Full build (frontend Vite bundle + backend syntax checks)
npm run build

# Backend unit & route test suite (133 tests, uses mocked DB/provider doubles)
npm test --workspace backend

# Frontend live-state unit tests (8 tests)
node --test frontend/src/hooks/live-match-state.test.js
```

## Test Login Instructions

- **Fan Account:** Register a new `FAN` account via the UI ("Sign in" → "Create account") or `POST /api/auth/signup` with `{ "name", "email", "password" }` (minimum 8 characters for password).
- **Admin Account (for `POST /api/matches/:id/simulate`):** No hardcoded admin credentials exist in the repository. Set `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` (at least 10 characters) in `backend/.env` before running `npm run db:seed --workspace backend`, then log in via `POST /api/auth/login` to obtain an `ADMIN` JWT.

## API Endpoint Summary & WebSocket Behavior

### REST API

| Method & Path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Health check (`{ "status": "ok" }`) |
| `POST /api/auth/signup` | Public | Create a `FAN` user and return JWT |
| `POST /api/auth/login` | Public | Authenticate user and return JWT |
| `GET /api/matches` | Public | List matches |
| `GET /api/matches/:id/scoreboard` | Public | Per-innings runs, wickets, legal overs, run rate, latest batter/bowler |
| `GET /api/matches/:id/balls?since=0` | Public | Persisted deliveries with `seq > since` |
| `POST /api/matches/:id/simulate` | `ADMIN` | Persist and broadcast one simulated delivery for `demo` |
| `POST /api/matches/:id/predictions` | Authenticated | Submit over prediction (`0-5`, `6-10`, `11+`) before over starts |
| `GET /api/matches/:id/leaderboard` | Public | Ranked prediction leaderboard |
| `GET /api/matches/:id/chat` | Public | Paginated fan chat history |
| `POST /api/matches/:id/chat` | Authenticated | Submit moderated fan chat message |
| `POST /api/matches/:id/ask` | Public (IP rate-limited) | Ask a question answered from persisted match facts (`503` if AI provider is unavailable) |

### WebSocket Connection & Reconnect (`/ws`)

- Clients connect to `/ws?matchId=<id>&since=<lastSeq>` (default `since=0`; `wss://` in HTTPS production).
- On upgrade, the backend subscribes to `matchEventHub` in buffering mode, reads `Match.nextBallSeq`, replays persisted deliveries with `since < seq <= nextBallSeq - 1`, drains buffered live events without gaps or duplicates, and transitions synchronously to live streaming.
- Event payloads are JSON objects with `type`: `{ "type": "ball", "seq": ..., ... }`, `{ "type": "commentary", "commentary": { ... } }`, and `{ "type": "chat", "message": { ... } }`.
- On disconnect, `useLiveMatch` reconnects with exponential backoff (`1s` up to `15s`) passing its latest seen `seq` as `since`.

## Feature Status Table

| Feature | Status | Verification Basis |
| --- | --- | --- |
| Auth (`signup`, `login`, JWT, `ADMIN` RBAC) | Implemented & Unit Tested | Automated unit/route tests (`auth.test.js`, `simulation-route.test.js`) with mocked DB |
| Cricket scoring engine & simulator | Implemented & Unit Tested | Automated unit tests (`cricket-engine.test.js`, `persist-delivery.test.js`, `simulator.test.js`) |
| Admin manual simulation (`POST /api/matches/:id/simulate`) | Implemented & Unit Tested | Automated Supertest route tests (`simulation-route.test.js`) with mocked DB |
| Scoreboard & live run rate (API + React UI) | Implemented & Unit Tested | Automated backend & frontend state tests (`matches.test.js`, `live-match-state.test.js`) + Vite build |
| Over predictions & leaderboard (10 / 3 / 0 scoring) | Implemented & Unit Tested | Automated tests (`predictions.test.js`) covering all 9 bucket combinations |
| WebSocket replay & live delivery | Implemented & Unit Tested | Automated tests (`live-ball-feed.test.js`) |
| Fan chat, rate limit, & moderation | Implemented & Unit Tested | Automated tests (`chat.test.js`) with mocked DB & provider |
| AI commentary & Ask the Match grounding | Implemented & Unit Tested | Automated tests (`ai.test.js`, `ai-runtime.test.js`, `ai-request-coordinator.test.js`) with mocked providers |
| Live PostgreSQL + Groq + multi-client load test | Partially Verified / Not Run | Not executed in this submission environment; relies on mocked unit/route suites |

## AI Usage Log

- **Shared Coordinator (`backend/src/modules/ai/ai-runtime.js`, `ai-request-coordinator.js`):** A single OpenAI-compatible provider and coordinator instance serves all AI features. Interactive requests (`Ask the Match`, `chat moderation`) preempt active background commentary via `AbortController` and use a bounded interactive queue.
- **AI Ball Commentary (`commentary.service.js`):** Every persisted ball triggers an asynchronous background AI attempt after live broadcast (`matchEventHub.publish`). The LLM must pick one line from fact-derived `allowedLines`; any invalid response, timeout, budget exhaustion, or provider error saves the deterministic rule-based fallback (`source: 'rule-based-fallback'`) without blocking the simulator.
- **Ask the Match (`ask-match.service.js`):** The LLM is used strictly as an intent classifier proposing one of 7 allowlisted intents (`CURRENT_BATTING_TEAM`, `CURRENT_SCORE`, `WICKETS`, `OVERS`, `VENUE`, `TOP_SCORER`, `UNSUPPORTED`). Final answers are computed and formatted exclusively in backend code from PostgreSQL `Match`, `Innings`, and `Ball` records. Unsupported/missing data returns `"That information is unavailable in the stored match data."`.
- **AI Chat Moderation (`chat.moderation.js`, `chat.local-moderation.js`):** Messages are moderated by the LLM (interactive priority) and fall back to local rule-based moderation (`moderateLocally`) on provider error, timeout, or invalid JSON; ambiguous messages fail closed (`503`).
- **Quota & Rate-Limit Behavior:** HTTP `429` responses or `0` remaining quota headers open a circuit breaker using `Retry-After` / `x-ratelimit-reset-*` headers with exponential backoff, shifting commentary to factual fallback and chat moderation to local fallback.

## Known Limitations

- **Unverified Live AI Integration:** External Groq API calls were not run during final verification due to exhausted provider quota; all AI behavior is verified via mocked provider tests. When the provider is unconfigured, rate-limited, or unavailable, commentary falls back to rule-based text, chat moderation falls back to local moderation, and Ask the Match returns `503`.
- **Free-Tier Hosting Cold Starts:** On Render's Free Web Service tier, the backend spins down after 15 minutes of inactivity, pausing the 3-second simulator until the next request triggers a ~50–60s cold start.
- **No Load / Live DB Integration Suite:** Automated tests use in-memory/mocked database doubles; multi-client load testing (e.g., 50+ concurrent WebSocket clients or 100k-user scale) and live PostgreSQL integration were not executed in this environment.
- **Ask the Match Scope:** Only the 6 structured cricket intents above are answered; open-ended analytical questions intentionally return the unavailable-data response to prevent fabricated statistics.
