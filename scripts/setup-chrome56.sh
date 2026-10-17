#!/bin/bash
# One-time setup of a REAL Chromium 56 (the engine of Tizen 4.0 / 2018 Samsung TVs) for the smoke test.
# Chromium 56 does not start on a modern Linux (old GTK/GConf/fontconfig), so it lives in an Ubuntu 18.04
# chroot. Needs root, internet, ~1.5 GB. Tested on Ubuntu 24.04 (cloud sandbox).   sudo bash scripts/setup-chrome56.sh
set -euo pipefail
R=/opt/bionic-root
apt-get install -y debootstrap curl unzip
[ -d "$R/usr" ] || debootstrap --variant=minbase bionic "$R" http://archive.ubuntu.com/ubuntu
echo "deb http://archive.ubuntu.com/ubuntu bionic main universe" > "$R/etc/apt/sources.list"
mountpoint -q "$R/proc" || mount -t proc proc "$R/proc"
mountpoint -q "$R/dev" || mount --bind /dev "$R/dev"
chroot "$R" apt-get update
chroot "$R" apt-get install -y --no-install-recommends xvfb libgtk2.0-0 libgconf-2-4 libnss3 libxss1 libasound2 libxtst6 fonts-dejavu-core fonts-liberation xauth libcups2 libgbm1
if [ ! -x "$R/opt/chrome56/chrome" ]; then
  # Chromium 56.0.2924.0 snapshot (position 433062)
  curl -fsSL -o /tmp/c56.zip "https://storage.googleapis.com/chromium-browser-snapshots/Linux_x64/433062/chrome-linux.zip"
  mkdir -p /tmp/c56x && unzip -q -o /tmp/c56.zip -d /tmp/c56x
  mv /tmp/c56x/chrome-linux "$R/opt/chrome56"
fi
echo "done. Start it with:  bash scripts/run-chrome56.sh &"
