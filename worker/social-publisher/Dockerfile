# REBX social publishing worker.
#
# Unlike the render worker, this one shares code with the web app (Prisma client,
# `@/lib/publishing-worker`, token encryption, OAuth refresh helpers), so the
# build context must be the REPO ROOT:
#
#   docker build -f worker/social-publisher/Dockerfile -t rebx-social-publisher .
#
# (docker-compose.yml in this directory does this for you.)
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    NODE_OPTIONS=--enable-source-maps

# openssl: required by the Prisma query engine on Debian slim.
# tini: forwards SIGTERM so the worker can finish in-flight jobs before exiting.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        openssl \
        ca-certificates \
        tini \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependencies first so code changes don't invalidate the install layer.
# The worker runs TypeScript through tsx (a devDependency), so dev deps are kept;
# NODE_ENV=production would otherwise make npm skip them.
# --ignore-scripts: nothing here needs install scripts; Prisma is generated below.
COPY package.json package-lock.json ./
RUN npm ci --include=dev --ignore-scripts

COPY prisma ./prisma
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src
# Only src: never copy the whole directory, which may hold .env.worker on the host.
COPY worker/social-publisher/src ./worker/social-publisher/src

RUN chown -R node:node /app
USER node

# Fail the build if the worker's module graph can't be loaded (for example a
# missing dependency or a path-alias problem). This imports but does not start it.
RUN node --conditions=react-server --import tsx \
        --input-type=module -e 'await import("@/lib/publishing-worker"); console.log("worker modules load OK")'

# `--conditions=react-server` is required: the shared libs import "server-only",
# which throws on load unless that export condition is set.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--conditions=react-server", "--import", "tsx", "worker/social-publisher/src/index.ts"]
