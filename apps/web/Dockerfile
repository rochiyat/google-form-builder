FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
ARG API_INTERNAL_URL=http://api:8080
# Kosong = kolaborasi real-time nonaktif; editor memakai autosave biasa.
ARG NEXT_PUBLIC_COLLAB_URL=/collab
ENV API_INTERNAL_URL=$API_INTERNAL_URL NEXT_PUBLIC_COLLAB_URL=$NEXT_PUBLIC_COLLAB_URL NEXT_TELEMETRY_DISABLED=1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile=false --filter web... && pnpm --filter web build

# Hanya server standalone hasil trace + aset statis (tanpa node_modules penuh).
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
