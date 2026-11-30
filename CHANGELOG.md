# Changelog

## [0.4.0](https://github.com/vittoriobusatta/taitos/compare/v0.3.0...v0.4.0) (2026-11-30)


### Features

* Check for Updates… menu item and hourly update check ([#23](https://github.com/vittoriobusatta/taitos/issues/23)) ([0927722](https://github.com/vittoriobusatta/taitos/commit/092772230423d3f3530728bf6c838e2b68e4cc0e))

## [0.3.0](https://github.com/vittoriobusatta/taitos/compare/v0.2.0...v0.3.0) (2026-11-30)


### ⚠ BREAKING CHANGES

* the MCP server binary is now `taitos-mcp` instead of `project-x-mcp`, the CLI binary is `taitos` instead of `project_x`, and `PROJECT_X_FFMPEG_DIR` is now `TAITOS_FFMPEG_DIR`. Reinstall and update agent configurations (see docs/mcp.md).

### Bug Fixes

* align list and preview header heights, shrink tile in convert pill ([6214cbd](https://github.com/vittoriobusatta/taitos/commit/6214cbddcc2547e59d9315ba4ab824a36d8dace4))
* **ci:** keep one draft per release and build Intel on its own runner ([#18](https://github.com/vittoriobusatta/taitos/issues/18)) ([fb84432](https://github.com/vittoriobusatta/taitos/commit/fb84432c7859cca76fb9d10bdf6e6f8cf6e02cf2))
* **ci:** pass the updater signing secrets to the release build ([#13](https://github.com/vittoriobusatta/taitos/issues/13)) ([9d3d954](https://github.com/vittoriobusatta/taitos/commit/9d3d95414245a1d6f3eea37939b158ca14432eaf))
* **ui:** separate the lossless switch from the sliders above it ([#15](https://github.com/vittoriobusatta/taitos/issues/15)) ([ad21610](https://github.com/vittoriobusatta/taitos/commit/ad2161034b6b913cfd320c6b6472c8f065d31f8b))
* **video:** fit upright phone videos in the preview ([#19](https://github.com/vittoriobusatta/taitos/issues/19)) ([4f77ff1](https://github.com/vittoriobusatta/taitos/commit/4f77ff15aefc96991800a3d57fd61e35f9a2e86e))
* **video:** offer WebM only where its encoder runs ([#22](https://github.com/vittoriobusatta/taitos/issues/22)) ([26ce97c](https://github.com/vittoriobusatta/taitos/commit/26ce97cd480bf39386ef3df15e0943e75444013e))


### Code Refactoring

* rename the project-x crates and binaries to taitos ([#17](https://github.com/vittoriobusatta/taitos/issues/17)) ([7b392da](https://github.com/vittoriobusatta/taitos/commit/7b392dad719e7d0424cd832a7eeee9d34ce54889))

## [0.2.0](https://github.com/vittoriobusatta/taitos/compare/v0.1.0...v0.2.0) (2026-11-30)


### Features

* **desktop:** tell the development build apart from the installed app ([#7](https://github.com/vittoriobusatta/taitos/issues/7)) ([ad054d1](https://github.com/vittoriobusatta/taitos/commit/ad054d1c82f9050ee0fdb8a033b1fcb96d31ec73))
* **desktop:** update the app from GitHub releases ([#11](https://github.com/vittoriobusatta/taitos/issues/11)) ([4db7453](https://github.com/vittoriobusatta/taitos/commit/4db7453a3724652390ebc07c0e7ece5304a93b3d))
* **i18n:** translate the interface with Lingui ([#5](https://github.com/vittoriobusatta/taitos/issues/5)) ([2a70eb6](https://github.com/vittoriobusatta/taitos/commit/2a70eb6837ebeec777a4ccc4eed1a2e2e112313f))
* **ui:** add a dark mode that follows the system ([#8](https://github.com/vittoriobusatta/taitos/issues/8)) ([6757c3e](https://github.com/vittoriobusatta/taitos/commit/6757c3e0833074f58dbee3057bbf701952b79bb0))
