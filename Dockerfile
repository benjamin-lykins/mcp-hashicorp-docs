# syntax=docker/dockerfile:1

# --- build -----------------------------------------------------------------
# Pinned to the *builder's* architecture, not the target's. Everything this
# stage emits -- compiled JS in dist/ and a pure-JS production node_modules
# (verified: no .node binaries, no os/cpu-gated packages across all 92
# production packages) -- is architecture-independent. Without the pin, a
# multi-arch build reruns `npm ci`, `tsc` and `npm ci --omit=dev` under QEMU
# emulation for each non-native target to produce byte-identical output,
# which took a linux/amd64+linux/arm64 build from ~1 minute to over 25.
#
# This is only safe while production dependencies stay pure JS. Adding one
# with a native addon would bake the builder's binary into every arch, so
# drop the pin if that ever changes. `npm run docker:build:multiarch` builds
# both targets locally without pushing.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app

# Install with devDependencies so tsc is available, keyed on the lockfile so
# this layer caches until dependencies actually change.
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Re-resolve to production-only dependencies for the runtime image.
RUN npm ci --omit=dev


# --- runtime ---------------------------------------------------------------
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    # Keep the catalog cache on an explicit path so it can be a volume.
    # Without a volume this is just container-local and rebuilt (~1s) per run.
    HASHICORP_DOCS_CACHE_DIR=/cache

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

# Run unprivileged. `node` (uid 1000) ships with the base image.
RUN mkdir -p /cache && chown -R node:node /cache
USER node

VOLUME ["/cache"]

# MCP stdio transport: the server speaks JSON-RPC on stdin/stdout, so this
# image must be run with `-i` and must never be given `-t` (a TTY would
# corrupt the protocol stream). All logging goes to stderr.
ENTRYPOINT ["node", "dist/index.js"]
