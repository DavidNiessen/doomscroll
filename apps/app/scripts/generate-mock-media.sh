#!/usr/bin/env bash
# Generates the abstract sample clips and posters the mock backend serves in
# development and tests. Requires ffmpeg. The output is committed; rerun only
# to change the clips.
set -euo pipefail

out="$(dirname "$0")/../src/mock/media"
mkdir -p "$out"

# Hue pairs per clip; abstract gradients keep the files tiny and neutral.
colors=("0x1b5e20:0xc6ff00" "0x0d47a1:0x00e5ff" "0x4a148c:0xff4081" "0xbf360c:0xffd740")

for i in "${!colors[@]}"; do
  n=$((i + 1))
  IFS=: read -r c0 c1 <<<"${colors[$i]}"
  ffmpeg -loglevel error -y \
    -f lavfi -i "gradients=s=540x960:d=6:r=24:speed=0.02:c0=${c0}:c1=${c1}:seed=${n}" \
    -c:v libx264 -profile:v main -pix_fmt yuv420p -crf 34 -preset veryslow \
    -movflags +faststart -an "$out/clip-${n}.mp4"
  ffmpeg -loglevel error -y -ss 1 -i "$out/clip-${n}.mp4" -frames:v 1 -q:v 8 \
    -vf scale=270:480 "$out/poster-${n}.jpg"
done
ls -l "$out"
