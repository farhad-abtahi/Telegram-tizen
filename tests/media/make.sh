#!/bin/bash
# Test videos for the unit / e2e tests (generated, not in git). Needs ffmpeg.   bash tests/media/make.sh
set -euo pipefail
cd "$(dirname "$0")"
q="-v error -y"
src="-f lavfi -i testsrc2=size=640x360:rate=25 -f lavfi -i sine=frequency=440:sample_rate=48000"
ffmpeg $q $src -t 30 -c:v libvpx-vp9 -b:v 300k -g 50 -deadline realtime -cpu-used 8 -c:a libopus -b:a 64k -movflags +faststart vp9-faststart.mp4
ffmpeg $q -i vp9-faststart.mp4 -c copy vp9-moovend.mp4
ffmpeg $q -i vp9-faststart.mp4 -c copy vp9.mkv
ffmpeg $q $src -t 20 -c:v libx264 -preset ultrafast -bf 2 -g 50 -c:a aac -b:a 96k -movflags +faststart h264.mp4
ffmpeg $q -i h264.mp4 -c copy h264.mkv
ffmpeg $q -f lavfi -i testsrc2=size=640x360:rate=25 -f lavfi -i sine=frequency=300:sample_rate=48000 -t 20 -c:v libx264 -preset ultrafast -bf 2 -g 50 -c:a ac3 -b:a 192k h264-ac3.mkv
# a longer 2-audio-track MKV with an SRT subtitle track, for the e2e tests (Opus "eng" + Opus "per")
printf '1\n00:00:01,000 --> 00:00:04,000\nHello from the subtitle track\n\n2\n00:00:05,000 --> 00:00:08,000\nسلام\n' > subs.srt
ffmpeg $q -f lavfi -i testsrc2=size=854x480:rate=25 -f lavfi -i sine=frequency=440:sample_rate=48000 -f lavfi -i sine=frequency=660:sample_rate=48000 -i subs.srt -t 120 \
  -map 0:v -map 1:a -map 2:a -map 3:s -c:v libvpx-vp9 -b:v 600k -g 50 -deadline realtime -cpu-used 8 -c:a libopus -b:a 48k -c:s srt \
  -metadata:s:a:0 language=eng -metadata:s:a:1 language=per -metadata:s:s:0 language=per long.mkv
ffmpeg $q -i long.mkv -map 0:v -map 0:a:0 -c copy -movflags +faststart long.mp4
ffmpeg $q -f lavfi -i sine=frequency=500:sample_rate=44100 -t 15 -c:a libmp3lame -b:a 128k song.mp3
ffmpeg $q -f lavfi -i testsrc2=size=1280x720:rate=1 -frames:v 1 photo.jpg
echo "test media ready"
