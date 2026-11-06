# The per-user sandbox: vendor agent CLIs run here, driven over ACP by the Sandbox Durable Object
# through `ctx.container.exec`. No server inside; the container only needs to stay up.
FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git curl ripgrep \
  && rm -rf /var/lib/apt/lists/*

# Pinned so an image rebuild never changes an engine silently.
RUN npm install -g @anthropic-ai/claude-code@2.1.318 @agentclientprotocol/claude-agent-acp@0.101.0 \
    @openai/codex@0.167.0 @agentclientprotocol/codex-acp@2.5.0 \
  && npm cache clean --force

# npm skips Claude Code's per-platform native binary in this image; install it for the image's own arch.
# The ACP adapter's Agent SDK then uses it through CLAUDE_CODE_EXECUTABLE.
RUN arch="$(dpkg --print-architecture | sed 's/amd64/x64/')" \
  && cd /usr/local/lib/node_modules/@anthropic-ai/claude-code \
  && npm install --no-save --no-audit --no-fund "@anthropic-ai/claude-code-linux-${arch}@2.1.318" \
  && claude --version

RUN useradd --create-home --shell /bin/bash agent && mkdir -p /workspace && chown agent:agent /workspace

USER agent
WORKDIR /workspace

ENTRYPOINT ["sleep", "infinity"]
