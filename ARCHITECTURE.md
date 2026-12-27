# Architecture

Krikbuzz Live is a single-repo npm workspace application consisting of a React/Vite browser client (`frontend/`) and a single-process Node.js/Express backend (`backend/`) backed by PostgreSQL via Prisma 7. There are no separate worker processes, message brokers, or external caches.

## Frontend (`frontend/src/`)

- **Entry & Shell:** `main.jsx` mounts `App.jsx`, which manages persisted JWT auth state (`localStorage` key `krikbuzz.auth.v1` via `services/api.js`) and renders the match centre layout (`TopBar`, `Scoreboard`, `BallFeed`, `PredictionsPanel`, `ChatPanel`, `AskMatchPanel`, and `AuthDialog`).
- **Live State & WebSocket Hook:** `hooks/useLiveMatch.js` fetches initial scoreboard, balls, chat, and leaderboard over REST, then opens a WebSocket connection (`/ws?matchId=demo&since=<latestSeq>`) with exponential-backoff reconnection.
- **Deterministic State Reducers:** `hooks/live-match-state.js` provides `rebuildInningsRows`, `applyBallEvent`, `calculateRunRate`, and `formatRunRate` so initial snapshots and incoming WebSocket `ball` events deduplicate by `seq`, track legal balls, format overs (`floor(legalBalls / 6) + "." + (legalBalls % 6)`), and recompute run rates (`totalRuns * 6 / legalBalls`, or `0` when `legalBalls === 0`).
- **Dev Proxy:** `frontend/vite.config.js` proxies `/api` and `/ws` to `http://127.0.0.1:3000` (configurable via `VITE_BACKEND_PROXY`).

## Backend (`backend/src/`)

`server.js` wires dependencies and calls `startBackend` in `server-lifecycle.js`, which connects to PostgreSQL, initializes the `demo` match (`simulator/demo-match.js`), starts the single delivery simulator, and starts the HTTP + WebSocket server. Shutdown stops the simulator before closing the HTTP server and disconnecting Prisma.

### Modules (`backend/src/modules/`)

- **Auth (`auth/`):** `auth.routes.js`, `auth.controller.js`, `auth.service.js`, `auth.token.js`, `auth.validation.js`. Uses `bcryptjs` for password hashing and `jsonwebtoken` (`JWT_SECRET`, `JWT_EXPIRES_IN`) for bearer tokens. Signups always create `FAN` users; `ADMIN` accounts are bootstrapped via `prisma/seed.js`.
- **Middleware (`middleware/`):** `auth.middleware.js` (`createAuthenticate`) verifies bearer tokens and loads `{ id, name, role }` onto `request.user`; `role.middleware.js` (`requireRole`) enforces role checks (`401`/`403`); `error.middleware.js` maps Zod, JSON parse, and HTTP status errors.
- **Matches & Manual Simulation (`matches/`):**
  - `matches.routes.js`, `matches.controller.js`, `matches.service.js`, `matches.validation.js` serve match lists, `GET /api/matches/:id/balls`, and `GET /api/matches/:id/scoreboard` (aggregating `totalRuns`, `wickets`, `legalBalls`, `overs`, `runRate`, and `latestBall` per innings).
  - `simulation.routes.js`, `simulation.controller.js`, `simulation.service.js` expose `POST /api/matches/:id/simulate` behind `authenticate` + `requireRole('ADMIN')`. It validates the match exists (`404`), restricts manual simulation to the `demo` match (`409` otherwise), and invokes the single registered `persistManualDemoDelivery` callback in `simulator/manual-delivery.js` without creating extra timers or simulator instances.
- **Cricket Scoring Engine (`scoring/`):** `cricket-engine.js` (`createInningsState`, `applyDelivery`, `reconstructInningsState`, `formatOvers`) enforces cricket rules for `NORMAL`, `WIDE`, `NO_BALL`, `BYE`, and `LEG_BYE` deliveries, legal-ball counting, over transitions, and innings completion (wicket limit `10` or legal ball limit `120`). `delivery-generator.js` generates simulated deliveries.
- **Predictions (`predictions/`):** `predictions.service.js`, `predictions.controller.js`, `predictions.validation.js`.
  - `submitPrediction` locks the `Match` row (`FOR UPDATE`), verifies the target innings exists and no ball has been persisted for the target `overNumber`, and inserts a unique `(userId, matchId, inningsNumber, overNumber)` prediction (`0-5`, `6-10`, `11+`).
  - `scoreOver` runs when an over reaches 6 legal balls or the innings completes, awarding **10** points for an exact bucket match, **3** for an adjacent bucket, and **0** for non-adjacent buckets, and updates `scoredAt` idempotently.
  - `leaderboard` sums points per user and sorts deterministically by `totalPoints` desc, `name` asc, `userId` asc.
- **Fan Chat & Moderation (`chat/`):** `chat.service.js`, `chat.controller.js`, `chat.validation.js`, `chat.moderation.js`, `chat.local-moderation.js`, `chat.rate-limit.js`. Incoming messages are rate-limited, checked by `createModerationService` (interactive LLM check when configured, falling back to `moderateLocally`), persisted to `ChatMessage`, and published to `matchEventHub.publishChat`.
- **AI Commentary & Ask the Match (`ai/`):**
  - `llm-provider.js` implements an OpenAI-compatible HTTP client; `ai-request-coordinator.js` enforces interactive preemption over background commentary, a bounded interactive queue, a daily commentary request budget, and circuit-breaker backoff on HTTP 429 headers.
  - `commentary.service.js` samples high-signal deliveries (boundaries, wickets, over completions), validates that AI output stays grounded in ball facts, falls back to rule-based commentary on failure/unconfigured provider, persists `Ball.commentary`, and publishes `matchEventHub.publishCommentary`.
  - `ask-match.service.js` rate-limits requests (`ai.rate-limit.js`), queries persisted match/innings/recent-ball context from PostgreSQL, and returns concise answers grounded strictly in that data.

### Simulator & Real-Time Delivery (`simulator/`, `realtime/`)

- **Simulator (`simulator/simulator.js`, `persist-delivery.js`):** `createSimulator` schedules a non-overlapping 3-second interval (`tickInProgress` prevents overlapping ticks). Each tick (or manual `ADMIN` simulation request) runs `persistOneDelivery` inside a `prisma.$transaction`: it acquires a `FOR UPDATE` lock on the `Match` row, reconstructs the active innings state from persisted `Ball` rows, applies the next delivery, atomically claims `nextBallSeq`, inserts the `Ball`, and completes/advances innings when limits are reached.
- **Post-Persist Side Effects (`server.js`):** `onPersisted` publishes the ball to `matchEventHub`, schedules background commentary, and triggers `predictions.scoreOver` on over completion or innings completion.
- **WebSocket Feed (`realtime/ball-event-hub.js`, `live-ball-feed.js`):** `attachLiveBallFeed` handles HTTP upgrades on `/ws?matchId=...&since=...`. To avoid missed or duplicate events during initial sync, it subscribes to `matchEventHub` in `buffering` mode first, reads `Match.nextBallSeq` to replay persisted balls up to `highWaterSeq = nextBallSeq - 1`, drains buffered events above `highWaterSeq`, and switches synchronously to `live` mode.

## Database Schema (`backend/prisma/schema.prisma`)

PostgreSQL tables managed by Prisma 7 (`prisma.config.js` and `prisma/migrations/20261226083722_init/migration.sql`):
- **`User`:** `id`, `name`, `email` (unique), `passwordHash`, `role` (`FAN` | `ADMIN`).
- **`Match`:** `id`, `homeTeam`, `awayTeam`, `venue`, `status` (`UPCOMING` | `LIVE` | `COMPLETED`), `nextBallSeq`.
- **`Innings`:** `id`, `matchId`, `inningsNumber`, `battingTeam`, `bowlingTeam`, `status` (`IN_PROGRESS` | `COMPLETED`), unique `(matchId, inningsNumber)`.
- **`Ball`:** `id`, `matchId`, `inningsId`, `seq`, `overNumber`, `deliveryNumber`, `legalBallNumber`, `batter`, `bowler`, run breakdown fields, `totalRuns`, `isLegal`, `isWicket`, dismissal fields, `commentary`, unique `(matchId, seq)` and `(inningsId, overNumber, deliveryNumber)`.
- **`Prediction`:** `id`, `userId`, `matchId`, `inningsNumber`, `overNumber`, `bucket` (`ZERO_TO_FIVE` | `SIX_TO_TEN` | `ELEVEN_PLUS`), `points`, `actualRuns`, `actualBucket`, `scoredAt`, unique `(userId, matchId, inningsNumber, overNumber)`.
- **`ChatMessage`:** `id`, `userId`, `matchId`, `text`, `createdAt`.
