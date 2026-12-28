#!/bin/sh
# Starts a screen inside this desktop: a virtual screen, a window manager and a viewer.
#
#   start-screen NUMBER        reads the viewer passwords from stdin, and returns once the
#                              screen can be used and watched
#   start-screen NUMBER stop   closes the screen's windows and removes its private files
#
# Screen 1 is the desktop itself (see start-desktop.sh); 2 to 9 belong to a task's sub-agents.
# Screens keep windows, keyboard, pointer and browser apart. They are no security boundary:
# everything in this desktop runs as one user and shares the work folder.
set -eu

number="$1"
case "$number" in
  [1-9]) ;;
  *) echo "The screen number must be 1 to 9" >&2; exit 2 ;;
esac
display=":$number"
dir="/tmp/cowork-screen-$number"

# Each of the screen's own programs, by how its command line starts or names its folder.
signal_all() {
  pkill "$1" -f -- "--user-data-dir=$dir/browser" || true
  pkill "$1" -f -- "^x11vnc -display $display " || true
  pkill "$1" -f -- "^Xvfb $display " || true
}
is_up() {
  pgrep -f -- "--user-data-dir=$dir/browser|^x11vnc -display $display |^Xvfb $display " >/dev/null
}

# Also before a start, so nothing of an earlier user of this number is left.
signal_all -TERM
i=0
while is_up && [ "$i" -lt 30 ]; do
  i=$((i + 1))
  sleep 0.1
done
signal_all -KILL
rm -rf "$dir" "/tmp/.X$number-lock" "/tmp/.X11-unix/X$number"
if [ "${2:-}" = "stop" ]; then exit 0; fi

umask 077
mkdir -p "$dir"
cat > "$dir/passwd"
export DISPLAY="$display"

Xvfb "$display" -screen 0 "$SCREEN_SIZE" -nolisten tcp </dev/null >"$dir/xvfb.log" 2>&1 &
i=0
until xdotool getdisplaygeometry >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt 100 ]; then
    echo "The virtual screen did not start" >&2
    exit 1
  fi
  sleep 0.1
done

openbox </dev/null >"$dir/openbox.log" 2>&1 &

# x11vnc deletes the password file once read, and goes to the background once it listens.
x11vnc -display "$display" -passwdfile "rm:$dir/passwd" -localhost -rfbport "$((5899 + number))" \
  -forever -shared -quiet -bg -o "$dir/x11vnc.log" </dev/null >/dev/null 2>&1
