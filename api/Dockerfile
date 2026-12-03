FROM node:22-alpine
WORKDIR /app
COPY server.js .
COPY lib ./lib
RUN mkdir -p /data && chown node:node /data
USER node
ENV PORT=8787 DATA_DIR=/data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/api/health || exit 1
CMD ["node", "server.js"]
