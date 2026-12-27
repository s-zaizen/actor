# The page is built once and served by the server.
FROM node:22-bookworm-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json web/.npmrc ./
RUN npm ci
COPY web/ ./
RUN npm run build

# Runtime: Node, the Docker CLI (an agent talks to the host daemon through the
# mounted socket), git, gh and the devcontainer CLI. A task's Claude Code runs
# inside the task's devcontainer, not here; the one installed here reads the
# tasks' records for the server's self improvement, without tools.
FROM node:22-bookworm-slim

ARG DEVCONTAINER_CLI_VERSION=0.91.0
ARG CLAUDE_CODE_VERSION=latest

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git git-lfs gnupg openssh-client \
    && install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
    && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli.gpg \
    && chmod a+r /etc/apt/keyrings/docker.asc /etc/apt/keyrings/githubcli.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" > /etc/apt/sources.list.d/docker.list \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends docker-ce-cli docker-compose-plugin docker-buildx-plugin gh \
    && rm -rf /var/lib/apt/lists/*

RUN npm install -g @devcontainers/cli@${DEVCONTAINER_CLI_VERSION} @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}

WORKDIR /app/server
COPY server/package.json server/package-lock.json server/.npmrc ./
RUN npm ci --omit=dev
COPY server/src ./src
COPY --from=web /web/dist /app/web/dist
COPY factory.yaml /app/factory.yaml
COPY stages /app/stages
COPY scorers /app/scorers

# One image for both parts: the server (the default command) and a node's
# agent (`node src/agent.ts`). Either may run as any user.
ENV ACTOR_ROOT=/app ACTOR_HOST=0.0.0.0 ACTOR_PORT=12000
EXPOSE 12000 12001 12002
CMD ["node", "src/main.ts"]
