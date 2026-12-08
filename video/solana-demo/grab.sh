#!/usr/bin/env bash
# grab.sh <name> [<name> ...]: copies the newest full-size zoom captures (480 px wide PNGs) from the Chrome
# screenshot folder into screens/, oldest first, one per name.
D=$(ls -dt /var/folders/r9/8k5r_2l91lj62kz4tr0mcps40000gn/T/claude-chrome-screenshots-* | head -1)
OUT=$(dirname "$0")/screens
n=$#
files=$(ls -t "$D"/*.png | while read f; do w=$(sips -g pixelWidth "$f" | awk '/pixelWidth/{print $2}'); [ "$w" = 480 ] && echo "$f"; done | head -$n | tail -r)
i=1
for f in $files; do name=${!i}; cp "$f" "$OUT/$name.png"; echo "$name <- $(basename $f)"; i=$((i+1)); done
