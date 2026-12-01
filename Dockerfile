# ==============================================================================
# Multi-stage Dockerfile — TrabajaYa Perú (conectaoficios)
# Optimizado para despliegue horizontal stateless en Docker / Cloud Run / K8s
# ==============================================================================

FROM node:22-alpine AS builder
WORKDIR /app

ARG VITE_API_URL=https://api.trabajaya-ya.bid
ENV VITE_API_URL=$VITE_API_URL

COPY package.json package-lock.json ./
RUN npm ci --legacy-peer-deps --no-audit --no-fund

COPY . .
RUN npm run build && \
    npx esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=dist/server.mjs

# Imagen productiva ligera sin herramientas de compilación innecesarias
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

RUN addgroup -S trabajaya && adduser -S trabajaya -G trabajaya

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --legacy-peer-deps --no-audit --no-fund && rm -rf /root/.npm

COPY --from=builder /app/dist ./dist

RUN mkdir -p /app/.data && chown -R trabajaya:trabajaya /app
USER trabajaya

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/api/health" || exit 1

CMD ["node", "dist/server.mjs"]
