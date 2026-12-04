# Single-container demo for a free host (see docs/deploy-render.md). Not a production layout:
# database, API, edge, recommendations, worker and web share one container and its throwaway disk.
FROM node:22-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/edge/package.json apps/edge/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/edge ./apps/edge
COPY apps/web ./apps/web
ENV API_INTERNAL_URL=http://127.0.0.1:4600 EDGE_INTERNAL_URL=http://127.0.0.1:4610 NEXT_TELEMETRY_DISABLED=1
RUN npm run build --workspace=@streamsphere/web

FROM python:3.13-slim-trixie
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends ffmpeg postgresql && rm -rf /var/lib/apt/lists/*
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY apps/media-worker/requirements.txt /tmp/worker.txt
COPY apps/recommendations/requirements.txt /tmp/reco.txt
# pip is not needed at run time.
RUN pip install --no-cache-dir -r /tmp/worker.txt -r /tmp/reco.txt && pip uninstall -y pip
RUN useradd --uid 1000 --create-home app
WORKDIR /app
COPY --from=build --chown=app:app /app ./
COPY --chown=app:app apps/media-worker ./apps/media-worker
COPY --chown=app:app apps/recommendations ./apps/recommendations
COPY --chown=app:app media ./media
COPY --chown=app:app database ./database
COPY --chown=app:app docker/render ./docker/render
RUN mkdir -p .local/storage .local/mail .local/test-media && chown -R app:app .local && chown app:app /app
ENV FFMPEG_PATH=/usr/bin/ffmpeg FFPROBE_PATH=/usr/bin/ffprobe PYTHONUNBUFFERED=1 PORT=10000
USER app
# Create the database and process the test clips now, so that a small host does not have to.
RUN node docker/render/run.mjs bake
EXPOSE 10000
CMD ["node", "docker/render/run.mjs", "start"]
