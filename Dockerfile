# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS base
ENV NODE_ENV=production HOME=/home/node
WORKDIR /opt/botphone
RUN command -v bash && command -v flock && mkdir -p /opt/persona /home/node/.local/share/botphone \
    && chmod 700 /home/node/.local/share/botphone && chown -R node:node /home/node/.local

FROM base AS build
RUN chown node:node /opt/botphone
USER 1000:1000
COPY --chown=node:node app/package*.json ./
RUN npm ci --ignore-scripts --omit=dev --omit=optional --no-fund --no-audit
COPY --chown=node:node app/*.mjs app/dashboard.html ./
COPY --chown=node:node app/test/ ./test/
COPY --chown=node:node app/entrypoint.sh ./
RUN --network=none node --test

FROM base AS botphone
COPY --from=build /opt/botphone/node_modules ./node_modules
COPY --from=build /opt/botphone/*.mjs /opt/botphone/entrypoint.sh /opt/botphone/dashboard.html /opt/botphone/package.json ./
USER 1000:1000
ENTRYPOINT ["bash", "/opt/botphone/entrypoint.sh"]
CMD ["menu"]
