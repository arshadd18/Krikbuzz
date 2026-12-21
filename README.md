# Krikbuzz Live

Initial project scaffold for the Krikbuzz Live cricket match centre.

## Requirements

- Node.js 20 or later
- npm 10 or later
- PostgreSQL for future database work (not needed to start this scaffold)

## Setup

From the repository root:

```sh
npm install
```

Copy `backend/.env.example` to `backend/.env` if you want to set a port. No environment file is required for local development.

## Run

In separate terminals from the repository root:

```sh
npm run dev:frontend
npm run dev:backend
```

Vite prints the frontend URL (normally http://localhost:5173). The backend listens on http://localhost:3000 by default.

Check the backend health endpoint at `GET http://localhost:3000/api/health`; it returns `{ "status": "ok" }`.
