# Architecture

This repository starts as one beginner-friendly application split into a browser client and a backend.

- `frontend/` contains the React and Vite application. Its `src/` folders reserve clear places for reusable components, pages, hooks, API services, and shared client types.
- `backend/` contains the Express application. `app.ts` configures HTTP routes and middleware, while `server.ts` starts the process. `modules/` groups future backend features by topic. The other folders reserve places for configuration, middleware, realtime connections, the simulator, and shared utilities.
- `backend/prisma/` is reserved for the Prisma schema and database migrations. No database models are included in this scaffold.

The backend is intended to remain a single long-running process that will host the HTTP API, WebSocket server, and simulator. PostgreSQL will be the persistent source of truth when database features are added. No Redis, queues, containers, or separate services are introduced here.

Currently, the backend only exposes `GET /api/health`. The frontend renders a simple scaffold page. Feature behavior will be added in later, separately reviewable steps.
