# A small Linux desktop with real apps, for scripts/qa/smoke-linux-computer-use.mjs. It is started
# without a network, and nothing in it is shipped.
FROM node:24-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      procps dbus at-spi2-core libglib2.0-bin gsettings-desktop-schemas dconf-gsettings-backend \
      xvfb openbox x11-utils xdotool sway \
      mousepad galculator keepassxc xterm zenity \
      libxkbcommon0 libxi6 libx11-6 fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
COPY session.sh /usr/local/bin/desktop-session
USER node
WORKDIR /home/node
