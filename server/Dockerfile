# ANANTA AI Backend Production Container
FROM node:22-alpine AS builder
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/tsconfig.json ./
COPY server/src ./src
COPY server/migrations ./migrations
RUN npm run typecheck

FROM node:22-alpine AS runtime
WORKDIR /app/server
ENV NODE_ENV=production
ENV PORT=8787
ENV HOST=0.0.0.0
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/server/src ./src
COPY --from=builder /app/server/migrations ./migrations
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["sh", "-c", "npm run migrate && npm start"]
