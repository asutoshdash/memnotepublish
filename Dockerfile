FROM node:22.13.1-bookworm

WORKDIR /opt/memnote
RUN npm install --global npm@11.13.0 && npm install --global @openai/codex@0.169.0 \
    && test "$(codex --version)" = 'codex-cli 0.169.0'
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build:service
# Codex ships a matching sandbox helper in its platform package.
RUN set -eu; helper="$(find /usr/local/lib/node_modules/@openai/codex -path '*/codex-resources/bwrap' -type f)"; \
    test -x "$helper" && ln -s "$helper" /usr/local/bin/bwrap
ENV CODEX_HOME=/home/node/.codex
RUN install -d -m 0700 -o node -g node /data /home/node/.codex
COPY --chown=node:node docker/AGENTS.md /home/node/.codex/AGENTS.md
USER node
CMD ["node", "dist/acceptance/main.js", "lifecycle-inspect", "--directory", "/data/sqlite-v4-retry-01"]
