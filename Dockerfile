# Stage 1: Build Frontend
FROM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: Production Runtime
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001

COPY package*.json ./
RUN npm ci --omit=dev && npm install -g tsx
COPY --from=builder /app/dist ./dist
COPY server ./server
COPY db ./db
COPY scripts ./scripts

RUN mkdir -p /app/data/uploads
EXPOSE 3001

# 127.0.0.1, not localhost: where Docker maps localhost to ::1 first, BusyBox wget does not
# fall back to IPv4 and the server (bound to 0.0.0.0) would be reported unhealthy.
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3001}/api/health" || exit 1

CMD ["tsx", "server/index.ts"]
