#!/bin/sh
# Refetch the bundled GStreamer plugins (see internal/gstcodecs/plugins/README.md).
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
dest="$root/internal/gstcodecs/plugins"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
fetch() { # arch triplet plugin url package-sha256 file-sha256
  name=$(basename "$4")
  curl -fsSL -o "$work/$name" "$4"
  echo "$5  $work/$name" | sha256sum -c -
  mkdir -p "$work/$name.x"
  dpkg-deb -x "$work/$name" "$work/$name.x"
  file="$work/$name.x/usr/lib/$2/gstreamer-1.0/$3"
  echo "$6  $file" | sha256sum -c -
  mkdir -p "$dest/linux_$1"
  cp "$file" "$dest/linux_$1/$3"
}
fetch amd64 x86_64-linux-gnu libgstopusparse.so \
  http://archive.ubuntu.com/ubuntu/pool/universe/g/gst-plugins-bad1.0/gstreamer1.0-plugins-bad_1.20.3-0ubuntu1.1_amd64.deb \
  3e8e4b24f7ee296d273625e04215d1f8b78f177f2a682a544f26055bc70849aa \
  b887fd939b557a6ad9c899910ab9b24908c5d0459b2d92ddde4b1cbc8dd0472c
fetch arm64 aarch64-linux-gnu libgstopusparse.so \
  http://ports.ubuntu.com/ubuntu-ports/pool/universe/g/gst-plugins-bad1.0/gstreamer1.0-plugins-bad_1.20.3-0ubuntu1.1_arm64.deb \
  b33491f365bcefebf73be5b47bf84e58374cf0248227739832db2d96e9cf5d58 \
  98c9e2f1629bc2ea7ea348f82fb5ef624c9fed2b9b0dc4f10bd202da3c346900
fetch amd64 x86_64-linux-gnu libgstalsa.so \
  http://archive.ubuntu.com/ubuntu/pool/main/g/gst-plugins-base1.0/gstreamer1.0-alsa_1.20.1-1ubuntu0.9_amd64.deb \
  5f3fb6923633250de2c9f1f2ea7b508e216ad2bbb77ea83a9b1d9788bdf96080 \
  22a682559f294ce0ffbe2a3c37c426cd64c6c8c3429dfcbc46619929efe9151f
fetch arm64 aarch64-linux-gnu libgstalsa.so \
  http://ports.ubuntu.com/ubuntu-ports/pool/main/g/gst-plugins-base1.0/gstreamer1.0-alsa_1.20.1-1ubuntu0.9_arm64.deb \
  83ac96651e9742e53f7634788057a1f47a3f0f0190f126f0549130aa3ccb8677 \
  1c35dc96c0e1a2bd3cb7bbda491db4c37d475994a0cf6171fed726d5a7bf323a
echo "Updated $dest"
