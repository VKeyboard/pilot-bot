FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

COPY src ./src

RUN mkdir -p /data && chown -R 1000:1000 /app /data
USER 1000

ENV PORT=7860 DATA_DIR=/data NODE_ENV=production
EXPOSE 7860
CMD ["node", "src/index.js"]
