FROM node:22-alpine
RUN corepack enable
WORKDIR /repo
ENV NODE_ENV=production
COPY package.json pnpm-workspace.yaml ./
COPY packages ./packages
COPY apps/collab ./apps/collab
RUN pnpm install --frozen-lockfile=false --filter collab...
WORKDIR /repo/apps/collab
USER node
EXPOSE 1234
CMD ["pnpm", "start"]
