# syntax=docker/dockerfile:1

# ---- Build stage: install, test-free build of the web app and the server bundle ----
FROM node:22-slim AS build
WORKDIR /repo

# Copy only the manifests first so the dependency layer is cached between builds.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci

COPY . .
RUN npm run build

# The throwaway playback test page is only included when asked (used for the dev service).
ARG INCLUDE_SPIKES=false
RUN if [ "$INCLUDE_SPIKES" = "true" ]; then \
      mkdir -p web/dist/spikes && cp web/spikes/*.html web/dist/spikes/; \
    fi

# ---- Runtime stage: just Node, the single-file server, and the built web app ----
FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /repo/server/dist/server.mjs /repo/server/dist/server.mjs.map ./
COPY --from=build /repo/web/dist ./public

# Cloud Run sets PORT; 8080 is the default the server also uses.
ENV PORT=8080
EXPOSE 8080
USER node
CMD ["node", "--enable-source-maps", "server.mjs"]
