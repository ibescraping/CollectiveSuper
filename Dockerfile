# Build with the repository's locked Bun toolchain.
FROM oven/bun:1.5.0 AS build
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .
RUN bun run build
RUN bun install --production --frozen-lockfile

# Keep Node available for the sandbox CLI and Bun available for the application.
FROM node:22.24.0-bookworm-slim AS runtime
WORKDIR /app

COPY --from=build /usr/local/bin/bun /usr/local/bin/bun
RUN apt-get update \
    && apt-get install --no-install-recommends -y \
      bash \
      ca-certificates \
      curl \
      git \
      libstdc++6 \
      python3 \
      unzip \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=3000 \
    BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 \
    BUN_INSTALL_BIN=/usr/local/bin

COPY --from=build /app /app

RUN mkdir -p /app/.data/sef \
    && chmod 700 /app/.data /app/.data/sef \
    && test "$(node --version)" = "v22.24.0" \
    && test "$(bun --version)" = "1.5.0" \
    && bun -e "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE container_smoke (id INTEGER PRIMARY KEY)'); db.close();"

EXPOSE 3000
CMD ["bun", "run", "server.ts"]
