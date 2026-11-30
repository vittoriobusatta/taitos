# FFmpeg

This application reads and encodes videos with [FFmpeg](https://ffmpeg.org),
a separate program placed in this folder. It runs it as is, without
modifying it, and only gives it files from this computer.

FFmpeg is distributed under the GNU Lesser General Public License (LGPL),
version 3 or later. The bundled copy is built without any GPL component
(no x264, no x265) and without fdk-aac. Next to this file:

- `LICENSE.md` and `licenses/`: the license texts, and the address of the exact
  source code of this copy;
- `THIRD-PARTY-NOTICES.md`: the libraries built into this FFmpeg (dav1d,
  libvpx, libwebp, SVT-AV1, Opus, LAME…), with their licenses;
- `VERSION`: the package it comes from. It is published by the
  [node-av](https://github.com/seydx/node-av) project.

## Source code

The complete source code of this copy (FFmpeg, each of the libraries it
contains, the scripts that built it and its configure line) is provided on the
page https://github.com/vittoriobusatta/taitos/releases/tag/ffmpeg-sources, in
the archive for this FFmpeg version (`<version>`, the number at the end of the `VERSION` file
next to the program) and your system:

- macOS (Apple Silicon): `taitos-ffmpeg-<version>-darwin-arm64-source.tar`;
- macOS (Intel): `taitos-ffmpeg-<version>-darwin-x64-source.tar`;
- Windows (x64): `taitos-ffmpeg-<version>-win32-x64-source.tar`.

Versions up to 0.2.0 carry the same archives on their own release page, as
`taitos-ffmpeg-<system>-source.tar`.

Its `SOURCES.md` file explains how to rebuild the program. The same code
also remains available at its origin: on macOS, FFmpeg in the
[seydx/jellyfin-ffmpeg](https://github.com/seydx/jellyfin-ffmpeg) version at commit
`d26763eda803e202eaca79ff5e96cdb2de75bd27`; on Windows, the same version at
commit `133f85c5f3192f7b472f9bd8a6e1306fe4d76814`, built by
[seydx/ffmpeg-msvc-prebuilt](https://github.com/seydx/ffmpeg-msvc-prebuilt)
(release `autobuild-2026-11-13-17-13`).

You can replace the `ffmpeg` file in this folder with another version
of FFmpeg, or point the application to another folder with the
`TAITOS_FFMPEG_DIR` environment variable.

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.
