#!/usr/bin/env node
// Gathers the complete source of the FFmpeg shipped in the macOS (Apple
// Silicon) app, as the LGPL asks of whoever hands the program to someone:
// FFmpeg itself and every library built into it, at the exact revisions used.
//
//   node scripts/ffmpeg-source.mjs
//
// Writes, at the root of the repository:
//   ffmpeg-source/taitos-ffmpeg-<version>-source.tar   to give alongside the app
// and updates src-tauri/ffmpeg/THIRD-PARTY-NOTICES.md (the licenses of those
// libraries, shipped inside the app).
//
// Where the revisions come from: the binary is @seydx/node-av-ffmpeg-lgpl-*
// 7.1.0 (see fetch-ffmpeg.mjs), built by node-av 7.1.0 from the jellyfin-ffmpeg
// fork below with its builder/buildmac.sh, target macarm64, variant lgpl. That
// builder pins each library in builder/scripts.d/*.sh and
// builder/images/macos/*.sh; the list below copies those pins. Libraries the
// builder skips on macOS (iconv, libxml2 and OpenCL come with the system) or in
// the lgpl variant (x264, x265, fdk-aac, fftw, chromaprint) are not included.
//
// Downloads are kept in ffmpeg-source/.work/, so a second run is quick. Needs
// git and tar. Nothing is published anywhere.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "ffmpeg-source");
const work = join(outDir, ".work");
const fetched = join(work, "fetched");
const staging = join(work, "staging");

const FFMPEG_VERSION = "8.1.3-Jellyfin";
const FORK = {
  name: "jellyfin-ffmpeg (fork seydx)",
  repo: "https://github.com/seydx/jellyfin-ffmpeg",
  commit: "d26763eda803e202eaca79ff5e96cdb2de75bd27",
  sha256: "99dc7613648519e60f53c4662d83eeacd4aefca6f8103dd35bdb5715e977d97c",
};

// [dossier, nom, dépôt, révision, options]
const GIT = [
  ["zlib", "zlib", "https://github.com/madler/zlib.git", "f9dd6009be3ed32415edf1e89d1bc38380ecb95d"],
  ["freetype", "FreeType", "https://github.com/freetype/freetype.git", "1803559c4ee407d0bcbf2a67dbe96690cee869d2"],
  ["fribidi", "GNU FriBidi", "https://github.com/fribidi/fribidi.git", "5c85a174650ab8ef106ce85f13bcf2950d3fc65f"],
  ["gmp", "GMP", "https://github.com/BtbN/gmplib.git", "9994908f090c694f8a152d660dc6852e0c48557a"],
  ["ogg", "libogg", "https://github.com/xiph/ogg.git", "06a5e0262cdc28aa4ae6797627a783b5010440f0"],
  ["openssl", "OpenSSL", "https://github.com/openssl/openssl.git", "openssl-3.6.3", { submodules: "all" }],
  ["xz", "XZ Utils (liblzma)", "https://github.com/tukaani-project/xz.git", "v5.8.3"],
  ["fontconfig", "Fontconfig", "https://chromium.googlesource.com/external/fontconfig", "6d0a98982ec351c165c9224c8b7dbdfca3010e47"],
  ["harfbuzz", "HarfBuzz", "https://github.com/harfbuzz/harfbuzz.git", "56feae4035bdd48f62ba2b8d8c16232d4d89b3a4"],
  ["lcms2", "Little CMS", "https://github.com/mm2/Little-CMS.git", "6ae7e97cc1b0a44f1996d51160de9fbab97bb7b8"],
  ["ne10", "Ne10", "https://github.com/gnattu/Ne10.git", "502bbc4ab65fe83114d618363510fd4ffb7a8c46"],
  ["libudfread", "libudfread", "https://code.videolan.org/videolan/libudfread.git", "139a2194525f2745b98a98e4d8fa627d07440176"],
  ["libunibreak", "libunibreak", "https://github.com/adah1972/libunibreak.git", "3ce4bfa3129ff3738046a44a6db533d2ce25af2b"],
  ["vorbis", "libvorbis", "https://github.com/xiph/vorbis.git", "68a7fc2246e734f1a311b06083fc1249551c4412"],
  ["dav1d", "dav1d", "https://code.videolan.org/videolan/dav1d.git", "54706fc6bc0cdecab7e9593974a4039cc038fca7"],
  ["libass", "libass", "https://github.com/libass/libass.git", "4a05d8127f525943ebf45fdc6497c9e665947f0d"],
  ["libbluray", "libbluray", "https://code.videolan.org/videolan/libbluray.git", "4dfb9b0123b006ce5d66592dc8058f61e5c0cdc8"],
  ["libjxl", "libjxl", "https://github.com/libjxl/libjxl.git", "8ce9537c989cfc7adff034556c8a4b9469e874d6", { submodules: ["third_party/highway"] }],
  ["opus", "Opus", "https://github.com/xiph/opus.git", "788cc89ce4f2c42025d8c70ec1b4457dc89cd50f"],
  ["theora", "libtheora", "https://github.com/xiph/theora.git", "014bc312d05241ff2d06fd52ee7cbbec3768bfd6"],
  ["libvpx", "libvpx", "https://chromium.googlesource.com/webm/libvpx", "1024874c5919305883187e2953de8fcb4c3d7fa6"],
  ["libwebp", "libwebp", "https://chromium.googlesource.com/webm/libwebp", "4fa21912338357f89e4fd51cf2368325b59e9bd9"],
  ["openmpt", "libopenmpt", "https://github.com/OpenMPT/openmpt.git", "11363ff11ba021b1cf1533da17d9fdf20c8d883c"],
  ["srt", "SRT", "https://github.com/Haivision/srt.git", "b6b4ae990daa8193625a4ddeaeaed03023b23125"],
  ["svtav1", "SVT-AV1", "https://gitlab.com/AOMediaCodec/SVT-AV1.git", "e3d63405f9ba8219913a7276c2c47d10e5d022fe"],
  ["zimg", "zimg", "https://github.com/sekrit-twc/zimg.git", "5e8c32222569edf3a712f83d7cff80ad4dd9ab6e", { submodules: "all" }],
  ["zvbi", "ZVBI", "https://github.com/zapping-vbi/zvbi.git", "41477c97c8edf7a01f1594b2a95b94f0117eed21"],
  ["whisper", "whisper.cpp", "https://github.com/ggml-org/whisper.cpp.git", "2eeeba56e9edd762b4b38467bab96c2517163158"],
  ["libpng", "libpng", "https://github.com/glennrp/libpng.git", "v1.6.58"],
];

// Released archives, used as-is by builder/images/macos.
const TARBALLS = [
  ["gettext", "GNU gettext (libintl)", "https://ftpmirror.gnu.org/gnu/gettext/gettext-1.0.tar.gz", ["gettext-runtime/intl"]],
  ["brotli", "Brotli", "https://github.com/google/brotli/archive/refs/tags/v1.2.0.tar.gz", []],
];

// LAME is only in Subversion; the builder takes trunk at this revision.
const LAME = { dir: "lame", name: "LAME (libmp3lame)", repo: "https://svn.code.sf.net/p/lame/svn/trunk/lame", rev: "6531" };

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} :\n${r.stderr || r.stdout}`);
  return r.stdout.trim();
}

async function download(url, file) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(file + ".part"));
      renameSync(file + ".part", file);
      return;
    } catch (error) {
      if (attempt >= 4) throw new Error(`${url} : ${error.message}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

async function gitFetch([dir, , repo, ref, options = {}]) {
  const target = join(fetched, dir);
  const done = join(target, ".git", "taitos-done");
  if (existsSync(done)) return readFileSync(done, "utf8").trim();
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  run("git", ["init", "-q"], target);
  run("git", ["remote", "add", "origin", repo], target);
  for (let attempt = 1; ; attempt++) {
    const r = spawnSync("git", ["fetch", "-q", "--depth=1", "origin", ref], { cwd: target, encoding: "utf8" });
    if (r.status === 0) break;
    if (attempt >= 4) throw new Error(`git fetch ${repo} ${ref} :\n${r.stderr}`);
    await new Promise((res) => setTimeout(res, 2000 * attempt));
  }
  run("git", ["-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD"], target);
  if (options.submodules === "all") run("git", ["submodule", "update", "-q", "--init", "--recursive", "--depth=1"], target);
  else if (options.submodules) run("git", ["submodule", "update", "-q", "--init", "--recursive", "--depth=1", ...options.submodules], target);
  const commit = run("git", ["rev-parse", "HEAD"], target);
  writeFileSync(done, commit);
  return commit;
}

async function svnExport(url, target) {
  mkdirSync(target, { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} : HTTP ${res.status}`);
  const html = await res.text();
  for (const [, href] of html.matchAll(/<li><a href="([^"]+)">/g)) {
    if (href === "../") continue;
    const name = decodeURIComponent(href.replace(/\/$/, ""));
    if (href.endsWith("/")) await svnExport(url + href, join(target, name));
    else await download(url + href, join(target, name));
  }
}

function submodulePaths(dir) {
  if (!existsSync(join(dir, ".gitmodules"))) return [];
  const out = run("git", ["submodule", "status", "--recursive"], dir);
  return out.split("\n").filter(Boolean).map((line) => {
    const [commit, path] = line.trim().replace(/^[-+U ]/, "").split(/\s+/);
    return { path, commit };
  });
}

const LICENSE_NAME = /^(copying|licen[cs]e|copyright|notice|unlicense)([._-][\w.-]*)?$/i;
const NOT_TEXT = /\.(c|h|cc|cpp|py|sh|in|am|ac|m4|html?|xml|json|ya?ml|cmake|bp|bzl|gn|rs|go|js)$/i;

function licenseFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => LICENSE_NAME.test(name) && !NOT_TEXT.test(name))
    .map((name) => join(dir, name))
    .filter((file) => statSync(file).isFile() && statSync(file).size < 300_000)
    .sort();
}

function tarInto(sourceParent, name, archive) {
  run("tar", ["-czf", archive, "--exclude=.git", "--exclude=.git/*", "-C", sourceParent, name]);
}

async function main() {
  mkdirSync(fetched, { recursive: true });
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, "libraries"), { recursive: true });

  const components = []; // { dir, name, origin, revision, archive, licenseDirs: [[label, dir]] }

  // 1. FFmpeg (the fork, with its patches in debian/patches and the builder).
  const forkFile = join(work, `jellyfin-ffmpeg-${FORK.commit}.tar.gz`);
  if (!existsSync(forkFile) || sha256(forkFile) !== FORK.sha256) {
    console.log("Source FFmpeg : téléchargement du fork jellyfin-ffmpeg…");
    await download(`https://codeload.github.com/seydx/jellyfin-ffmpeg/tar.gz/${FORK.commit}`, forkFile);
    const got = sha256(forkFile);
    if (got !== FORK.sha256) throw new Error(`fork : SHA-256 inattendu (${got})`);
  }
  const forkDir = join(fetched, "ffmpeg");
  if (!existsSync(join(forkDir, "configure"))) {
    rmSync(forkDir, { recursive: true, force: true });
    mkdirSync(forkDir, { recursive: true });
    run("tar", ["-xzf", forkFile, "--strip-components=1", "-C", forkDir]);
  }
  run("cp", [forkFile, join(staging, `ffmpeg-${FFMPEG_VERSION}-${FORK.commit.slice(0, 7)}.tar.gz`)]);
  components.push({
    dir: "ffmpeg", name: `FFmpeg ${FFMPEG_VERSION}`, origin: FORK.repo, revision: FORK.commit,
    archive: `ffmpeg-${FFMPEG_VERSION}-${FORK.commit.slice(0, 7)}.tar.gz`, licenseDirs: [["", forkDir]],
  });

  // 2. Libraries from git.
  for (const entry of GIT) {
    const [dir, name, repo, ref] = entry;
    process.stdout.write(`Source FFmpeg : ${name}… `);
    const commit = await gitFetch(entry);
    console.log(commit.slice(0, 12));
    const archive = `libraries/${dir}-${commit.slice(0, 12)}.tar.gz`;
    tarInto(fetched, dir, join(staging, archive));
    const subs = entry[4]?.submodules ? submodulePaths(join(fetched, dir)) : [];
    const licenseDirs = [["", join(fetched, dir)]];
    if (dir !== "openssl") for (const s of subs) licenseDirs.push([s.path, join(fetched, dir, s.path)]);
    components.push({
      dir, name, origin: repo, revision: ref === commit ? commit : `${ref} (${commit})`, archive, licenseDirs,
      submodules: subs,
    });
  }

  // 3. Released archives.
  for (const [dir, name, url, extra] of TARBALLS) {
    const file = join(work, url.split("/").pop().replace(/^v/, `${dir}-`));
    if (!existsSync(file)) {
      console.log(`Source FFmpeg : ${name}…`);
      await download(url, file);
    }
    const extracted = join(fetched, dir);
    if (!existsSync(extracted)) {
      mkdirSync(extracted, { recursive: true });
      run("tar", ["-xzf", file, "--strip-components=1", "-C", extracted]);
    }
    const archive = `libraries/${url.split("/").pop().replace(/^v/, `${dir}-`)}`;
    run("cp", [file, join(staging, archive)]);
    components.push({
      dir, name, origin: url, revision: `sha256 ${sha256(file)}`, archive,
      licenseDirs: [["", extracted], ...extra.map((p) => [p, join(extracted, p)])],
    });
  }

  // 4. LAME from Subversion.
  const lameDir = join(fetched, LAME.dir);
  if (!existsSync(join(lameDir, ".taitos-done"))) {
    console.log(`Source FFmpeg : ${LAME.name} (r${LAME.rev}, fichier par fichier)…`);
    rmSync(lameDir, { recursive: true, force: true });
    const base = LAME.repo.replace("/svn/", `/svn/!svn/bc/${LAME.rev}/`);
    await svnExport(base + "/", lameDir);
    writeFileSync(join(lameDir, ".taitos-done"), LAME.rev);
  }
  const lameArchive = `libraries/lame-r${LAME.rev}.tar.gz`;
  run("tar", ["-czf", join(staging, lameArchive), "--exclude=.taitos-done", "-C", fetched, LAME.dir]);
  components.push({
    dir: LAME.dir, name: LAME.name, origin: LAME.repo, revision: `r${LAME.rev}`, archive: lameArchive,
    licenseDirs: [["", lameDir]],
  });

  // 5. The configure line of the binary itself.
  const binary = join(root, "src-tauri", "ffmpeg", "ffmpeg");
  let buildconf = "(lancez scripts/fetch-ffmpeg.mjs puis relancez ce script pour l’obtenir)";
  if (existsSync(binary)) {
    const r = spawnSync(binary, ["-hide_banner", "-buildconf"], { encoding: "utf8" });
    buildconf = (r.stdout + r.stderr).trim();
  }

  // 6. Manifest.
  const rows = components.map((c) => `| ${c.name} | \`${c.archive}\` | ${c.origin} | ${c.revision} |`).join("\n");
  const subs = components.filter((c) => c.submodules?.length)
    .map((c) => `- ${c.name} : ${c.submodules.map((s) => `\`${s.path}\` @ ${s.commit}`).join(", ")}`).join("\n");
  writeFileSync(join(staging, "SOURCES.md"), `# Source de FFmpeg dans Taitos (macOS, Apple Silicon)

Le programme \`ffmpeg\` placé dans \`Taitos.app/Contents/Resources/ffmpeg/\` est
FFmpeg ${FFMPEG_VERSION}, sous licence GNU LGPL version 3 ou ultérieure. Cette
archive contient son code source complet : FFmpeg et chaque bibliothèque
compilée dedans, aux révisions exactes utilisées.

Il provient du paquet npm \`@seydx/node-av-ffmpeg-lgpl-darwin-arm64@7.1.0\`
(projet node-av, https://github.com/seydx/node-av, version 7.1.0), construit à
partir du fork ${FORK.repo} au commit ${FORK.commit}.

## Contenu

| Composant | Archive | Origine | Révision |
| --- | --- | --- | --- |
${rows}

Sous-modules inclus dans les archives :
${subs}

Non inclus, car fournis par macOS : iconv, libxml2, OpenCL. Non inclus, car
désactivés dans la variante LGPL : x264, x265, fdk-aac, fftw, chromaprint.

## Reconstruire

1. Extraire \`ffmpeg-${FFMPEG_VERSION}-${FORK.commit.slice(0, 7)}.tar.gz\`.
2. Appliquer les correctifs du fork : \`QUILT_PATCHES=debian/patches quilt push -a\`
   (c’est ce que fait node-av avant de construire).
3. Lancer \`builder/buildmac.sh macarm64 lgpl\`. Les scripts
   \`builder/images/macos/*.sh\` puis \`builder/scripts.d/*.sh\` téléchargent
   chaque bibliothèque à la révision indiquée ci-dessus ; les archives de
   \`libraries/\` en sont des copies, pour ne dépendre d’aucun site.

Ligne de configuration du binaire livré (\`ffmpeg -buildconf\`) :

\`\`\`
${buildconf}
\`\`\`

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.
`);

  // 7. Licenses of the libraries, shipped in the app.
  const seen = new Map();
  let notices = `# Bibliothèques incluses dans FFmpeg

Le programme \`ffmpeg\` de ce dossier (version macOS) est FFmpeg ${FFMPEG_VERSION},
sous licence LGPL v3 ou ultérieure (voir \`LICENSE.md\` et \`licenses/\`). Les
bibliothèques ci-dessous sont compilées dedans ; chacune garde sa licence,
reproduite ici. Leur code source, à la révision exacte, est fourni avec
l’application (voir \`NOTICE.md\`).

Ce fichier est produit par \`scripts/ffmpeg-source.mjs\`.

`;
  for (const c of components) {
    notices += `\n---\n\n## ${c.name}\n\n${c.origin} — ${c.revision}\n`;
    for (const [label, dir] of c.licenseDirs) {
      for (const file of licenseFiles(dir)) {
        const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n").trimEnd();
        const hash = createHash("sha256").update(text).digest("hex");
        const shown = join(label, relative(dir, file));
        if (seen.has(hash)) {
          notices += `\n### ${shown}\n\nMême texte que ${seen.get(hash)}.\n`;
          continue;
        }
        seen.set(hash, `${c.name}, \`${shown}\``);
        notices += `\n### ${shown}\n\n\`\`\`\`text\n${text}\n\`\`\`\`\n`;
      }
    }
  }
  writeFileSync(join(root, "src-tauri", "ffmpeg", "THIRD-PARTY-NOTICES.md"), notices);
  run("cp", [join(root, "src-tauri", "ffmpeg", "THIRD-PARTY-NOTICES.md"), join(staging, "THIRD-PARTY-NOTICES.md")]);

  // 8. One archive to hand over.
  const name = `taitos-ffmpeg-${FFMPEG_VERSION.toLowerCase()}-${FORK.commit.slice(0, 7)}-source`;
  const finalDir = join(work, name);
  rmSync(finalDir, { recursive: true, force: true });
  renameSync(staging, finalDir);
  const tarFile = join(outDir, `${name}.tar`);
  run("tar", ["-cf", tarFile, "-C", work, name]);
  rmSync(finalDir, { recursive: true, force: true });
  const size = (statSync(tarFile).size / 1e6).toFixed(0);
  console.log(`Source FFmpeg : ${relative(root, tarFile)} (${size} Mo), sha256 ${sha256(tarFile)}`);
}

main().catch((error) => {
  console.error(`Source FFmpeg : échec. ${error.message}`);
  process.exit(1);
});
