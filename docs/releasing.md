# Releasing

The installers are built on GitHub by
[`.github/workflows/release.yml`](../.github/workflows/release.yml), following the
[Tauri guide](https://v2.tauri.app/distribute/pipelines/github/) with
[tauri-action](https://github.com/tauri-apps/tauri-action).

| System | Built on | Installers |
| --- | --- | --- |
| macOS, Apple Silicon | `macos-latest` | `.dmg`, `.app.tar.gz` |
| macOS, Intel | `macos-15-intel` | `.dmg`, `.app.tar.gz` |
| Windows x64 | `windows-latest` | `-setup.exe` (NSIS) |
| Linux x64 | `ubuntu-22.04` | `.AppImage` |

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

The source archives do not go on each version's release: they go on one
pre-release, [`ffmpeg-sources`](https://github.com/vittoriobusatta/taitos/releases/tag/ffmpeg-sources),
which the workflow creates the first time, as
`taitos-ffmpeg-<version>-<system>-source.tar` (the version pinned in
`scripts/fetch-ffmpeg.mjs`). Each FFmpeg version is uploaded once and kept, so
every app version can still find the source of the FFmpeg it ships. Being a
pre-release, it is never the "latest" release the updater reads. Each version's
notes link to it, and so does `src-tauri/ffmpeg/NOTICE.md` in the app.

## Publish a version

Versions are prepared by [release-please](https://github.com/googleapis/release-please)
([`.github/workflows/release-please.yml`](../.github/workflows/release-please.yml)),
from the [Conventional Commits](https://www.conventionalcommits.org/) on `master`.
Nobody edits a version number or pushes a tag by hand.

1. On every push to `master`, release-please opens or updates a pull request
   **chore: release x.y.z**. It sets the new version in `package.json`,
   `package-lock.json`, `src-tauri/tauri.conf.json`, `Cargo.toml`,
   `src-tauri/Cargo.toml` and `Cargo.lock`, and adds the release notes to
   `CHANGELOG.md`. The version follows the commits since the last release:

   | Commits | While below 1.0 | From 1.0 on |
   | --- | --- | --- |
   | `fix:`, `perf:` | `0.1.0` → `0.1.1` | `1.2.0` → `1.2.1` |
   | `feat:` | `0.1.0` → `0.2.0` | `1.2.0` → `1.3.0` |
   | breaking change (`feat!:` or a `BREAKING CHANGE:` footer) | `0.1.0` → `0.2.0` | `1.2.0` → `2.0.0` |

   Only `feat`, `fix`, `perf` and `revert` appear in the notes and start a
   release; `docs`, `chore`, `ci`, `refactor`, `test`, `build` and `style`
   commits alone never do. To choose the number yourself, add a commit with a
   `Release-As: 1.0.0` footer.
2. Merge the release pull request when you want to ship (squash is fine). The
   workflow runs again: release-please tags the merge commit `vX.Y.Z` and
   creates a **draft** GitHub release with the notes, then calls
   [`release.yml`](../.github/workflows/release.yml), which checks that the tag
   matches the versions, adds the download table to the draft, builds the four
   systems in parallel and attaches the installers (the FFmpeg source archives go
   to the `ffmpeg-sources` release, see above). A last job adds `latest.json`, the file
   installed apps read to find the new version (see
   [Automatic updates](#automatic-updates)).
3. On the [Releases](https://github.com/vittoriobusatta/taitos/releases) page,
   check the draft (notes, files, `latest.json`), then **Publish release**.
   Installed apps offer the update from that moment.

The build is called from the release-please workflow rather than started by the
tag, because tags and releases created with the workflow's `GITHUB_TOKEN` never
start other workflows.

The configuration is in `release-please-config.json`, and the last released
version in `.release-please-manifest.json` (release-please updates it; do not
edit it by hand).

### One-time setup

In **Settings → Actions → General → Workflow permissions**, tick **Allow GitHub
Actions to create and approve pull requests**, or release-please cannot open
its pull request.

### Checks on the release pull request

Pull requests opened with `GITHUB_TOKEN` do not start other workflows, so the CI
checks do not run on the release pull request by themselves. It only changes
version numbers and the changelog, so this is usually fine. If a branch rule
requires the checks, close and reopen the pull request, or push a commit to its
branch, to start them. Giving release-please a personal access token (the
`token` input of the action) would start them automatically.

### By hand, without release-please

A version tag pushed by hand still works: set the same version in the files
above, commit (`chore(release): v0.2.0`), then `git tag v0.2.0 && git push origin
master v0.2.0`. `release.yml` then creates the draft release itself, with notes
generated by GitHub. Do not mix both ways for the same version.

A tag with a hyphen (`v0.2.0-beta.1`) makes a pre-release.

### When a build fails

If the failure is in the code or the runner, fix it and use **Re-run failed
jobs** on the run: the draft is reused.

If the fix is in the workflows themselves, a re-run is no use: it runs the
workflow files of the original commit. Merge the fix, then go to **Actions →
Release → Run workflow** on `master` and fill in the tag (`v0.2.0`). The run
builds the code of that tag with the fixed workflows, attaches the installers
to the existing draft (replacing the files of the failed run) and writes
`latest.json`.

To start over from a fixed commit instead, delete the draft, then move the tag
and push it by hand (`git tag -f v0.2.0 <commit> && git push -f origin v0.2.0`):
`release.yml` starts from the tag and creates a new draft.

## Test without publishing

**Actions → Release → Run workflow** on any branch runs the same builds and keeps
the installers as workflow artifacts on the run page. Nothing is published.

## Automatic updates

The app updates itself with the official
[updater plugin](https://v2.tauri.app/plugin/updater/) (`tauri-plugin-updater`),
and restarts with the [process plugin](https://v2.tauri.app/plugin/process/).

- **In the app**: a few seconds after launch, then every hour while it stays
  open, and on **Check for Updates…** in the menu, Taitos downloads
  `https://github.com/vittoriobusatta/taitos/releases/latest/download/latest.json`
  (`plugins.updater.endpoints` in `src-tauri/tauri.conf.json`). If it names a
  newer version, a small card offers **Mettre à jour**: the app downloads the
  installer for its system, checks its signature, installs it and restarts
  (`ui/components/UpdateBanner.tsx`). Installing restarts the app, so during a
  conversion the card asks first: update at the end of it, or stop it now.
  The check is the only request the app makes; it sends no file, and a
  failed check (offline) is ignored until the next one (Check for Updates…
  says so). Development builds (`npm run dev`) never check.
- **Signature**: every update is signed with a private key that only the
  release workflow has. The app holds the matching public key
  (`plugins.updater.pubkey`) and refuses any file not signed with it. This is
  separate from Apple and Windows code signing, and free.
- **In the release workflow**: the builds pass `--config
  src-tauri/tauri.updater.conf.json`, which turns on
  `bundle.createUpdaterArtifacts`, so the Tauri CLI signs the updater files
  with the `TAURI_SIGNING_PRIVATE_KEY` secret and tauri-action attaches each
  one with its `.sig` to the draft: `.app.tar.gz` on macOS, `-setup.exe` and
  the `.AppImage` on Linux. Local builds leave it off, so they need no key. Then the
  `updater-manifest` job writes `latest.json` from those signatures, in the
  [static JSON format](https://v2.tauri.app/plugin/updater/#static-json-file),
  and attaches it to the draft. It fails if a system is missing.
- **Drafts are safe**: GitHub's `releases/latest/download/` address only serves
  the latest *published* release, never a draft or a pre-release. Installed
  apps see a new version only once you click **Publish release**, and pre-releases
  (`v0.3.0-beta.1`) are never offered.

`latest.json` is written by its own job rather than by tauri-action
(`uploadUpdaterJson: false`): with the default, each of the four parallel builds
downloads the file, adds its system and uploads it again, and two builds that
finish together can drop each other's entry. The job uses the same platform
keys as tauri-action: `darwin-aarch64`, `darwin-x86_64`, `windows-x86_64` (the
NSIS installer), `linux-x86_64` (the AppImage), and the same keys with the kind
of installer (`-app`, `-nsis`, `-appimage`).

Each release carries one installer per system and nothing else: two `.dmg`, the
`-setup.exe` and the `.AppImage`, the files the updater downloads (the macOS
`.app.tar.gz`; on Windows and Linux the installer itself), their `.sig` and
`latest.json`. The builds pass `--bundles` (`app,dmg`, `nsis`, `appimage`), so
no `.msi`, `.deb` or `.rpm` is made. Version 0.2.0 still offered those; an app
installed from them updates with the `-setup.exe` or the `.AppImage`.

Version 0.1.0 has no updater: people who installed it get the next version by
hand, once.

### Updater signing key (one-time setup)

Run these on your own computer, in the repository. Never commit the private key
or paste it anywhere else.

1. Generate the key pair, with a password:

   ```bash
   npm run tauri signer generate -- -w ~/.tauri/taitos.key
   ```

   It writes the private key to `~/.tauri/taitos.key` and the public key to
   `~/.tauri/taitos.key.pub`.
2. Put the public key in `src-tauri/tauri.conf.json`, as the value of
   `plugins.updater.pubkey` (the content of `taitos.key.pub`, one line, not its
   path), and commit it. The public key is not a secret.
3. Add two repository secrets (**Settings → Secrets and variables → Actions →
   New repository secret**), or with the GitHub CLI:

   ```bash
   gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/taitos.key
   gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD   # then type the password
   ```

4. Keep a copy of `taitos.key` and its password in a password manager. **If the
   key is lost, installed apps can never be updated again**: they would have to
   be reinstalled by hand with a new public key.

The release workflow stops with an error if the secret is missing or the public
key is still the placeholder.

To build signed updater files locally (to test the updater), set the two
variables first (`.env` files do not work), then build with the same config:

```bash
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/taitos.key)"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="…"
npm run desktop:build -- --config src-tauri/tauri.updater.conf.json
```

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
