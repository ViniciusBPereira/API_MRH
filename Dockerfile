FROM node:22-bookworm-slim
ENV NODE_ENV=production TZ=America/Sao_Paulo
ENV PUPPETEER_SKIP_DOWNLOAD=true
WORKDIR /app
ARG IGESP_LEGACY_DESKTOP=false
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation $(if [ "$IGESP_LEGACY_DESKTOP" = true ]; then echo socat x11vnc xauth xvfb; fi) && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node src ./src
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node migrations ./migrations
RUN mkdir -p uploads/action-plans uploads/punctual-actions automation-storage whatsapp-session outlook-session igesp-outlook-session && chown -R node:node uploads automation-storage whatsapp-session outlook-session igesp-outlook-session && chmod 700 whatsapp-session outlook-session igesp-outlook-session
USER node
EXPOSE 3000
CMD ["node","src/server.js"]
