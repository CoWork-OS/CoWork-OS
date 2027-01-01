#!/bin/bash
# desktop-session x11|wayland <command>: runs a command inside a desktop session with its own
# message bus and accessibility service. The Wayland one is sway without a screen.
kind=$1
shift
export XDG_RUNTIME_DIR=/tmp/runtime XDG_SESSION_TYPE=$kind
mkdir -p "$XDG_RUNTIME_DIR" ~/.config/sway
chmod 700 "$XDG_RUNTIME_DIR"
if [ "$kind" = x11 ]; then
  export DISPLAY=:1 XDG_CURRENT_DESKTOP=openbox
  Xvfb :1 -screen 0 1280x800x24 -nolisten tcp >/tmp/display.log 2>&1 &
  for _ in $(seq 1 50); do xdpyinfo >/dev/null 2>&1 && break; sleep 0.1; done
else
  export XDG_CURRENT_DESKTOP=sway GDK_BACKEND=wayland
  export WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman
  echo "output HEADLESS-1 resolution 1280x800" >~/.config/sway/config
fi
exec dbus-run-session -- bash -c '
  gsettings set org.gnome.desktop.interface toolkit-accessibility true
  /usr/libexec/at-spi-bus-launcher --launch-immediately >/tmp/accessibility.log 2>&1 &
  if [ "$XDG_SESSION_TYPE" = x11 ]; then
    openbox >/tmp/desktop.log 2>&1 &
  else
    sway >/tmp/desktop.log 2>&1 &
    for _ in $(seq 1 50); do
      WAYLAND_DISPLAY=$(ls "$XDG_RUNTIME_DIR" | grep -m1 "^wayland-[0-9]*$") && break
      sleep 0.1
    done
    export WAYLAND_DISPLAY
    export SWAYSOCK=$(ls "$XDG_RUNTIME_DIR"/sway-ipc.*.sock | head -1)
  fi
  sleep 0.5
  "$@"
' desktop "$@"
