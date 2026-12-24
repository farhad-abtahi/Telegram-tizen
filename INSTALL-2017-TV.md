# Installing on a 2015-2017 Samsung TV (Tizen 2.3, 2.4, 3.0)

Written for a UE55MU8005 (2017, Tizen 3.0). File to install: **`telegram-tv-tizen2-3.wgt`**.

## 1. Telegram API key (once)
1. Open https://my.telegram.org on a computer or phone and log in. The code arrives inside the Telegram app.
2. Open **API development tools**, create an app (any title, platform "Other").
3. Keep `api_id` (a number) and `api_hash` (32 characters). Share them with nobody.

You type both on the TV at the first start. To avoid typing, put them in a file `config.json` in this folder,
`{ "apiId": 1234567, "apiHash": "0123456789abcdef0123456789abcdef" }`, and build your own package:
`npm install`, then `npm run build:wgt` (Node 22 or newer). That package contains your key, so do not pass it on.

## 2. Developer Mode on the TV
1. Computer and TV on the same network. Find the computer's local IP address (like 192.168.1.20).
2. On the TV: **Home → Apps**. In the Apps screen press **1 2 3 4 5** (no number keys on the remote: press **123** first
   to get the on-screen number pad).
3. Developer mode **On**, enter the computer's IP address, **OK**.
4. Turn the TV fully off and on: unplug it for 15 seconds.

## 3. Install with Apps2Samsung (Windows, macOS, Linux)
1. Get it from https://github.com/Apps2Samsung/Apps2Samsung/releases and start it.
2. Pick the TV, choose **Custom WGT**, select `telegram-tv-tizen2-3.wgt`.
3. Certificate setting: start with **Force Samsung certificate = OFF**. Developers report install error 118 on Tizen 3.0
   with a Samsung certificate, and success with a plain Tizen one. If OFF fails, try ON. Partner signing stays OFF.
4. Open **Telegram TV** from the TV's Apps list.

## 4. Log in
Phone: **Telegram → Settings → Devices → Link Desktop Device**, point it at the QR code on the TV.

## 5. If something does not work
- **Red key** on the remote shows the log. **Settings → Diagnostics** shows what the TV can play. Photograph both.
- "Connecting to Telegram…" forever: the TV cannot reach `*.web.telegram.org`, or its certificates are too old. Update the
  TV software (Settings → Support → Software Update) and check date and time.
- Video does not start: Settings → **Player** → TV player. The file is then downloaded first and played by Samsung's player.
- Seeking lands up to a few seconds beside the chosen time. That is on purpose: these TVs only seek safely to key frames.
