#!/bin/bash
# run-chromium.sh 47|56 : starts that Chromium with DevTools on port 93<version> (9347 / 9356).
R=/opt/legacy-engines; V=${1:-47}
export LD_LIBRARY_PATH=$R/lib/usr/lib/x86_64-linux-gnu DISPLAY=${DISPLAY:-:99}
pgrep -x Xvfb >/dev/null || { Xvfb :99 -screen 0 1920x1080x24 >/dev/null 2>&1 & sleep 1; }
exec $R/chrome$V/chrome --no-sandbox --disable-gpu --no-first-run --window-size=1920,1080 --user-data-dir=/tmp/legacy-chrome$V --remote-debugging-port=93$V about:blank
