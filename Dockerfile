# Cupid in one image: the engine is built with Emscripten, then a small Node
# image runs either the YSWS site or the editor.
#
#   the site:    node platform/src/server.js          (port 8787, the default)
#   the editor:  node platform/scripts/serve-editor.mjs (port 8080)
#
# Settings come from the environment (platform/deploy/env.example). Keep the
# site's DATA_DIR (/data) on a persistent volume: it holds the database and
# the game files.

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
    DATA_DIR=/data \
    TRUST_PROXY=1
WORKDIR /app
COPY platform platform
COPY web/shared web/shared
COPY --from=engine /src/dist dist
RUN sh platform/scripts/copy-player.sh /app/dist \
 && node platform/scripts/precompress.mjs platform/public/player \
 && rm -rf platform/data-dev platform/dev/data-dev \
 && mkdir -p /data && chown node:node /data \
 && command -v setpriv
EXPOSE 8787
# The entrypoint gives the data volume to the "node" user and then runs the
# command as "node", not as root (platform/deploy/entrypoint.sh).
ENTRYPOINT ["/app/platform/deploy/entrypoint.sh"]
CMD ["node", "platform/src/server.js"]
