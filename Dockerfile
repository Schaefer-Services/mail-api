FROM node:22-slim

# Install git + ca-certificates + build deps for better-sqlite3
RUN apt-get update && apt-get install -y --no-install-recommends \
    git ca-certificates python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Clone repo at build time (cached layer)
# This is a public repo - no auth needed
RUN git clone https://gitlab.com/schaefer-services/mail-api.git . \
    && npm install \
    && npm run build \
    && npm prune --production

# Copy entrypoint script
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# Volume for SQLite database
VOLUME ["/app/data"]

EXPOSE 12800

# Use entrypoint that pulls latest changes before starting
ENTRYPOINT ["/entrypoint.sh"]
