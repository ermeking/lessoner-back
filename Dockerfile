FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable
# Prisma's schema engine (`migrate deploy`) needs OpenSSL.
RUN apk add --no-cache openssl

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
# prisma.config.ts reads the address, `generate` does not connect to it.
RUN DATABASE_URL=postgresql://build pnpm prisma generate
RUN pnpm build

FROM base AS runtime
ENV NODE_ENV=production
ENV MEDIA_DIR=/app/media
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod && pnpm store prune
COPY --from=build /app/dist ./dist
COPY prisma ./prisma
COPY prisma.config.ts ./
# The volume with lesson pictures takes the owner of this folder.
RUN mkdir media && chown node:node media
USER node
EXPOSE 3000
# Migrations run before the start: a failed one stops the container, the old data is not touched.
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && exec node dist/src/main.js"]
