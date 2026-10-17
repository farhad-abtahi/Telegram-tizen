# TV test checklist (send the answers / photos back to Claude)

The app was built and tested in a cloud sandbox **without a TV and without access to Telegram** (the sandbox cannot reach
Telegram's servers). Everything below is what only your TV can tell. Number your answers like the list.
When something fails: press **Red** and send a photo of the log.

## A. Start and login
1. Open **Telegram TV**. Within ~15 s you should see the QR code (or "Connecting to Telegram…" first).
   If it stays on "Connecting…" or the top shows "Waiting for network…" for more than 30 s: photo of the screen + **Red** log.
2. Scan the QR code (phone: Telegram → Settings → Devices → Link Desktop Device). Did the chat list appear? (If you have a cloud
   password: did the password step work?)
3. Close the app (Back → Exit), open it again. Chat list directly, without login? (yes / no)
4. **Settings → Diagnostics**: photo of the whole Diagnostics block (it lists which video/audio formats this TV can stream,
   whether AVPlay and storage are there, and the connection).

## B. Playing
For each one: how many seconds from OK to picture, does it play smoothly for 2 minutes, does seeking (◀ ▶, a few presses) work.
Photo of the player info line (press ▲ to show it: resolution · codecs · size · speed · "stream" / "TV player").
5. A normal Telegram **video** (sent as video, e.g. in Saved Messages).
6. A movie **MKV** from a channel (H.264, typically 1–2 GB).
7. A movie with **two audio tracks** (e.g. "Dual Audio" / Persian dub): ▼ → Audio → the other track. Does it switch?
8. A movie MKV **with subtitles inside** (▼ → Subtitles), and a movie with a separate **`.srt`** posted in the channel next to it
   (▼ → Subtitles → "Subtitle file from this chat…"). Do the lines show, in Persian, at the right time?
9. A **4K** or **HEVC/x265** file if you have one.
10. A file with **AC-3 / DTS** sound if you know one (often "5.1" / "DD5.1" / "DTS" in the name). Expected: either it streams, or
    "Switching to the TV player (the file is downloaded first)…" with a percentage, then it plays. How long did the download take?
    (DTS: 2018 Samsung TVs cannot decode DTS at all; then the message should say so.)
11. A **music** file (MP3) and a **photo**.

## C. Robustness (the reason for this app)
12. During playback, unplug the network cable / switch Wi-Fi off for 30 s, then back on. Does it continue by itself? How long did it take?
13. Pause for 20 minutes, then press OK. Does it continue?
14. Seek far ahead (hold ▶) in a big movie. Does it continue within ~10 s?
15. Watch 10 minutes of a movie, Back, open it again: does it ask "Continue from …?" and continue there? Is it on Home under
    "Continue watching"?
16. At the end of an episode in a channel: does "Next in 10 s" appear and play the next episode?
17. Anything that stopped, froze or showed an error: what you did, and a photo of the **Red** log.

## C2. Round 2 (owner feedback, 2026-10-17)
20. Home → Continue watching with 3+ cards: ◀ ▶ go through every card one by one? OK → Remove → is it gone?
21. Left from the first card / first chat / first grid column: does the menu open every time?
22. Settings → Clear cache: lists reload, nothing breaks.
23. A chat → **Links**: a direct video link, an `.m3u8` link, a `t.me/...` post link, a web page (QR code). Which played?
    For one that did not: Red log photo (the line starting with `link` shows what the server answered).
24. Subtitles: a `.zip` subtitle from a channel; *Show lines later/earlier*; close and reopen the video: same subtitle, same timing?

25. Subtitle panel (Yellow while subtitles show): does the Yellow key open it? Delay with steps 0.1 s and 1 min; *Sync to a line*
    (OK when you hear the line) — are the lines right afterwards? On a film whose subtitle drifts: sync once at the start, once
    near the end — is it right in the middle too? Size / position / background. Close and reopen the video: timing kept?

## C3. Round 3
26. A chat or channel **without videos** (e.g. only photos or links): ◀ ▶ go through all tabs, ▼ goes into Photos / Links.
27. Settings: ▼ past *Clear cache* reaches **Diagnostics** (framed), the page scrolls; ▲ all the way back to the top stays in Settings.

## D. Speed
18. Does the picture stutter on big 1080p files while the info line shows a speed lower than the file needs? (Telegram limits the
    download speed of accounts without Premium for some files; the app buffers as much as it can. Write down the speed shown.)
19. Do the chat list and grids feel fast enough when you scroll?
