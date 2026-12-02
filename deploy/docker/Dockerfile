# HollerKey's self-hosting images (P6.1, D-12): one build, two images.
#
#   web    pages, the HTTP API, the rooms' /ws and the migrator (node build/start.js)
#   voice  the voice service: signalling on /voice and the encrypted audio on
#          UDP and TCP, with mediasoup's worker beside it (node build/voice/voice.js)
#
# Built from the repository's root by deploy/docker/compose.yaml:
#
#   docker build -f deploy/docker/Dockerfile --target web -t hollerkey-web .
#   docker build -f deploy/docker/Dockerfile --target voice -t hollerkey-voice .
#
# The release is what deploy/update.sh runs on hollerkey.com: `pnpm build`'s
# bundles, which need no node_modules. Node and pnpm are the versions web/
# pins (web/.node-version, packageManager). REVISION, when given, is the commit
# /healthz names.

ARG NODE_IMAGE=node:26.13.1-trixie
ARG NODE_SLIM_IMAGE=node:26.13.1-trixie-slim

FROM ${NODE_IMAGE} AS build
# pnpm at the version web/package.json names (Node 26 has no corepack).
RUN npm install --global --no-fund --no-audit pnpm@12.18.0
WORKDIR /src/web
# The dependencies first, so a change to the source alone reuses this layer.
# mediasoup's install fetches its prebuilt worker, or builds it with the
# compilers and Python this image has.
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
COPY web/patches ./patches
RUN pnpm install --frozen-lockfile
COPY licenses/browser-packages.txt /src/licenses/browser-packages.txt
COPY web/ ./
RUN pnpm build
ARG REVISION=
RUN if [ -n "$REVISION" ]; then echo "$REVISION" > REVISION; else : > REVISION; fi

# What both images run as: Node's own unprivileged user, with nothing of the
# build but the release.
FROM ${NODE_SLIM_IMAGE} AS release
ENV NODE_ENV=production
LABEL org.opencontainers.image.source="https://github.com/dunamismax/hollerkey" \
	org.opencontainers.image.url="https://hollerkey.com" \
	org.opencontainers.image.documentation="https://github.com/dunamismax/hollerkey/blob/main/docs/self-hosting.md" \
	org.opencontainers.image.licenses="GPL-3.0-or-later"
WORKDIR /srv/hollerkey
COPY --from=build /src/web/package.json /src/web/REVISION ./

FROM release AS web
LABEL org.opencontainers.image.title="HollerKey Web" \
	org.opencontainers.image.description="Anonymous end-to-end encrypted voice platform — SvelteKit site, HTTP API, room WebSocket, and PostgreSQL migrator"
COPY --from=build /src/web/drizzle ./drizzle
COPY --from=build /src/web/build ./build
RUN rm -rf build/voice
USER node
ENV HOST=127.0.0.1 PORT=4324
EXPOSE 4324
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
	CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "build/start.js"]

FROM release AS voice
LABEL org.opencontainers.image.title="HollerKey Voice" \
	org.opencontainers.image.description="Standalone mediasoup SFU and voice signalling service for HollerKey"
COPY --from=build /src/web/build/voice ./build/voice
USER node
ENV HOST=127.0.0.1 PORT=4325
EXPOSE 4325 3479/udp 3479/tcp
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
	CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "build/voice/voice.js"]
