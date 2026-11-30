# Releasing

The installers are built on GitHub by
[`.github/workflows/release.yml`](../.github/workflows/release.yml), following the
[Tauri guide](https://v2.tauri.app/distribute/pipelines/github/) with
[tauri-action](https://github.com/tauri-apps/tauri-action).

| System | Built on | Installers |
| --- | --- | --- |
| macOS, Apple Silicon | `macos-latest` | `.dmg`, `.app.tar.gz` |
| macOS, Intel | `macos-latest` (cross-compiled) | `.dmg`, `.app.tar.gz` |
| Windows x64 | `windows-latest` | `-setup.exe` (NSIS), `.msi` |
| Linux x64 | `ubuntu-22.04` | `.AppImage`, `.deb`, `.rpm` |

Each build fetches the FFmpeg for its own system (`scripts/fetch-ffmpeg.mjs
--platform …`, which also puts that build's library licenses from
`src-tauri/ffmpeg-notices/` in the app) and writes the license notices for its
own target (`scripts/notices.mjs`), as `npm run desktop:build` does locally.

## FFmpeg source and licenses

The FFmpeg builds are pinned in `scripts/fetch-ffmpeg.mjs`, and the sources of
each build in `scripts/ffmpeg-source.mjs`. Before the builds, the workflow runs
`scripts/ffmpeg-source.mjs --platform …` for each system that ships FFmpeg
(macOS Apple Silicon, macOS Intel, Windows x64): it gathers the source archive
and the licenses of the libraries in that build
(`src-tauri/ffmpeg-notices/<system>.md`), which the build then puts in the app.
Only the Apple Silicon file is kept in git, for local builds.

## Publish a version

1. Set the same version in `src-tauri/tauri.conf.json`, `package.json` and
   `src-tauri/Cargo.toml` (then `npm install` and `cargo check` to update the
   lock files), and commit: `chore(release): v0.2.0`.
2. Tag and push:

   ```bash
   git tag v0.2.0
   git push origin master v0.2.0
   ```

3. The workflow checks that the tag matches the three versions, creates a
   **draft** release, builds the four systems in parallel and attaches the
   installers, plus the FFmpeg source archive of each system that ships FFmpeg
   (`taitos-ffmpeg-<system>-source.tar`, a few hundred MB each) for the LGPL.
4. On the [Releases](https://github.com/vittoriobusatta/taitos/releases) page,
   check the draft (notes, files), then **Publish release**.

A tag with a hyphen (`v0.2.0-beta.1`) makes a pre-release.

If a build fails, fix it and use **Re-run failed jobs**: the draft is reused.
To start over, delete the draft and the tag (`git push origin :v0.2.0`).

## Test without publishing

**Actions → Release → Run workflow** on any branch runs the same builds and keeps
the installers as workflow artifacts on the run page. Nothing is published.

## Code signing (not set up yet)

The builds are not signed. On macOS the app gets an ad-hoc signature
(`signingIdentity: "-"` in `src-tauri/tauri.macos.conf.json`), which the Tauri
guide recommends so that Apple Silicon Macs do not report a downloaded app as
damaged; users still have to allow it once in Privacy & Security.

To sign later, add the credentials as repository secrets
(Settings → Secrets and variables → Actions) and uncomment the matching lines in
the workflow:

- **macOS**, with an Apple Developer ID: `APPLE_CERTIFICATE`,
  `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `KEYCHAIN_PASSWORD`,
  and for notarization `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`. See
  <https://v2.tauri.app/distribute/sign/macos/>. `APPLE_SIGNING_IDENTITY`
  replaces the ad-hoc identity. The bundled `ffmpeg` binary must then be signed
  too before notarization.
- **Windows**: a certificate from a signing service (for example Azure Trusted
  Signing) called through `bundle.windows.signCommand`. See
  <https://v2.tauri.app/distribute/sign/windows/>.
