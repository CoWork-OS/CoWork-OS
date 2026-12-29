#!/usr/bin/env bash
# Installs the .rpm from release/ in a current Fedora container, starts it and removes it again.
# The app runs as a normal user, because Chromium refuses its sandbox to root.
set -euo pipefail
cd "$(dirname "$0")/../.."

# The app's sandbox needs user namespaces. Docker's own filters and the AppArmor rule of an
# Ubuntu host block them; a Fedora computer has neither.
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
trap 'sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=1' EXIT

docker run --rm --shm-size=1g \
  --security-opt seccomp=unconfined --security-opt apparmor=unconfined \
  -v "$PWD:/repo:ro" fedora:latest bash -c '
    set -euo pipefail
    dnf install -y --setopt=install_weak_deps=False nodejs sudo xorg-x11-server-Xvfb xauth
    useradd smoke
    echo "smoke ALL=(ALL) NOPASSWD: ALL" > /etc/sudoers.d/smoke
    cd /repo
    sudo -u smoke node scripts/smoke-desktop-artifacts.mjs --platform=linux
  '
