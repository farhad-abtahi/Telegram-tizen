#!/bin/bash
# Starts Xvfb + Chromium 56 (inside the chroot made by setup-chrome56.sh) with DevTools on 127.0.0.1:${C56PORT:-9333}.
R=/opt/bionic-root
mountpoint -q $R/proc || mount -t proc proc $R/proc
mountpoint -q $R/dev || mount --bind /dev $R/dev
chroot $R bash -c 'pgrep -x Xvfb >/dev/null || (Xvfb :99 -screen 0 1920x1080x24 >/tmp/xvfb.log 2>&1 &); sleep 1; DISPLAY=:99 exec /opt/chrome56/chrome --no-sandbox --disable-gpu --disable-dev-shm-usage --window-size=1920,1080 --user-data-dir=/tmp/c56prof --remote-debugging-port='${C56PORT:-9333}' about:blank'
