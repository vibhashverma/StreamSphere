FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/edge/package.json apps/edge/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund --workspace=@streamsphere/web --workspace=@streamsphere/shared
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web
# Rewrite destinations are fixed at build time.
ARG API_INTERNAL_URL=http://api:4600
ARG EDGE_INTERNAL_URL=http://edge:4610
ENV API_INTERNAL_URL=$API_INTERNAL_URL EDGE_INTERNAL_URL=$EDGE_INTERNAL_URL NEXT_TELEMETRY_DISABLED=1
RUN npm run build --workspace=@streamsphere/web

FROM node:22-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
# Security updates; the package managers are not needed at run time.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn* /opt/yarn*
WORKDIR /app
COPY --from=build --chown=node:node /app ./
USER node
WORKDIR /app/apps/web
CMD ["node", "/app/node_modules/next/dist/bin/next", "start", "-p", "3600", "-H", "0.0.0.0"]
