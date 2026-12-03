FROM node:22-alpine
WORKDIR /app
COPY runner.js egress.js ./
COPY lib ./lib
ENV PORT=8790
EXPOSE 8790
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8790/health || exit 1
CMD ["node", "runner.js"]
