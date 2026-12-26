# QwikApply API image. Build context MUST be the repository root (npm workspaces + root lockfile):
#   docker build -f apps/api/Dockerfile --target api    -t qwikapply-api .
#   docker build -f apps/api/Dockerfile --target worker -t qwikapply-worker .
#
# Two runtime targets from one build:
#   api    HTTP only (ROLE=api). No browser.
#   worker apply processor + crons (ROLE=worker). Ships playwright's Chromium and its system libs.

# ---- build ----
FROM node:22-bookworm-slim AS build
WORKDIR /repo
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Lockfile + manifests first so the dependency layer caches.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci --workspace=apps/api --workspace=packages/shared --include-workspace-root

COPY packages/shared packages/shared
COPY apps/api apps/api
WORKDIR /repo/apps/api
RUN npx prisma generate && NODE_OPTIONS=--max-old-space-size=4096 npx nest build \
  && mkdir -p node_modules

# ---- shared runtime base ----
FROM node:22-bookworm-slim AS base
ENV NODE_ENV=production
WORKDIR /repo
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tini \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/packages/shared ./packages/shared
COPY --from=build /repo/apps/api/package.json ./apps/api/package.json
# npm workspaces nest some of the API's deps here instead of hoisting them to the root.
COPY --from=build /repo/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /repo/apps/api/prisma ./apps/api/prisma
COPY --from=build /repo/apps/api/dist ./apps/api/dist
WORKDIR /repo/apps/api
ENTRYPOINT ["/usr/bin/tini", "--"]

# ---- api ----
FROM base AS api
ENV ROLE=api API_PORT=4000
EXPOSE 4000
USER node
CMD ["node", "dist/main"]

# ---- worker ----
FROM base AS worker
ENV ROLE=worker BROWSER_HEADLESS=true PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Chromium + the OS libraries it needs, installed system-wide, then readable by the unprivileged user.
RUN npx playwright install --with-deps chromium \
  && chmod -R a+rX /ms-playwright \
  && rm -rf /var/lib/apt/lists/*
USER node
CMD ["node", "dist/worker"]
