# syntax=docker/dockerfile:1

# ---------- Stage 1: Install production dependencies only ----------
FROM node:22-alpine AS deps

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force \
    # Strip documentation, source maps, and TypeScript declarations not needed at runtime
    && find node_modules -type f \( -name "*.md" -o -name "*.markdown" -o -name "*.map" -o -name "*.d.ts" -o -name "*.d.mts" -o -name "*.d.cts" -o -name "*.ts" -o -name "LICENSE*" -o -name "CHANGELOG*" \) -delete \
    && find node_modules -type d \( -name "test" -o -name "tests" -o -name "__tests__" -o -name "docs" -o -name "examples" \) -exec rm -rf {} +

# ---------- Stage 2: Minimal runtime image ----------
FROM node:22-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src

RUN mkdir -p /app/uploads/blueprints /app/uploads/generated-models /app/uploads/previews \
    && chown -R node:node /app

USER node

EXPOSE 5000

CMD ["node", "src/server.js"]
