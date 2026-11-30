# FFmpeg

Cette application lit et encode les vidéos avec [FFmpeg](https://ffmpeg.org),
un programme séparé placé dans ce dossier. Elle le lance tel quel, sans le
modifier, et ne lui confie que des fichiers de cet ordinateur.

FFmpeg est distribué sous la licence GNU Lesser General Public License (LGPL),
version 3 ou ultérieure. La copie fournie est construite sans composant GPL
(ni x264, ni x265) et sans fdk-aac. À côté de ce fichier :

- `LICENSE.md` et `licenses/` : les textes des licences, et l’adresse du code
  source exact de cette copie ;
- `THIRD-PARTY-NOTICES.md` : les bibliothèques intégrées à ce FFmpeg (dav1d,
  libvpx, libwebp, SVT-AV1, Opus, LAME…), avec leurs licences ;
- `VERSION` : le paquet d’où elle vient. Elle est publiée par le projet
  [node-av](https://github.com/seydx/node-av).

## Code source

Le code source complet de cette copie — FFmpeg, chacune des bibliothèques
qu’elle contient, les scripts qui l’ont construite et sa ligne de
configuration — est fourni avec chaque version de l’application, sur la page
https://github.com/vittoriobusatta/taitos/releases, dans l’archive propre à
votre système :

- macOS (Apple Silicon) : `taitos-ffmpeg-darwin-arm64-source.tar` ;
- macOS (Intel) : `taitos-ffmpeg-darwin-x64-source.tar` ;
- Windows (x64) : `taitos-ffmpeg-win32-x64-source.tar`.

Son fichier `SOURCES.md` explique comment reconstruire le programme. Le même
code reste disponible à son origine : sur macOS, FFmpeg dans la version
[seydx/jellyfin-ffmpeg](https://github.com/seydx/jellyfin-ffmpeg) au commit
`d26763eda803e202eaca79ff5e96cdb2de75bd27` ; sur Windows, la même version au
commit `133f85c5f3192f7b472f9bd8a6e1306fe4d76814`, construite par
[seydx/ffmpeg-msvc-prebuilt](https://github.com/seydx/ffmpeg-msvc-prebuilt)
(release `autobuild-2026-11-13-17-13`).

Vous pouvez remplacer le fichier `ffmpeg` de ce dossier par une autre version
de FFmpeg, ou indiquer un autre dossier à l’application avec la variable
d’environnement `PROJECT_X_FFMPEG_DIR`.

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.
