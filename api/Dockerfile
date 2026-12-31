FROM node:22-alpine
WORKDIR /app
COPY server.js .
COPY restore.js .
COPY lib ./lib
# The data, and the nightly copies of it (install.sh mounts the volume sleutel_backups here and sets BACKUP_DIR): an empty
# named volume takes the owner of the image's folder, so the API can write its first copy.
RUN mkdir -p /data /backups && chown node:node /data /backups
# The version of the Sleutel client this checkout goes with (its clients/VERSION, which install.sh gives as this
# argument), where server.js reads it. It is part of the image, not a setting of the container, so that install.sh,
# which keeps the settings of the running API for the next one, never carries an older version on.
ARG CLIENT_VERSION=none
RUN mkdir -p /clients && printf '%s\n' "$CLIENT_VERSION" > /clients/VERSION
USER node
ENV PORT=8787 DATA_DIR=/data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/api/health || exit 1
CMD ["node", "server.js"]
