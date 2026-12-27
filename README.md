# Krikbuzz Live

A real-time cricket match centre built with React, Vite, Express, PostgreSQL, Prisma, and WebSockets. It streams simulated ball-by-ball deliveries, updates live scoreboards and run rates, supports over-by-over run predictions with a leaderboard, provides moderated fan chat, and includes AI-powered commentary and match Q&A.

## Features

- **Live Scoreboard & Ball Feed:** Real-time score, wickets, legal overs, run rate (`totalRuns * 6 / legalBalls`), and ball-by-ball feed with WebSocket replay (`since` sequence recovery) and deduplication.
- **Automated & Admin-Triggered Simulation:** Background 3-second delivery simulator with PostgreSQL row-level locking (`FOR UPDATE`), plus an `ADMIN`-only `POST /api/matches/:id/simulate` endpoint for manual step-by-step deliveries.
- **Over Predictions & Leaderboard:** Authenticated users predict total team runs per over in three buckets (`0-5`, `6-10`, `11+`) before the first ball of the over. Completed or innings-ending overs score **10** points (exact), **3** points (adjacent), or **0** points (non-adjacent).
- **Moderated Fan Chat:** Authenticated real-time chat broadcast over WebSockets, moderated via the configured LLM provider with automatic local moderation fallback.
- **AI Commentary & Ask the Match:** Fact-grounded ball commentary (with factual rule-based fallback and daily background budget/rate-limit coordination) and `POST /api/matches/:id/ask` for answering questions strictly from stored match data.

## Technology Stack

- **Frontend:** React 19, Vite 8, CSS
- **Backend:** Node.js (ESM), Express 5, `ws` (WebSockets), Zod, `bcryptjs`, `jsonwebtoken`
- **Database & ORM:** PostgreSQL, Prisma 7 (`@prisma/client`, `@prisma/adapter-pg`, `pg`)
- **Testing:** Node.js built-in test runner (`node --test`), Supertest

## Prerequisites

- Node.js 20 or later
- npm 10 or later
- PostgreSQL 14 or later

## Installation

From the repository root:

```sh
npm install
```

The root `postinstall` script (`scripts/setup-prisma-client-junction.js`) links `backend/node_modules/@prisma/client` to the hoisted root `@prisma/client` package when using npm workspaces.

## Environment Setup

Copy `backend/.env.example` to `backend/.env` and fill in your local values (never commit `backend/.env`):

```sh
cp backend/.env.example backend/.env
```

Required variables:
- `DATABASE_URL` — PostgreSQL connection string (e.g. `postgresql://USER:PASSWORD@localhost:5432/krikbuzz_live?schema=public`)
- `JWT_SECRET` — Random secret string of at least 32 characters

Optional variables:
- `PORT` — Backend HTTP/WebSocket port (default: `3000`)
- `JWT_EXPIRES_IN` — JWT lifetime (default: `1h`)
- `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` — Optional bootstrap admin account created by `prisma db seed` (`ADMIN_PASSWORD` must be at least 10 characters if set)
- `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` — Optional OpenAI-compatible chat completions provider (must all be set together; when omitted, commentary uses factual fallback and chat uses local moderation)
- `AI_PROVIDER_TIMEOUT_MS`, `AI_INTERACTIVE_QUEUE_LIMIT`, `AI_COMMENTARY_REQUESTS_PER_DAY`, `AI_COMMENTARY_SAMPLE_BOUNDARIES`, `AI_COMMENTARY_SAMPLE_WICKETS`, `AI_COMMENTARY_SAMPLE_OVER_COMPLETIONS`, `AI_RATE_LIMIT_FALLBACK_MS`, `AI_RATE_LIMIT_MAX_BACKOFF_MS` — AI coordination and sampling controls

## Database Setup (PostgreSQL & Prisma)

1. Create a PostgreSQL database matching `DATABASE_URL` (for example, `createdb krikbuzz_live`).
2. Generate the Prisma client, apply migrations, and seed the demo match (and optional admin user):

```sh
npm run db:generate --workspace backend
npm run db:migrate --workspace backend
npm run db:seed --workspace backend
```

For production/CI deployments where migrations already exist:

```sh
npm run db:deploy --workspace backend
```

## Running the Application

In separate terminals from the repository root:

```sh
npm run dev:backend
npm run dev:frontend
```

- **Backend:** `http://localhost:3000` (health check at `GET /api/health`)
- **Frontend:** `http://localhost:5173` (Vite proxies `/api` and `/ws` to `http://127.0.0.1:3000` by default; override with `VITE_BACKEND_PROXY`, `VITE_API_BASE_URL`, or `VITE_WS_BASE_URL`)

## Build & Test Commands

```sh
# Backend unit & route tests (124 tests, uses mocked/in-memory doubles)
npm test --workspace backend

# Frontend live-state unit tests (8 tests)
node --test frontend/src/hooks/live-match-state.test.js

# Build / syntax verification
npm run build --workspace backend
npm run build --workspace frontend
```

## API Overview

- `GET /api/health` — Service health check
- `POST /api/auth/signup` — Register a `FAN` account and return a JWT
- `POST /api/auth/login` — Authenticate and return a JWT
- `GET /api/matches` — List matches
- `GET /api/matches/:id/scoreboard` — Match metadata and per-innings totals, wickets, legal overs, run rate, and latest batter/bowler
- `GET /api/matches/:id/balls?since=0` — Persisted deliveries with `seq > since`
- `POST /api/matches/:id/simulate` — (`ADMIN` only) Persist and broadcast one simulated delivery for the `demo` match
- `POST /api/matches/:id/predictions` — (Authenticated) Submit an over prediction (`0-5`, `6-10`, `11+`) before the first ball of that over
- `GET /api/matches/:id/leaderboard` — Ranked prediction leaderboard for a match
- `GET /api/matches/:id/chat` — Paginated fan chat history
- `POST /api/matches/:id/chat` — (Authenticated) Submit a moderated fan chat message
- `POST /api/matches/:id/ask` — Ask a question answered strictly from persisted match data

## WebSocket Live Feed

Connect to `/ws?matchId=<id>&since=<lastSeq>` (default `since=0`):
- On upgrade, the server validates `matchId` and `since`, subscribes to `matchEventHub`, replays any persisted balls with `seq` between `since` and the match's `nextBallSeq - 1`, drains buffered live events without gaps or duplicates, and streams subsequent `ball`, `commentary`, and `chat` JSON events.
