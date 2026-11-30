<div align="center">

<img src="assets/taitos-icon.png" alt="Taitos logo" width="128" height="128">

# Taitos

Convert images, PDFs and videos on your own computer. Your files never leave it.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
![Platforms: macOS · Windows · Linux](https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-lightgrey.svg)
[![Built with Tauri and Rust](https://img.shields.io/badge/built%20with-Tauri%20%2B%20Rust-orange.svg)](https://tauri.app)

</div>

<!-- TODO: add a screenshot of the app as docs/screenshot.png and show it here. -->

## Why Taitos

- **Local-first.** Every conversion runs on your machine; nothing is uploaded.
- **Private.** No account, no tracking, no network needed to convert. The only
  request the app makes is the update check (see [Updates](#updates)).
- **Fast.** Native Rust code, and no waiting for an upload or a download.
- **One app** for the everyday jobs: shrink a photo, merge a PDF, turn a clip into a GIF.

## Features

- **Images:** PNG, JPEG, WebP and HEIC to WebP, PNG or JPEG; quality, resizing,
  metadata; one file or a whole folder at once.
- **PDF:** make a PDF from images, merge, compress, reorder, rotate and remove
  pages, split, export pages as images.
- **Video:** convert to MP4 or WebM, make a lighter copy, a GIF or an animated
  WebP, or extract the sound; trim, and preview the result and its size. A
  video that re-encoding would make heavier is kept as it is.
- **In your language:** French, English, Spanish, German and Portuguese
  (Brazil). See [docs/translating.md](docs/translating.md) to fix a
  translation or add a language.
- **Light or dark:** follows the system, or pick one in the Appearance menu.
- **Command line:** the image and PDF tools are also a CLI.
- **MCP server:** a local [Model Context Protocol](https://modelcontextprotocol.io)
  server gives AI agents (Claude, Cursor…) the image and PDF tools. See
  [docs/mcp.md](docs/mcp.md).

## Install

Download the installer for your system from the
[Releases](https://github.com/vittoriobusatta/taitos/releases) page: `.dmg` for
macOS (Apple Silicon or Intel), `-setup.exe` for Windows, `.AppImage` for Linux. You can also [build from source](#build-from-source).
Maintainers: see [docs/releasing.md](docs/releasing.md).

The builds are not signed yet. On macOS, the first time, right-click the app and
choose **Open** (or allow it in System Settings → Privacy & Security). On
Windows, SmartScreen may warn you: choose **More info → Run anyway**.

## Updates

Taitos checks for a new version a few seconds after it opens, then every hour
while it stays open, and offers to
install it in a small card; nothing is installed without your click. To look
again, choose **Check for Updates…** in the Taitos menu (on Windows and Linux,
in the Help menu). The check
downloads one small file from this repository's latest GitHub release
(`latest.json`). No file, usage data or identifier is sent; GitHub sees an
ordinary download (your IP address), as for any web page. Offline, it does
nothing. Each update is signed, and the app refuses any file
not signed with the project's key. Version 0.1.0 has no updater: install the
next version by hand, once.

## Build from source

Prerequisites:

- [Rust](https://rustup.rs) (stable)
- [Node.js](https://nodejs.org) 22 or newer
- The [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your platform
- Optional, for HEIC input: [libheif](https://github.com/strukturag/libheif)
  (Homebrew, apt or vcpkg) and the `heic` feature

```bash
npm ci
npm run ffmpeg          # downloads the FFmpeg shipped with the app (macOS, Windows)
npm run desktop:build   # the app and its installer, in target/release/bundle/
```

On Linux the app uses the system FFmpeg (`ffmpeg` package).

Other useful commands:

```bash
npm run dev                    # run the app in development, as "Taitos Dev" with its own settings
cargo test --features mcp      # run the tests (see docs/testing.md)
cargo run --release --bin taitos -- photo.png --format webp --quality 80   # use the CLI
cargo run --release --bin taitos -- --help  # every CLI option
```

## Project structure

```
src/         conversion library, CLI and MCP server (Rust)
src-tauri/   desktop app (Tauri), bundled FFmpeg and its notices
ui/          interface (Astro and React), translations in ui/locales
docs/        documentation
scripts/     FFmpeg download, source archive and license notices
tests/       integration tests
```

## Contributing

Issues and pull requests are welcome. For a large change, please open an issue
first to discuss it. By contributing, you agree that your contributions are
licensed under the AGPL-3.0.

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/),
in English.

## License

Taitos is free software, licensed under the
[GNU Affero General Public License v3.0](LICENSE) (`AGPL-3.0-only`).

**Third-party software.** For video, Taitos runs [FFmpeg](https://ffmpeg.org) as
a separate program, licensed under the LGPL v3. Its exact source code and the
licenses of its libraries are described in
[src-tauri/ffmpeg/NOTICE.md](src-tauri/ffmpeg/NOTICE.md); the source archive for each system,
built by `scripts/ffmpeg-source.mjs`, is on the
[FFmpeg sources](https://github.com/vittoriobusatta/taitos/releases/tag/ffmpeg-sources) release. The licenses of Taitos's
dependencies are generated by `npm run notices` and shipped inside the app.
