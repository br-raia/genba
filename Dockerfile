# Genba on a server, for a team. docs/server.md says how to run it.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json vite.config.ts ./
COPY scripts/clean.mjs scripts/clean.mjs
COPY src src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
# git reads the lines when they are kept in a repository (GENBA_LINES_REPO).
RUN apk add --no-cache git && mkdir /data && chown node:node /data
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
COPY package.json LICENSE ./
COPY docs/telemetry.md docs/telemetry.md

# Everything Genba keeps is in /data: the lines in /data/lines, its own notes in /data/.genba.
VOLUME /data
USER node
EXPOSE 4747
# The health route says that Genba answers, and nothing about the account.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4747/healthz').then((answer) => process.exit(answer.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "dist/cli/main.js"]
CMD ["serve", "--dir", "/data", "--port", "4747"]
