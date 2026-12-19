FROM ghcr.io/m1k1o/neko/chromium:3.2.0
USER root
COPY policies.json /etc/chromium/policies/managed/policies.json
COPY janela.sh /usr/local/bin/janela.sh
RUN sed -i 's/\r$//' /usr/local/bin/janela.sh && \
    sed -i '/^command=.*chromium/,/^stopsignal=/{ /^stopsignal=/!d; }' /etc/neko/supervisord/chromium.conf && \
    sed -i '/^\[program:chromium\]/a command=/usr/bin/chromium --no-sandbox --disable-dev-shm-usage --no-first-run --no-default-browser-check --password-store=basic --start-maximized --user-data-dir=/perfil https://outlook.office.com/mail/0/' /etc/neko/supervisord/chromium.conf && \
    grep -q '^command=/usr/bin/chromium ' /etc/neko/supervisord/chromium.conf && \
    test -x /usr/bin/supervisord && test "$(id -u neko)" = 1000
HEALTHCHECK NONE
CMD ["sh","/usr/local/bin/janela.sh"]
