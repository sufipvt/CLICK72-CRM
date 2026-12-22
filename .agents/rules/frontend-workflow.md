# Frontend workflow (Antigravity)

These rules add to `AGENTS.md` at the repo root. Read that file first.

## Before you start
- Open `STEPS.md`. Work only on a frontend step whose status is `Ready`.
- Open the step's prompt in `docs/prompts/` and follow it. If something in it is unclear, ask; do not guess.
- Make a branch from the latest `main`: `git checkout main && git pull && git checkout -b feat/<step>-<short-name>`.

## Plan, then build
1. Write a short plan: the files you will create or change, the screens, and how you will check them. Stop and wait for "go".
2. Change only files in `frontend/` and `admin/` (and the step's row in `STEPS.md`).
3. Never edit `backend/`, `shared/`, `docs/openapi.json`, `.github/` or any `.env` file. If you need an API change, stop and tell the backend developer.

## How the frontend talks to the API
- Use the typed client in `src/api/` (`openapi-fetch` with the generated `schema.d.ts`). Never hand-write API types or `fetch` calls.
- Every request goes to the same origin (`/api/...`); in dev, Vite proxies it to the backend. Never point the app at `http://localhost:4000` directly.
- Every write (POST, PUT, PATCH, DELETE) must send the header `X-C72-Client: 1`. Without it the API answers 403.
- Cookies hold the session. Never store tokens or user data in `localStorage`.
- Errors come back as `{ error: { code, message, fields?, requestId } }`. Show `message`; put `fields` next to the form inputs.

## UI rules
- Mobile first: every screen must work at 360 px wide, then scale up.
- Tailwind v4 and shadcn/ui components; no other UI library without the backend developer's OK.
- Show loading, empty and error states on every screen that fetches data.

## Before you push
- `bun run check` passes (Biome format + lint, TypeScript).
- `bun run --cwd frontend build` (and `--cwd admin` if you touched it) passes.
- Set the step to `In review` in `STEPS.md`, push the branch, open a pull request to `main`, and tell the backend developer.
