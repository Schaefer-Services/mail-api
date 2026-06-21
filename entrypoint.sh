#!/bin/sh
set -e

# Option B: Repo is in image, pull latest changes on container start
cd /app

echo "=== Mail API - Startup ==="
echo "Current commit: $(git rev-parse --short HEAD 2>/dev/null || echo 'unknown')"
echo "Pulling latest changes from origin..."

if git fetch origin 2>&1; then
    BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "main")
    LOCAL=$(git rev-parse HEAD)
    REMOTE=$(git rev-parse "origin/$BRANCH" 2>/dev/null || echo "$LOCAL")

    if [ "$LOCAL" != "$REMOTE" ]; then
        echo "Updates found! Resetting to origin/$BRANCH..."
        git reset --hard "origin/$BRANCH"

        # Re-install deps if package.json changed
        if ! git diff --quiet HEAD@{1} HEAD -- package.json 2>/dev/null; then
            echo "package.json changed, re-installing dependencies..."
            npm install
        fi

        # Rebuild TypeScript if src/ changed
        if ! git diff --quiet HEAD@{1} HEAD -- src/ tsconfig.json 2>/dev/null; then
            echo "Source changed, rebuilding..."
            npm run build
            npm prune --production
        fi

        echo "Now at commit: $(git rev-parse --short HEAD)"
    else
        echo "Already up to date."
    fi
else
    echo "WARNING: git fetch failed, starting with image code"
fi

echo "=== Starting Mail API ==="
exec node dist/server.js
