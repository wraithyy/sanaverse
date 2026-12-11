# deps: runtime + model CLIs + node modules. Changes rarely, so it stays cached.
FROM node:22-bookworm-slim AS deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates ripgrep \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g bun @anthropic-ai/claude-code @openai/codex @google/gemini-cli \
 && npm cache clean --force
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
RUN mkdir -p /state /world && chown node:node /state /world

# eye-deps: adds a headless Chromium with software WebGL, before any project code,
# so a code change never re-downloads the browser.
FROM deps AS eye-deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

# Code is baked into the image and the root filesystem is mounted read-only:
# beings can change the world, never the physics.
FROM deps AS base
COPY cosmos.toml tsconfig.json ./
COPY core ./core
COPY viz ./viz
USER node
ENV HOME=/home/node COSMOS_WORLD=/world
ENTRYPOINT ["bun"]

FROM eye-deps AS eye
COPY cosmos.toml tsconfig.json ./
COPY core ./core
COPY viz ./viz
USER node
ENV HOME=/tmp COSMOS_WORLD=/world CHROMIUM_PATH=/usr/bin/chromium
ENTRYPOINT ["bun"]
