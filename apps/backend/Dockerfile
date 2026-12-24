# syntax=docker/dockerfile:1

FROM node:24-slim AS builder
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV HUSKY=0
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

WORKDIR /app

# Copy manifests and Prisma schema first so Docker caches `pnpm install` + `prisma generate`
# whenever source files change without dependency changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/backend/package.json apps/backend/prisma.config.ts apps/backend/tsconfig.json ./apps/backend/
COPY apps/backend/prisma ./apps/backend/prisma
COPY packages/config/package.json ./packages/config/
COPY packages/shared-types/package.json ./packages/shared-types/

RUN pnpm install --frozen-lockfile

COPY packages ./packages
COPY apps/backend ./apps/backend

RUN pnpm --filter @tessera/backend run build
# Materialize flat production-only node_modules; --ignore-scripts skips `prisma generate`
# because the Prisma client is already compiled into apps/backend/dist/generated/prisma/.
RUN pnpm --filter @tessera/backend --prod deploy --ignore-scripts /prod/backend

FROM node:24-slim AS runner
WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder --chown=node:node /prod/backend/package.json ./package.json
COPY --from=builder --chown=node:node /prod/backend/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/apps/backend/dist ./dist

USER node
EXPOSE 3000

CMD ["node", "dist/main.js"]