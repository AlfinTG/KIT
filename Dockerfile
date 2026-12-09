# Multi-stage build for the Kit API.
# The app is built separately with EAS; only the server runs here.

FROM node:22-alpine AS build
WORKDIR /repo

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY app/package.json app/
RUN npm ci

COPY tsconfig.base.json ./
COPY shared ./shared
COPY server ./server

RUN npm run build -w shared
# Generate the production client from the Postgres schema; no DB connection needed.
ENV DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder"
RUN npx prisma generate --schema server/prisma/schema.postgres.prisma
RUN npm run build -w server

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

RUN apk add --no-cache openssl

COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/shared/dist ./shared/dist
COPY --from=build /repo/shared/package.json ./shared/
COPY --from=build /repo/server/dist ./server/dist
COPY --from=build /repo/server/prisma ./server/prisma
COPY --from=build /repo/server/package.json ./server/

WORKDIR /app/server
EXPOSE 4000

# Push the schema, then serve. Safe to re-run: db push is idempotent.
CMD ["sh", "-c", "npx prisma db push --schema prisma/schema.postgres.prisma --skip-generate && node dist/src/index.js"]
