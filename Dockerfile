FROM node:22-bookworm-slim
ENV NODE_ENV=production TZ=America/Sao_Paulo
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --chown=node:node src ./src
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node migrations ./migrations
RUN mkdir -p uploads/action-plans uploads/punctual-actions && mkdir -p automation-storage && chown -R node:node uploads automation-storage
USER node
EXPOSE 3000
CMD ["node","src/server.js"]
