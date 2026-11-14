# The per-user sandbox: vendor agent CLIs (Codex, Claude Code) run here, driven over ACP by the Sandbox Durable Object
# through `ctx.container.exec`. No server inside; the container only needs to stay up.
FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git curl ripgrep python3 python3-venv \
  && rm -rf /var/lib/apt/lists/*

# Pinned so an image rebuild never changes an engine silently.
RUN npm install -g @openai/codex@0.169.0 @agentclientprotocol/codex-acp@2.6.0 \
    @anthropic-ai/claude-code@2.1.325 @agentclientprotocol/claude-agent-acp@0.107.0 \
  && npm cache clean --force


RUN useradd --create-home --shell /bin/bash agent && mkdir -p /workspace && chown agent:agent /workspace

USER agent
WORKDIR /workspace

ENTRYPOINT ["sleep", "infinity"]
