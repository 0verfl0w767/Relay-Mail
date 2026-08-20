FROM node:26-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable

FROM base AS dependencies
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM base AS builder
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY . .
RUN pnpm build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 relay
COPY --from=dependencies --chown=relay:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=relay:nodejs /app/.next ./.next
COPY --from=builder --chown=relay:nodejs /app/public ./public
COPY --from=builder --chown=relay:nodejs /app/package.json ./package.json
USER relay
EXPOSE 3001
CMD ["pnpm", "start"]
