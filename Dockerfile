# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM dependencies AS builder
WORKDIR /app
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Optional sub-path, e.g. "/<secret>" (inlined into the client bundle at build).
ARG TRACT_BASE_PATH=""
ENV TRACT_BASE_PATH=$TRACT_BASE_PATH
# Next.js imports route modules during the build, so the DATABASE_URL check in
# src/db/index.ts must pass. The real URL is injected by compose at runtime.
RUN DATABASE_URL="postgresql://build:build@127.0.0.1:5432/build" npm run build

FROM dependencies AS production-dependencies
WORKDIR /app
RUN npm prune --omit=dev && npm cache clean --force

FROM node:22-bookworm-slim AS migration-cli
RUN npm install --global --no-audit --no-fund drizzle-kit@0.31.11 \
 && npm cache clean --force

FROM node:22-bookworm-slim AS runner
ARG APP_VERSION=""
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    APP_VERSION=$APP_VERSION
WORKDIR /app
# The build host has no global IPv6 route, but deb.debian.org publishes AAAA
# records. Without this, apt tries IPv6 first for every package and stalls
# until the connect times out, turning this layer into a 15-minute download.
RUN printf 'Acquire::ForceIPv4 "true";\nAcquire::Retries "3";\n' > /etc/apt/apt.conf.d/99tract \
 && apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg \
 && rm -f /etc/apt/apt.conf.d/99tract \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 1001 tract \
 && useradd --system --uid 1001 --gid tract --create-home tract

COPY --from=builder --chown=tract:tract /app/.next/standalone ./
COPY --from=builder --chown=tract:tract /app/.next/static ./.next/static
COPY --from=builder --chown=tract:tract /app/public ./public
COPY --from=production-dependencies --chown=tract:tract /app/node_modules ./node_modules
COPY --from=migration-cli /usr/local/lib/node_modules /usr/local/lib/node_modules
# npm links /usr/local/bin/drizzle-kit into lib/node_modules. COPY dereferences
# that symlink into a regular file, so Node resolves drizzle-kit's dependencies
# from /usr/local/bin and cannot find its nested esbuild. Recreate the symlink.
RUN ln -sfn ../lib/node_modules/drizzle-kit/bin.cjs /usr/local/bin/drizzle-kit
# drizzle-kit resolves drizzle-orm and the pg driver from its own package
# location, not from /app, so link the app's pinned copies into the global tree.
RUN ln -sfn /app/node_modules/drizzle-orm /usr/local/lib/node_modules/drizzle-orm \
 && ln -sfn /app/node_modules/pg /usr/local/lib/node_modules/pg
COPY --chown=tract:tract package.json drizzle.config.ts ./
COPY --chown=tract:tract tsconfig.json ./tsconfig.json
COPY --chown=tract:tract src/db ./src/db
COPY --chown=tract:tract src/lib/password.ts src/lib/server-errors.ts src/lib/changelog.ts src/lib/channels.ts src/lib/story-media.ts ./src/lib/
COPY --chown=tract:tract scripts/initialize.ts ./scripts/initialize.ts
COPY --chown=tract:tract scripts/ensure-tract-channel.ts ./scripts/ensure-tract-channel.ts
COPY --chown=tract:tract scripts/migrate-logins.ts ./scripts/migrate-logins.ts
COPY --chown=tract:tract scripts/publish-channel-posts.ts ./scripts/publish-channel-posts.ts
COPY --chown=tract:tract scripts/migrate-email.ts ./scripts/migrate-email.ts
COPY --chown=tract:tract scripts/migrate-recovery.ts ./scripts/migrate-recovery.ts
COPY --chown=tract:tract scripts/drop-legacy-secret-relay.mjs ./scripts/drop-legacy-secret-relay.mjs
COPY --chown=tract:tract scripts/drop-legacy-schema-columns.mjs ./scripts/drop-legacy-schema-columns.mjs
COPY --chown=tract:tract scripts/container-start.sh ./scripts/container-start.sh
RUN chmod 0555 ./scripts/container-start.sh \
 && mkdir -p /app/data/stories \
 && chown -R tract:tract /app/data
USER tract
EXPOSE 3000
STOPSIGNAL SIGTERM
ENTRYPOINT ["/app/scripts/container-start.sh"]
