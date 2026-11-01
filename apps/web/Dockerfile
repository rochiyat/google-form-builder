FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
ARG API_INTERNAL_URL=http://api:8080
ARG NEXT_PUBLIC_COLLAB_URL=/collab
ENV API_INTERNAL_URL=$API_INTERNAL_URL NEXT_PUBLIC_COLLAB_URL=$NEXT_PUBLIC_COLLAB_URL NEXT_TELEMETRY_DISABLED=1
COPY package.json pnpm-workspace.yaml ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile=false && pnpm --filter web build

FROM node:22-alpine
RUN corepack enable
WORKDIR /repo
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /repo ./
WORKDIR /repo/apps/web
EXPOSE 3000
CMD ["pnpm", "start"]
