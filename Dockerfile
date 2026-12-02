# Cupid in one image: the engine is built with Emscripten, then a small Node
# image runs the YSWS site (Nuxt), which has the editor as one of its pages:
#
#   node platform/.output/server/index.mjs  (port 8787, the default)
#
# Settings come from the environment (platform/deploy/env.example). The site
# keeps nothing on the container's disk: its data is in PostgreSQL
# (DATABASE_URL) and uploaded files in Cloudflare R2 (R2_*), or in
# PostgreSQL until R2 is set up. No volume is needed.

FROM emscripten/emsdk:6.0.13 AS engine
WORKDIR /src
COPY build.py ./
COPY love love
COPY deps deps
COPY web web
RUN python3 build.py -j "$(nproc)" && rm -rf build

FROM node:24-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    TRUST_PROXY=1 \
    CUPID_ROOT=/app/platform
WORKDIR /app
# The site's dependencies first, so they're cached until the lock file
# changes. Nuxt and Vue are only needed to build it: they go after the build.
COPY platform/package.json platform/package-lock.json platform/
RUN cd platform && npm ci --include=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY platform platform
COPY web/shared web/shared
# The editor's examples, served at /editor/examples (nuxt.config.ts).
COPY web/examples web/examples
# The guides: the build bundles their text and code, and serves the folder
# at /guide-files for their pictures (nuxt.config.ts).
COPY web/guides web/guides
# The reference pages (cupid.lua's docs), bundled the same way.
COPY web/docs web/docs
# The pages (Nuxt): .output/ holds the built server and everything it needs.
RUN cd platform && npx nuxt build && npm prune --omit=dev --ignore-scripts && npm cache clean --force \
 && rm -rf .nuxt legacy
COPY --from=engine /src/dist dist
RUN sh platform/scripts/copy-player.sh /app/dist \
 && node platform/scripts/precompress.mjs platform/player \
 && rm -rf platform/data platform/data-dev platform/dev/data-dev
EXPOSE 8787
# Runs as the unprivileged "node" user; it needs to write nowhere.
USER node
CMD ["node", "platform/.output/server/index.mjs"]
