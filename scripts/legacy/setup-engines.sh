#!/bin/bash
# One-time setup of the old engines for the tests, into /opt/legacy-engines (Ubuntu / Debian, needs root + internet):
#   Chromium 47 = Tizen 3.0 (2017)      PhantomJS 2.1.1 (WebKit 538.1) = stand-in for Tizen 2.3 / 2.4 (2015-16)
# Then:  bash scripts/legacy/run-chromium.sh 47 &   npm run test:chrome47      npm run test:webkit
set -euo pipefail
R=/opt/legacy-engines
mkdir -p $R/lib $R/tmp
apt-get install -y curl unzip bzip2 xvfb libgtk2.0-0 libnss3 libxss1
SNAP=https://storage.googleapis.com/chromium-browser-snapshots/Linux_x64
for v in 47:352221 56:433062; do
  d=$R/chrome${v%%:*}
  [ -x $d/chrome ] && continue
  curl -fsSL -o $R/tmp/c.zip $SNAP/${v##*:}/chrome-linux.zip
  rm -rf $R/tmp/c && mkdir $R/tmp/c && unzip -q $R/tmp/c.zip -d $R/tmp/c && mv $R/tmp/c/chrome-linux $d
done
# libraries modern distributions dropped
A=http://archive.ubuntu.com/ubuntu/pool
for p in main/d/dbus-glib/libdbus-glib-1-2_0.110-2_amd64.deb universe/g/gconf/libgconf-2-4_3.2.6-4ubuntu1_amd64.deb; do
  curl -fsSL -o $R/tmp/p.deb $A/$p && dpkg-deb -x $R/tmp/p.deb $R/lib
done
if [ ! -x $R/phantomjs/bin/phantomjs ]; then
  curl -fsSL https://github.com/Medium/phantomjs/releases/download/v2.1.1/phantomjs-2.1.1-linux-x86_64.tar.bz2 | tar xj -C $R/tmp
  mv $R/tmp/phantomjs-2.1.1-linux-x86_64 $R/phantomjs
fi
rm -rf $R/tmp
echo "done: $(ls $R)"
