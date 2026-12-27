# Architecture

Krikbuzz Live is a JavaScript npm workspace application split into a React/Vite browser client (`frontend/`) and a single-process Node.js/Express backend (`backend/`) backed by PostgreSQL via Prisma 7.

## System Architecture

- **HTTP & CORS Entry (`backend/src/app.js`, `server.js`):** `server.js` binds HTTP + WebSockets to `0.0.0.0` on `env.PORT`. `app.js` applies `createCorsMiddleware(env.CORS_ORIGIN)` (always allowing `http://localhost:5173` and `http://127.0.0.1:5173` plus configured production origins) before routing `/api/health`, `/api/auth`, and `/api/matches`.

```mermaid
flowchart LR
  Client["React + Vite Client (frontend/)"]
  API["Express 5 REST API (backend/src/app.js)"]
  WS["WebSocket Feed (/ws)"]
  Hub["matchEventHub (In-Memory Pub/Sub)"]
  Sim["3s Simulator & Manual Trigger"]
  Engine["Cricket Scoring Engine"]
  AI["Shared AI Coordinator (ai-runtime.js)"]
  LLM["OpenAI-Compatible LLM Provider"]
  DB["PostgreSQL (Prisma 7)"]

  Client -->|"REST /api/*"| API
  Client <-->|"WS /ws?matchId&since"| WS
  WS <--> Hub
  API --> DB
  API -->|"POST /simulate"| Sim
  Sim --> Engine
  Sim -->|"TX + FOR UPDATE"| DB
  Sim -->|"publish ball"| Hub
  Sim -->|"background commentary"| AI
  API -->|"interactive ask & moderation"| AI
  AI --> LLM
```

## Data Model (`backend/prisma/schema.prisma`)

- **`User`:** `id`, `name`, `email` (unique), `passwordHash`, `role` (`FAN` | `ADMIN`), `createdAt`, `updatedAt`. Has many `Prediction` and `ChatMessage` rows.
- **`Match`:** `id` (e.g. `"demo"`), `homeTeam`, `awayTeam`, `venue`, `status` (`UPCOMING` | `LIVE` | `COMPLETED`), `nextBallSeq` (monotonic per-match delivery sequence), timestamps. Has many `Innings`, `Ball`, `Prediction`, and `ChatMessage` rows.
- **`Innings`:** `id`, `matchId`, `inningsNumber`, `battingTeam`, `bowlingTeam`, `status` (`IN_PROGRESS` | `COMPLETED`), unique `(matchId, inningsNumber)`. Has many `Ball` rows.
- **`Ball`:** `id`, `matchId`, `inningsId`, `seq`, `overNumber`, `deliveryNumber`, `legalBallNumber` (nullable for wides/no-balls), `batter`, `bowler`, run breakdown (`batterRuns`, `wideRuns`, `noBallRuns`, `byeRuns`, `legByeRuns`, `penaltyRuns`, `totalRuns`), `isLegal`, `isWicket`, `wicketType`, `dismissedBatter`, `commentary`, unique `(matchId, seq)` and `(inningsId, overNumber, deliveryNumber)`.
- **`Prediction`:** `id`, `userId`, `matchId`, `inningsNumber`, `overNumber`, `bucket` (`ZERO_TO_FIVE` | `SIX_TO_TEN` | `ELEVEN_PLUS`), `points`, `actualRuns`, `actualBucket`, `scoredAt`, unique `(userId, matchId, inningsNumber, overNumber)`.
- **`ChatMessage`:** `id`, `userId`, `matchId`, `text`, `createdAt`.

## Ball Persistence, Sequencing, Broadcast, Replay & Reconnect

1. **Serialized Persistence (`simulator/persist-delivery.js`):** Both the 3-second interval (`simulator/simulator.js`, guarded by `tickInProgress` to prevent overlapping ticks) and `POST /api/matches/:id/simulate` (`ADMIN` only via `simulator/manual-delivery.js`) invoke the same `persistOneDelivery` function.
2. **Atomic Sequence Claiming:** Inside `prisma.$transaction`, `persistOneDelivery` acquires a `SELECT "id" FROM "Match" WHERE "id" = $matchId FOR UPDATE` lock, reconstructs innings state from persisted `Ball` rows (`scoring/cricket-engine.js`), applies the generated delivery, atomically increments `Match.nextBallSeq`, inserts the `Ball`, and marks/advances innings on completion.
3. **Broadcast:** After the transaction commits, `server.js` publishes the ball to `matchEventHub.publish(...)`, schedules AI commentary asynchronously, and triggers `predictions.scoreOver(...)` on over or innings completion.
4. **WebSocket Replay & Reconnect (`realtime/live-ball-feed.js`, `frontend/src/hooks/useLiveMatch.js`):**
   - On `/ws?matchId=<id>&since=<seq>` upgrade, the server subscribes to `matchEventHub` in `buffering` mode *before* querying `Match.nextBallSeq`, replays persisted balls with `since < seq <= nextBallSeq - 1`, drains buffered events above `highWaterSeq`, and switches synchronously to `live` mode.
   - `useLiveMatch` reconnects with exponential backoff (`1s`–`15s`) using its latest `seq`, and `hooks/live-match-state.js` deduplicates by `seq` and recalculates `overs` and `runRate` (`totalRuns * 6 / legalBalls`, or `0` for zero legal balls).

## Prediction Submission, Locking & Scoring (`modules/predictions/`)

- **Submission & Locking:** `submitPrediction` runs inside a `prisma.$transaction` with `SELECT ... FOR UPDATE` on `Match`, verifies the target `Innings` exists, rejects (`409`) if any `Ball` already exists for `overNumber`, and relies on the unique constraint `(userId, matchId, inningsNumber, overNumber)` to prevent duplicate predictions.
- **Scoring:** `scoreOver` runs when an over reaches 6 legal deliveries or the innings status becomes `COMPLETED`. It sums `totalRuns` (including extras) for the over, maps to `ZERO_TO_FIVE` (`<= 5`), `SIX_TO_TEN` (`6–10`), or `ELEVEN_PLUS` (`>= 11`), awards **10** points (exact), **3** points (adjacent), or **0** points (non-adjacent), and stamps `scoredAt` idempotently.

## Chat Moderation & Rate-Limiting (`modules/chat/`)

1. `chat.controller.js` requires authentication (`request.user`) and validates `text` with Zod.
2. `chat.rate-limit.js` enforces a per-user sliding window (5 messages per 10 seconds, `429` on excess).
3. `chat.moderation.js` calls the shared AI coordinator (`feature: 'moderation', priority: 'interactive'`). On provider error, timeout, rate limit, or invalid JSON, it falls back to `chat.local-moderation.js` (`moderateLocally`), rejecting clear abuse/spam (`422`) and failing closed (`503`) on ambiguous text.
4. Accepted messages are saved to `ChatMessage` and broadcast via `matchEventHub.publishChat`.

## AI Commentary & Ask the Match Grounding (`modules/ai/`)

- **Shared Coordinator (`ai-runtime.js`, `ai-request-coordinator.js`):** Validates AI env settings via `config/ai-env.js` and exposes one singleton coordinator. Interactive calls (`ask`, `moderation`) abort active background commentary (`AbortController`) and enter a bounded queue; HTTP `429` or exhausted rate-limit headers open a circuit breaker.
- **Commentary (`commentary.service.js`):** Every persisted ball schedules `generateAndSave(ballId)`. The LLM must return an exact match from fact-derived `allowedLines`; failures or invalid outputs persist `fallbackCommentary(ball)` (`source: 'rule-based-fallback'`). Persistence uses `updateMany({ where: { id, commentary: null } })` and `publishCommentary` runs only after commit.
- **Ask the Match (`ask-match.service.js`):** Rate-limited per client IP (`ai.rate-limit.js`). The LLM classifies the question into one of 7 allowlisted intents (`CURRENT_BATTING_TEAM`, `CURRENT_SCORE`, `WICKETS`, `OVERS`, `VENUE`, `TOP_SCORER`, `UNSUPPORTED`). The backend queries `Match`, `Innings`, and `Ball` (`batterRuns` summed per `batter` for `TOP_SCORER`, `isLegal: true` for `OVERS`), and formats the final answer in code—never copying model-generated numbers or names.

## Key Engineering Trade-Offs

- **Single-process simulator + in-memory `matchEventHub`:** Eliminates Redis/worker operational complexity for the competition scope while preserving correctness via PostgreSQL `FOR UPDATE` locks and WebSocket `since` replay.
- **Strict allowlists over free-form LLM text:** Both commentary (`allowedLines`) and Ask the Match (`ALLOWED_INTENTS` + DB-formatted answers) trade stylistic freedom for deterministic, hallucination-free facts.

## Scalability Limitations & Path to 100k Concurrent Fans

- **Current Bottlenecks (Unbenchmarked at Scale):** A single Node.js process holds all WebSocket connections and `matchEventHub` listeners in memory; `getScoreboard` and `ask-match` run aggregate queries on `Ball` per request; simulator, HTTP API, and AI background tasks share one event loop. On Render's Free tier, 15 minutes of inactivity spins down the process (~50–60s cold start), pausing the simulator until wake-up. Neither 50-client nor 100k-user load testing has been executed.
- **Changes for 100k Concurrent Fans:**
  1. Separate the simulator into a dedicated writer service and scale stateless API/WebSocket edge nodes horizontally behind a load balancer.
  2. Replace the in-memory `matchEventHub` with Redis Pub/Sub (or a dedicated fan-out broker) so all WebSocket nodes receive `ball`, `commentary`, and `chat` events.
  3. Cache scoreboard snapshots, ball pages, and leaderboards in Redis (invalidated on ball commit / over scoring) instead of aggregating `Ball` rows per client request.
  4. Move AI commentary generation to an asynchronous worker queue so external LLM latency and retries never contend with API/WebSocket nodes.
