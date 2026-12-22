# syntax=docker/dockerfile:1
# Targets: migrate (database changes and setup), api, web. See "Deployment with Docker" in DOCUMENTATION.md.

FROM node:24-bookworm-slim AS base
ENV CI=true NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
# Prisma's command line needs OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/config/package.json packages/config/
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
COPY packages/validation/package.json packages/validation/
RUN pnpm install --frozen-lockfile
COPY . .
# The web server forwards /api/v1 to this address. Next.js fixes it at build time.
ARG API_URL=http://api:4000
ENV API_URL=$API_URL NEXT_STANDALONE=1
RUN pnpm build
RUN pnpm --filter @school/api deploy --legacy --prod /out/api

# Runs once per deployment, before the API starts.
FROM build AS migrate
WORKDIR /repo/apps/api
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/database/setup.js"]

FROM node:24-bookworm-slim AS api
ENV NODE_ENV=production DOCUMENTS_DIR=/data/documents TIMETABLE_SOLVER_SCRIPT=/opt/solver/solver.py TIMETABLE_SOLVER_PYTHON=/opt/solver/.venv/bin/python
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv && rm -rf /var/lib/apt/lists/*
COPY services/timetable-solver/requirements.txt services/timetable-solver/solver.py /opt/solver/
RUN python3 -m venv /opt/solver/.venv && /opt/solver/.venv/bin/pip install --no-cache-dir -r /opt/solver/requirements.txt
WORKDIR /app
COPY --from=build /out/api ./
RUN mkdir -p /data/documents && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:4000/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]

FROM node:24-bookworm-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
ARG API_URL=http://api:4000
ENV API_URL=$API_URL
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/login').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/web/server.js"]
