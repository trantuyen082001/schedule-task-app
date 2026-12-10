FROM node:20-bookworm-slim

# Build tools are needed only if better-sqlite3 has to compile from source.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force

COPY src ./src
RUN mkdir -p /app/data/files

ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/app/data/schedules.db \
    FILE_BASE_DIR=/app/data/files

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/index.js"]
