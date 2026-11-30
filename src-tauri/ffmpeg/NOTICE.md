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

Le code source complet de cette copie — FFmpeg dans la version
[seydx/jellyfin-ffmpeg](https://github.com/seydx/jellyfin-ffmpeg) au commit
`d26763eda803e202eaca79ff5e96cdb2de75bd27`, chacune des bibliothèques qu’elle
contient, les scripts qui l’ont construite et la ligne de configuration — est
fourni avec l’application, dans l’archive
`taitos-ffmpeg-8.1.3-jellyfin-d26763e-source.tar`. Son fichier `SOURCES.md`
explique comment reconstruire le programme. Le même code reste disponible à
l’adresse ci-dessus.

Vous pouvez remplacer le fichier `ffmpeg` de ce dossier par une autre version
de FFmpeg, ou indiquer un autre dossier à l’application avec la variable
d’environnement `PROJECT_X_FFMPEG_DIR`.

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.
