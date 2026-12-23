FROM node:22-bookworm-slim AS deps
WORKDIR /opt/mrh
ENV PUPPETEER_SKIP_DOWNLOAD=true
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM ghcr.io/m1k1o/neko/chromium:3.2.0
USER root
COPY --from=deps /usr/local/bin/node /usr/local/bin/node
COPY --from=deps /opt/mrh /opt/mrh
COPY src/modules/regulatorio/ /opt/mrh/regulatorio/
COPY src/modules/igesp/outlook.js /opt/mrh/igesp/outlook.js
COPY src/modules/asos/smartvc-navegador.js /opt/mrh/asos/smartvc-navegador.js
COPY deploy/outlook/policies.json /etc/chromium/policies/managed/policies.json
COPY deploy/outlook/servico.mjs deploy/outlook/testar-chromium.mjs /opt/mrh/
RUN sed -i '/^command=.*chromium/,/^stopsignal=/{ /^stopsignal=/!d; }' /etc/neko/supervisord/chromium.conf && \
    sed -i '/^\[program:chromium\]/a command=/usr/bin/flock -n -F /perfil/.mrh-worker.lock /usr/local/bin/node /opt/mrh/servico.mjs' /etc/neko/supervisord/chromium.conf && \
    sed -i '/^\[program:neko\]/a autostart=false' /etc/neko/supervisord.conf && \
    sed -i '/^stopsignal=INT/a killasgroup=true\nstopwaitsecs=35' /etc/neko/supervisord/chromium.conf && \
    grep -q '^autostart=false' /etc/neko/supervisord.conf && \
    test -x /usr/bin/flock && grep -q '^command=/usr/bin/flock' /etc/neko/supervisord/chromium.conf && \
    test "$(id -u neko)" = 1000 && node --version
# Confira os módulos compartilhados que os dois serviços carregam no início.
RUN cd /opt/mrh && node --input-type=module -e "import './regulatorio/whatsapp-web.js'; import './regulatorio/outlook-web.js'; import './regulatorio/rascunho-outlook.js'; import './asos/smartvc-navegador.js'; import './igesp/outlook.js';"
# Detecta políticas incompatíveis com a automação antes de substituir a imagem ativa.
RUN su -s /bin/sh neko -c 'node /opt/mrh/testar-chromium.mjs --headless'
HEALTHCHECK NONE
CMD ["/usr/bin/supervisord","-c","/etc/neko/supervisord.conf"]
