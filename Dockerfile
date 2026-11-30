# syntax=docker/dockerfile:1

# --- build -----------------------------------------------------------------
FROM node:22-alpine AS build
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
