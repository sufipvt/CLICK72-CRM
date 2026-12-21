# Backend image (D-023). Build from the repo root:
#   docker build -f backend/Dockerfile -t click72-backend .                           API and worker
#   docker build -f backend/Dockerfile --target migrate -t click72-backend-migrate .  one-off migrations
# Keep the Bun version the same as .github/workflows/ci.yml.
ARG BUN_VERSION=1.4.4

FROM oven/bun:${BUN_VERSION} AS manifests
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY backend/package.json backend/
COPY shared/package.json shared/
COPY frontend/package.json frontend/
COPY admin/package.json admin/

FROM manifests AS deps
RUN bun install --frozen-lockfile --filter @click72/backend

FROM manifests AS prod-deps
# --omit=peer: @prisma/client lists the Prisma CLI and TypeScript as optional peers, which Bun would install too.
# Every package the API and worker need is a direct dependency.
RUN bun install --frozen-lockfile --production --omit=peer --filter @click72/backend

FROM deps AS build
COPY backend/prisma.config.ts backend/
COPY backend/prisma backend/prisma
# prisma.config.ts needs this variable to load; generating the client never connects to a database.
RUN DATABASE_URL_MIGRATOR=postgresql://unused@localhost:5432/unused bun run --cwd backend db:generate

# One-off container that applies migrations and sets the role passwords (db:deploy). Not used by the API or worker.
FROM build AS migrate
ENV NODE_ENV=production
COPY backend/scripts/set-role-passwords.ts backend/scripts/
WORKDIR /app/backend
USER bun
CMD ["bun", "run", "db:deploy"]

FROM oven/bun:${BUN_VERSION}-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app/node_modules node_modules
COPY package.json ./
# node_modules/@click72/shared links here; its package.json holds the exports map that makes the import resolve.
COPY shared/package.json shared/
COPY shared/src shared/src
COPY backend/package.json backend/
COPY backend/src backend/src
COPY --from=build /app/backend/src/generated backend/src/generated
COPY backend/scripts/bootstrap-platform-admin.ts backend/scripts/
COPY backend/scripts/lib/read-password.ts backend/scripts/lib/
WORKDIR /app/backend
USER bun
EXPOSE 4000
# The slim image has no curl or wget.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "const r = await fetch(`http://127.0.0.1:${process.env.PORT ?? 4000}/health`); process.exit(r.ok ? 0 : 1)"]
# Worker: same image, command `bun run src/worker.ts`, health check disabled.
CMD ["bun", "run", "src/index.ts"]
