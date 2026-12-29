#!/usr/bin/env bash
# Installs the package from release/ in a container of each supported Linux system, starts the
# app and removes it again: the .deb on the oldest and the newest Ubuntu LTS and on the oldest
# Debian, the .rpm on Fedora. The app runs as a normal user, because Chromium refuses its sandbox
# to root.
set -euo pipefail
cd "$(dirname "$0")/../.."

# The app's sandbox needs user namespaces. Docker's own filters and the AppArmor rule of an
# Ubuntu host block them; a real computer has no such filters.
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
logs="$(mktemp -d)"
trap 'sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=1; rm -r "${logs}"' EXIT

# The checks need a newer Node.js than Ubuntu 22.04 has, so the containers use the host's.
node_dir="$(dirname "$(dirname "$(node -p process.execPath)")")"

smoke() {
  docker run --rm --shm-size=1g \
    --security-opt seccomp=unconfined --security-opt apparmor=unconfined \
    -v "$PWD:/repo:ro" -v "${node_dir}:/opt/node:ro" "$1" bash -c '
      set -euo pipefail
      . /etc/os-release
      echo "${PRETTY_NAME}"
      if command -v dnf >/dev/null; then
        dnf install -y -q --setopt=install_weak_deps=False sudo xorg-x11-server-Xvfb xauth
      else
        export DEBIAN_FRONTEND=noninteractive
        apt-get update -qq
        apt-get install -y -qq --no-install-recommends sudo xvfb xauth >/dev/null
      fi
      useradd --create-home smoke
      echo "smoke ALL=(ALL) NOPASSWD: ALL" > /etc/sudoers.d/smoke
      cd /repo
      sudo -u smoke /opt/node/bin/node scripts/smoke-desktop-artifacts.mjs --platform=linux
    '
}

# All at once; each one's output is shown when it is done.
images=(ubuntu:22.04 ubuntu:latest debian:12 fedora:latest)
pids=()
for image in "${images[@]}"; do
  smoke "${image}" > "${logs}/${image}" 2>&1 &
  pids+=("$!")
done
failed=()
for index in "${!images[@]}"; do
  wait "${pids[index]}" || failed+=("${images[index]}")
  echo "== ${images[index]}"
  cat "${logs}/${images[index]}"
done
if ((${#failed[@]})); then
  echo "Failed on: ${failed[*]}"
  exit 1
fi
