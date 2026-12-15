#!/bin/sh
# Renders the DMG artwork: dmg-background.svg into a Retina-aware TIFF (1x + 2x in one file)
# and dmg-icon.svg into dmg-icon.icns.
# Needs rsvg-convert (brew install librsvg); tiffutil comes with macOS.
set -e
cd "$(dirname "$0")"
tmp=$(mktemp -d)
rsvg-convert -w 600 -h 440 dmg-background.svg -o "$tmp/bg.png"
rsvg-convert -w 1200 -h 880 dmg-background.svg -o "$tmp/bg@2x.png"
tiffutil -cathidpicheck "$tmp/bg.png" "$tmp/bg@2x.png" -out dmg-background.tiff
rm -r "$tmp"

# the drive icon for the mounted DMG
tmp=$(mktemp -d)
mkdir "$tmp/dmg-icon.iconset"
# rsvg only loads images from the SVG's own folder
cp dmg-icon.svg ../appicon.png "$tmp/"
for s in 16 32 128 256 512; do
  rsvg-convert -w $s -h $s "$tmp/dmg-icon.svg" -o "$tmp/dmg-icon.iconset/icon_${s}x${s}.png"
  rsvg-convert -w $((s * 2)) -h $((s * 2)) "$tmp/dmg-icon.svg" -o "$tmp/dmg-icon.iconset/icon_${s}x${s}@2x.png"
done
iconutil -c icns "$tmp/dmg-icon.iconset" -o dmg-icon.icns
rm -r "$tmp"
