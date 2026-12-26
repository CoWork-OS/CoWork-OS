#!/bin/sh
# Starts the bot's desktop: its screen, and the password-protected web viewer on port 6080 that
# reaches every screen of this desktop. CoWork writes the viewer passwords to $HOME/.vnc/passwd
# right after the container starts (a full-access one, then a view-only one after
# __BEGIN_VIEWONLY__); they never pass through the environment, and no copy is kept.
set -eu

mkdir -p "$HOME/.vnc" "$HOME/work"

i=0
until [ -s "$HOME/.vnc/passwd" ]; do
  i=$((i + 1))
  if [ "$i" -gt 600 ]; then
    echo "No viewer password arrived" >&2
    exit 1
  fi
  sleep 0.1
done

start-screen 1 < "$HOME/.vnc/passwd"
rm -f "$HOME/.vnc/passwd"

# The viewer names the screen it wants; each has its own passwords (see start-screen.sh).
screens=/tmp/cowork-screens
: > "$screens"
for number in 1 2 3 4 5 6 7 8 9; do
  echo "$number: localhost:$((5899 + number))" >> "$screens"
done
exec websockify --web /usr/share/novnc --token-plugin ReadOnlyTokenFile --token-source "$screens" 6080
