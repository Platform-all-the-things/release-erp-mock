# Multi-arch base pinned by digest (matches repo Dockerfile).
FROM docker.io/library/node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400
WORKDIR /app
ENV NODE_ENV=production PORT=8090
COPY server.mjs ./server.mjs
USER node
EXPOSE 8090
CMD ["node", "server.mjs"]
