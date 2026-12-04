# Bundled GStreamer plugins

Two unmodified GStreamer 1.20 plugins from Ubuntu 22.04, used by WebKitGTK on
systems that lack them (see `../gstcodecs.go` for when each is used):

- `libgstopusparse.so` ("opusparse", gst-plugins-bad 1.20.3) lets YouTube's
  Opus audio stream play. Without it the player stays black.
- `libgstalsa.so` ("alsasink", gst-plugins-base 1.20.1) sends audio straight
  to the sound card on systems with no PulseAudio or PipeWire server. Without
  it videos play silently.

GStreamer 1.20 is the oldest version the app supports, and a plugin built for
it loads on any newer GStreamer 1.x.

| File | Package | Package sha256 | File sha256 |
| --- | --- | --- | --- |
| `linux_amd64/libgstopusparse.so` | `gstreamer1.0-plugins-bad_1.20.3-0ubuntu1.1_amd64.deb` (archive.ubuntu.com) | `3e8e4b24f7ee296d273625e04215d1f8b78f177f2a682a544f26055bc70849aa` | `b887fd939b557a6ad9c899910ab9b24908c5d0459b2d92ddde4b1cbc8dd0472c` |
| `linux_arm64/libgstopusparse.so` | `gstreamer1.0-plugins-bad_1.20.3-0ubuntu1.1_arm64.deb` (ports.ubuntu.com) | `b33491f365bcefebf73be5b47bf84e58374cf0248227739832db2d96e9cf5d58` | `98c9e2f1629bc2ea7ea348f82fb5ef624c9fed2b9b0dc4f10bd202da3c346900` |
| `linux_amd64/libgstalsa.so` | `gstreamer1.0-alsa_1.20.1-1ubuntu0.9_amd64.deb` (archive.ubuntu.com) | `5f3fb6923633250de2c9f1f2ea7b508e216ad2bbb77ea83a9b1d9788bdf96080` | `22a682559f294ce0ffbe2a3c37c426cd64c6c8c3429dfcbc46619929efe9151f` |
| `linux_arm64/libgstalsa.so` | `gstreamer1.0-alsa_1.20.1-1ubuntu0.9_arm64.deb` (ports.ubuntu.com) | `83ac96651e9742e53f7634788057a1f47a3f0f0190f126f0549130aa3ccb8677` | `1c35dc96c0e1a2bd3cb7bbda491db4c37d475994a0cf6171fed726d5a7bf323a` |

Refetch them with `scripts/fetch-gst-plugins.sh`.

License: GNU LGPL 2.1 or later. Each is a separate shared library loaded by
GStreamer at run time; Noteral does not link to them. Sources:
https://gitlab.freedesktop.org/gstreamer/gstreamer/-/tree/1.20.3/subprojects/gst-plugins-bad/gst/opus
(Ubuntu source package `gst-plugins-bad1.0 1.20.3-0ubuntu1.1`) and
https://gitlab.freedesktop.org/gstreamer/gstreamer/-/tree/1.20.1/subprojects/gst-plugins-base/ext/alsa
(Ubuntu source package `gst-plugins-base1.0 1.20.1-1ubuntu0.9`).
