# API image (Render / any container host). Bundles the analysis toolchain and runs the
# sandbox in restricted local mode, since nested Docker is not available on most PaaS.
# Ubuntu 24.04 base keeps the toolchain identical to the verification sandbox image.
FROM node:22-bookworm-slim AS node
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
RUN apt-get update \
 && apt-get install -y --no-install-recommends gcc g++ clang-tidy cppcheck flawfinder binutils libc6-dev util-linux ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY client/package*.json client/
RUN npm --prefix client ci
COPY client client
RUN npm --prefix client run build
COPY server/package*.json server/
RUN npm --prefix server ci --omit=dev
COPY server server
COPY samples samples
ENV NODE_ENV=production PORT=4000 SANDBOX_MODE=local
EXPOSE 4000
CMD ["node", "server/src/index.js"]
