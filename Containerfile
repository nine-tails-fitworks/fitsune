# One image for the web server, the worker, the migration and the backup: compose.yaml says which.
#   docker build -f Containerfile -t fitsune .        podman build -t fitsune .
# node 24.24.0-trixie-slim. A newer one: change the tag and the digest of the index in both lines.
FROM docker.io/library/node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build
# Only what runs. The database is a container of its own, so the one inside for a single computer stays out.
RUN npm ci --ignore-scripts --omit=dev --omit=optional \
  && rm -rf node_modules/embedded-postgres node_modules/@embedded-postgres

FROM docker.io/library/node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data SHUTDOWN_TIMEOUT=5
WORKDIR /app
COPY --from=build /app/package.json /app/LICENSE ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
# The worker, the migrations and the reader of fits run from the source.
COPY --from=build /app/src/lib ./src/lib
COPY --from=build /app/src/worker ./src/worker
COPY --from=build /app/tools/server.ts /app/tools/env.ts /app/tools/confirm-owner.ts /app/tools/access.ts /app/tools/rotate-token-key.ts ./tools/
# New volumes take over who these belong to.
RUN groupadd --system --gid 10001 fitsune \
  && useradd --system --uid 10001 --gid fitsune --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin fitsune \
  && install -d -o fitsune -g fitsune -m 0700 /data /data/sicherung /versiegelt
USER 10001:10001
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "build"]
