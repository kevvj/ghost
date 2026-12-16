FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl && rm -rf /var/lib/apt/lists/*
# yt-dlp: el mismo que usa el bot de WhatsApp (sirve con casi cualquier red social).
RUN ARCH=$(uname -m) && case "$ARCH" in aarch64) F=yt-dlp_linux_aarch64 ;; *) F=yt-dlp_linux ;; esac \
  && curl -fsSL -o /usr/local/bin/yt-dlp "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$F" && chmod 755 /usr/local/bin/yt-dlp && chown node /usr/local/bin/yt-dlp
WORKDIR /app
COPY package.json links.mjs servidor.mjs ./
ENV NODE_ENV=production
USER node
# Las redes cambian seguido: yt-dlp se actualiza al arrancar y una vez al día (servidor.mjs).
CMD ["sh", "-c", "yt-dlp -U >/dev/null 2>&1; exec node servidor.mjs"]
