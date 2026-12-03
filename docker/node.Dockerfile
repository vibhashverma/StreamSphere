# API and edge. Build with: --build-arg APP=api|edge
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/edge/package.json apps/edge/
COPY apps/web/package.json apps/web/
ARG APP
RUN npm ci --omit=dev --no-audit --no-fund --workspace=@streamsphere/${APP} --workspace=@streamsphere/shared

FROM node:22-alpine
ARG APP
ENV NODE_ENV=production BIND_HOST=0.0.0.0
# Security updates; the package managers are not needed at run time.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn* /opt/yarn*
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/${APP} ./apps/${APP}
COPY database ./database
RUN mkdir -p .local/storage .local/mail .local/test-media && chown -R node:node .local
USER node
WORKDIR /app/apps/${APP}
CMD ["node", "/app/node_modules/tsx/dist/cli.mjs", "src/server.ts"]
