# Installing Telegram TV on your Samsung TV (Windows)

> 2015-2017 TV? Use [INSTALL-2017-TV.md](INSTALL-2017-TV.md).

Same route as your DownloadRooz and 30nama apps: **Apps2Samsung + an unsigned `.wgt`**
(Force Samsung certificate **ON**, Partner signing **OFF**). You already have Node.js, Git and Apps2Samsung.

> *Command Prompt* = the black text window: press the Windows key, type `cmd`, press Enter. Copy a command, right-click in the
> window to paste, press Enter.

## Before you start: can the TV reach Telegram?

The app talks to Telegram's servers directly (`*.web.telegram.org`, port 443). If Telegram is blocked on your internet
connection, the **TV** needs a way around it (for example a VPN on the router). A web app on the TV **cannot** use a
Telegram proxy (MTProxy / SOCKS). If Tele worked on your Android box over the same router without a VPN app on the box,
you are fine. The app shows "Waiting for network…" and Settings → Diagnostics says `socket … failed` when it cannot connect.

## Step 1: Your Telegram API key (once, 2 minutes)

Telegram apps that are not made by Telegram need an "API key". It is free and belongs to your account (Tele asked for the
same thing).
1. On your PC open **https://my.telegram.org** and log in with your phone number (Telegram sends you a code **inside the Telegram app**).
2. Click **API development tools**.
3. Fill in: *App title* `TV`, *Short name* `tvapp` (5–32 letters), *Platform* **Desktop**, *Description* `Personal TV player`. Click **Create application**.
4. You now see **App api_id** (a number like `1234567`) and **App api_hash** (32 letters/digits). Keep this page open for step 3.

Never share the api_hash with anyone, including Claude.

## Step 2: Download this project (once)

```
cd %USERPROFILE%\Documents
git clone https://github.com/Rezmoha/Telegram-tizen.git
cd Telegram-tizen
```
You should see `Cloning into 'Telegram-tizen'...` and `done`. (If a GitHub sign-in window opens, sign in.)

## Step 3: Your key file `config.json` (stays on your PC and TV, never in git)

1. Open **Notepad** and type, with your own numbers from step 1:
   ```
   { "apiId": 1234567, "apiHash": "0123456789abcdef0123456789abcdef" }
   ```
   (`apiId` without quotes, `apiHash` with quotes.)
2. **File → Save as** → go to `Documents\Telegram-tizen` → *Save as type:* **All files** → name **`config.json`** → Save.
   Check in File Explorer (View → tick *File name extensions*) that it is `config.json`, not `config.json.txt`.

This file is excluded from git (`.gitignore`), so it is never uploaded. (Without it, the TV asks for the two values on the first
start and you type them with the remote; the file is much easier.)

## Step 4: Build the app

```
cd %USERPROFILE%\Documents\Telegram-tizen
npm install
npm run build:wgt
```
- `npm install` takes 1–2 minutes the first time and ends with a line like `added 200 packages`. Yellow warnings are normal.
- `npm run build:wgt` ends with `✓ build\telegram-tv-tizen4plus.wgt (… KB), API key only in config.json`.
  If it says something is wrong with `config.json`, fix the file (step 3) and run it again.

## Step 5: Install it on the TV with Apps2Samsung

Exactly like DownloadRooz:
1. TV in **Developer mode** with your PC's IP as Host PC IP (already set up).
2. Start **Apps2Samsung**, enter the TV's IP, connect. Settings: **Force Samsung certificate = ON**, **Partner signing = OFF**.
3. Choose **Custom WGT**, pick `Documents\Telegram-tizen\build\telegram-tv-tizen4plus.wgt`, install.
4. On the TV open **Telegram TV** from the Apps list.

## Step 6: Log in (on the TV, once)

1. The TV shows a big **QR code**.
2. On your phone: **Telegram → Settings → Devices → Link Desktop Device**, and point the phone at the TV.
3. If your account has a cloud password (two-step verification), the TV asks for it: type it with the on-screen keyboard.
4. Your chats appear. The login stays on the TV (you will see "Samsung TV" in Telegram → Settings → Devices; you can end it there any time).

No phone camera? Choose **Log in with phone number** on the TV: number → the code Telegram sends you → (password).

## Using it

| Remote | Where | Does |
|---|---|---|
| ▲▼◀▶ OK | everywhere | move / open |
| Back | everywhere | back; on Chats: "Exit?" |
| OK | player | pause / play |
| ◀ ▶ (hold = faster) | player | seek 10 s, 30 s, 60 s, 2 min |
| ▼ | player | menu: audio track, subtitles (from the file or a `.srt` from the chat) |
| ⏩ ⏪ | player | seek 30 s |
| ⏭ ⏮ | player | next / previous video of the chat (posting order: episode 5 → 6) |
| **Red** | everywhere | the log (take a photo of it when something goes wrong) |

Home: **Continue watching** at the top — OK on a card: *Resume*, *Start over* or *Remove from Continue watching*.
In a chat: tabs **Videos · Links · Photos · Music · Files**. *Links* lists the links posted in the chat: video files and `.m3u8`
streams play on the TV, links to Telegram posts open that post's video, web pages show a QR code to open them on your phone.
Subtitles: ▼ in the player → Subtitles → *Subtitle file from this chat…* (`.srt`, `.ass`, `.vtt` or a `.zip` of them). A file whose
name matches the video is loaded by itself.

**Subtitle timing & look** — press **Yellow** while subtitles are on (or ▼ → Subtitles → *Timing & look…*). The video keeps playing.
▲▼ choose a row, ◀ ▶ change it:
| Row | What it does |
|---|---|
| Delay | ◀ lines earlier, ▶ lines later, by the Step |
| Step | 0.1 s · 0.5 s · 1 s · 5 s · 30 s · 1 min (big jumps for a subtitle that is minutes off) |
| Sync to a line | shows the next line; press **OK the moment you hear it** (◀ ▶ = another line). Do it a second time later in the film: then a subtitle that drifts more and more (made for another frame rate) is corrected too |
| Speed | frame-rate fixes: 23.976 ↔ 25 fps, 24 ↔ 25, 23.976 ↔ 24; past them fine steps of 0.1 % |
| Size · Position · Background | Small … Extra large · Bottom / Higher / Top · Dark box / Outline / Shadow |
| Reset timing · Done | |
Delay and speed are remembered for each video (also for subtitles inside the MKV); size, position and background for all videos.

Settings: preferred audio language (Original / Persian / English), player (Automatic / Stream / TV player), download connections,
subtitle size, **Clear cache**, **Clear Continue watching**, log out, and **Diagnostics** (what this TV can play).

## Updating (when Claude says so)

```
cd %USERPROFILE%\Documents\Telegram-tizen
git pull
npm install
npm run build:wgt
```
Then install `build\telegram-tv-tizen4plus.wgt` again with Apps2Samsung (step 5). Your `config.json` and the TV's login stay.
