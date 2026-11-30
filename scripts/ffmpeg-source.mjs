#!/usr/bin/env node
// Gathers the complete source of the FFmpeg shipped in the app for one system,
// as the LGPL asks of whoever hands the program to someone: FFmpeg itself and
// every library built into it, at the exact revisions used.
//
//   node scripts/ffmpeg-source.mjs                          this computer
//   node scripts/ffmpeg-source.mjs --platform win32-x64     another system
//
// Run `node scripts/fetch-ffmpeg.mjs --platform <same>` first: the archive
// records the configure line of that binary. Writes:
//   ffmpeg-source/taitos-ffmpeg-<platform>-source.tar     to give alongside the app
//   src-tauri/ffmpeg-notices/<platform>.md                licenses of those libraries,
//                                                         shipped inside the app
//
// Where the revisions come from. The binaries are the @seydx/node-av-ffmpeg-lgpl-*
// 7.1.0 packages (see fetch-ffmpeg.mjs), built by node-av 7.1.0
// (https://github.com/seydx/node-av, .github/workflows/build-prebuilds.yaml):
//
// - macOS: from the jellyfin-ffmpeg fork below, with its builder/buildmac.sh,
//   target macarm64 or mac64, variant lgpl. That builder pins each library in
//   builder/scripts.d/*.sh and builder/images/macos/*.sh; the list below copies
//   those pins. Libraries the builder skips on macOS (iconv, libxml2 and OpenCL
//   come with the system) or in the lgpl variant (x264, x265, fdk-aac, fftw,
//   chromaprint) are not included. Ne10 is built for Apple Silicon only.
// - Windows: the ffmpeg-lgpl-<arch>-static build of seydx/ffmpeg-msvc-prebuilt
//   (MSVC), at the release node-av 7.1.0 pins. Its sources.sh pins FFmpeg (a
//   jellyfin-ffmpeg commit) and each library; this script resolves and fetches
//   them as its fetch-sources.sh does. The lgpl build leaves out x264, x265 and
//   fdk-aac.
//
// Downloads are kept in ffmpeg-source/.work/, so a second run is quick. Needs
// git and tar (macOS or Linux). Nothing is published anywhere.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "ffmpeg-source");
const work = join(outDir, ".work");
const fetched = join(work, "fetched");
const staging = join(work, "staging");

const PLATFORMS = {
  "darwin-arm64": { kind: "mac", target: "macarm64", label: "macOS (Apple Silicon)", where: "Taitos.app/Contents/Resources/ffmpeg/" },
  "darwin-x64": { kind: "mac", target: "mac64", label: "macOS (Intel)", where: "Taitos.app/Contents/Resources/ffmpeg/" },
  "win32-x64": { kind: "win", arch: "amd64", label: "Windows (x64)", where: "le dossier ffmpeg\\ de l’application" },
  "win32-arm64": { kind: "win", arch: "arm64", label: "Windows (ARM64)", where: "le dossier ffmpeg\\ de l’application" },
};

const args = process.argv.slice(2);
const platform = args.includes("--platform") ? args[args.indexOf("--platform") + 1] : `${process.platform}-${process.arch}`;
const PLATFORM = PLATFORMS[platform];
if (!PLATFORM) {
  console.error(`Source FFmpeg : pas de FFmpeg livré pour « ${platform} ». Systèmes connus : ${Object.keys(PLATFORMS).join(", ")}.`);
  process.exit(1);
}
const PACKAGE = `@seydx/node-av-ffmpeg-lgpl-${platform}@7.1.0`;

// macOS: FFmpeg from this fork, built by its builder/buildmac.sh.
const MAC_FFMPEG_VERSION = "8.1.3-Jellyfin";
const MAC_FORK = {
  name: "jellyfin-ffmpeg (fork seydx)",
  repo: "https://github.com/seydx/jellyfin-ffmpeg.git",
  commit: "d26763eda803e202eaca79ff5e96cdb2de75bd27",
};

// [dossier, nom, dépôt, révision, options]
const MAC_GIT = [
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
  ["ne10", "Ne10", "https://github.com/gnattu/Ne10.git", "502bbc4ab65fe83114d618363510fd4ffb7a8c46", { only: "macarm64" }],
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
const MAC_TARBALLS = [
  ["gettext", "GNU gettext (libintl)", "https://ftpmirror.gnu.org/gnu/gettext/gettext-1.0.tar.gz", ["gettext-runtime/intl"]],
  ["brotli", "Brotli", "https://github.com/google/brotli/archive/refs/tags/v1.2.0.tar.gz", []],
];

// LAME is only in Subversion; the builder takes trunk at this revision.
const MAC_LAME = { dir: "lame", name: "LAME (libmp3lame)", repo: "https://svn.code.sf.net/p/lame/svn/trunk/lame", rev: "6531" };

// Windows: the MSVC build scripts, at the release node-av 7.1.0 downloads
// (FFMPEG_MSVC_PREBUILT_TAG in its build-prebuilds.yaml).
const MSVC = {
  name: "ffmpeg-msvc-prebuilt (seydx)",
  repo: "https://github.com/seydx/ffmpeg-msvc-prebuilt.git",
  commit: "2b78ddbbe0a0c982a51e0e28dbd1d43d950914e9",
  release: "autobuild-2026-11-13-17-13",
};
// Fetched by fetch-sources.sh for every variant, but not enabled in lgpl
// (VARIANT_DROP in build-ffmpeg.sh).
const MSVC_NOT_IN_LGPL = { x264: "x264 (GPL)", x265_git: "x265 (GPL)", "fdk-aac": "fdk-aac" };
// Directories the build uses only part of: the archive keeps that part. The
// AMF repository is over 1 GB of drivers and samples; the build copies its
// headers only (build.sh, "AMD AMF").
const MSVC_PARTS = { AMF: ["LICENSE.txt", "amf/public/include"] };
// Names for the directories of sources.sh.
const MSVC_NAMES = {
  AMF: "AMD AMF headers", "Vulkan-Shim-Loader": "Vulkan shim loader", "vulkan-headers": "Vulkan headers",
  shaderc: "shaderc", glslang: "glslang", "spirv-headers": "SPIRV-Headers", "spirv-tools": "SPIRV-Tools",
  "opencl-headers": "OpenCL headers", "opencl-icd-loader": "OpenCL ICD loader", "nv-codec-headers": "nv-codec-headers",
  libvpl: "Intel VPL", "whisper.cpp": "whisper.cpp", zlib: "zlib", xz: "XZ Utils (liblzma)", libxml2: "libxml2",
  freetype: "FreeType", fribidi: "GNU FriBidi", harfbuzz: "HarfBuzz", libass: "libass", dav1d: "dav1d",
  "svt-av1": "SVT-AV1", libvpx: "libvpx", libwebp: "libwebp", libjxl: "libjxl", zimg: "zimg", opus: "Opus",
  libogg: "libogg", libvorbis: "libvorbis", lame: "LAME (libmp3lame)", openexr: "OpenEXR", "win-iconv": "win-iconv",
};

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

// Shallow clone of `repo` at `ref` (commit or tag) in `target`, with submodules.
// The commit id checks the content, as a hash would for an archive.
async function gitFetch(target, repo, ref, options = {}) {
  const done = join(target, ".git", "taitos-done");
  if (existsSync(done)) return readFileSync(done, "utf8").trim();
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  run("git", ["init", "-q"], target);
  run("git", ["remote", "add", "origin", repo], target);
  for (let attempt = 1; ; attempt++) {
    const r = spawnSync("git", ["fetch", "-q", "--depth=1", "origin", ref], { cwd: target, encoding: "utf8" });
    if (r.status === 0) {
      run("git", ["-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD"], target);
      break;
    }
    if (attempt >= 3) {
      // Some servers refuse to fetch a commit by id: fetch everything instead.
      const all = spawnSync("git", ["fetch", "-q", "--tags", "origin"], { cwd: target, encoding: "utf8" });
      if (all.status !== 0) throw new Error(`git fetch ${repo} ${ref} :\n${r.stderr}\n${all.stderr}`);
      run("git", ["-c", "advice.detachedHead=false", "checkout", "-q", ref], target);
      break;
    }
    await new Promise((res) => setTimeout(res, 2000 * attempt));
  }
  if (options.submodules === "all") run("git", ["submodule", "update", "-q", "--init", "--recursive", "--depth=1"], target);
  else if (options.submodules) run("git", ["submodule", "update", "-q", "--init", "--recursive", "--depth=1", ...options.submodules], target);
  const commit = run("git", ["rev-parse", "HEAD"], target);
  if (/^[0-9a-f]{40}$/.test(ref) && commit !== ref) throw new Error(`${repo} : ${commit} reçu au lieu de ${ref}`);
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

// The configure line of the shipped binary. FFmpeg keeps it as a plain string
// in the program, so it is read from the file: no need to run a binary built
// for another system.
function buildconf() {
  const binary = join(root, "src-tauri", "ffmpeg", platform.startsWith("win32") ? "ffmpeg.exe" : "ffmpeg");
  const stamp = join(root, "src-tauri", "ffmpeg", "VERSION");
  if (!existsSync(binary) || !existsSync(stamp) || !readFileSync(stamp, "utf8").includes(`-${platform}@`)) {
    throw new Error(`lancez d’abord « node scripts/fetch-ffmpeg.mjs --platform ${platform} » : la ligne de configuration est lue dans ce binaire.`);
  }
  const text = readFileSync(binary).toString("latin1");
  const found = [...text.matchAll(/--[\x20-\x7e]{200,}/g)].map((m) => m[0]).filter((s) => s.includes("--enable-"));
  if (!found.length) throw new Error("ligne de configuration introuvable dans le binaire.");
  return found.sort((a, b) => b.length - a.length)[0].trim();
}

// ---- macOS ------------------------------------------------------------------

async function macComponents() {
  const components = []; // { dir, name, origin, revision, archive, licenseDirs: [[label, dir]], submodules }
  const where = join(fetched, "mac");

  // 1. FFmpeg (the fork, with its patches in debian/patches and the builder).
  process.stdout.write(`Source FFmpeg : ${MAC_FORK.name}… `);
  const forkDir = join(where, "ffmpeg");
  console.log((await gitFetch(forkDir, MAC_FORK.repo, MAC_FORK.commit)).slice(0, 12));
  const forkArchive = `ffmpeg-${MAC_FFMPEG_VERSION}-${MAC_FORK.commit.slice(0, 7)}.tar.gz`;
  tarInto(where, "ffmpeg", join(staging, forkArchive));
  components.push({
    dir: "ffmpeg", name: `FFmpeg ${MAC_FFMPEG_VERSION}`, origin: MAC_FORK.repo, revision: MAC_FORK.commit,
    archive: forkArchive, licenseDirs: [["", forkDir]],
  });

  // 2. Libraries from git.
  for (const [dir, name, repo, ref, options = {}] of MAC_GIT) {
    if (options.only && options.only !== PLATFORM.target) continue;
    process.stdout.write(`Source FFmpeg : ${name}… `);
    const commit = await gitFetch(join(where, dir), repo, ref, options);
    console.log(commit.slice(0, 12));
    const archive = `libraries/${dir}-${commit.slice(0, 12)}.tar.gz`;
    tarInto(where, dir, join(staging, archive));
    const subs = options.submodules ? submodulePaths(join(where, dir)) : [];
    const licenseDirs = [["", join(where, dir)]];
    if (dir !== "openssl") for (const s of subs) licenseDirs.push([s.path, join(where, dir, s.path)]);
    components.push({
      dir, name, origin: repo, revision: ref === commit ? commit : `${ref} (${commit})`, archive, licenseDirs,
      submodules: subs,
    });
  }

  // 3. Released archives.
  for (const [dir, name, url, extra] of MAC_TARBALLS) {
    const base = url.split("/").pop().replace(/^v/, `${dir}-`);
    const file = join(work, base);
    if (!existsSync(file)) {
      console.log(`Source FFmpeg : ${name}…`);
      await download(url, file);
    }
    const extracted = join(where, dir);
    if (!existsSync(extracted)) {
      mkdirSync(extracted, { recursive: true });
      run("tar", ["-xzf", file, "--strip-components=1", "-C", extracted]);
    }
    const archive = `libraries/${base}`;
    cpSync(file, join(staging, archive));
    components.push({
      dir, name, origin: url, revision: `sha256 ${sha256(file)}`, archive,
      licenseDirs: [["", extracted], ...extra.map((p) => [p, join(extracted, p)])],
    });
  }

  // 4. LAME from Subversion.
  const lameDir = join(where, MAC_LAME.dir);
  if (!existsSync(join(lameDir, ".taitos-done"))) {
    console.log(`Source FFmpeg : ${MAC_LAME.name} (r${MAC_LAME.rev}, fichier par fichier)…`);
    rmSync(lameDir, { recursive: true, force: true });
    const base = MAC_LAME.repo.replace("/svn/", `/svn/!svn/bc/${MAC_LAME.rev}/`);
    await svnExport(base + "/", lameDir);
    writeFileSync(join(lameDir, ".taitos-done"), MAC_LAME.rev);
  }
  const lameArchive = `libraries/lame-r${MAC_LAME.rev}.tar.gz`;
  run("tar", ["-czf", join(staging, lameArchive), "--exclude=.taitos-done", "-C", where, MAC_LAME.dir]);
  components.push({
    dir: MAC_LAME.dir, name: MAC_LAME.name, origin: MAC_LAME.repo, revision: `r${MAC_LAME.rev}`, archive: lameArchive,
    licenseDirs: [["", lameDir]],
  });

  return {
    components,
    version: MAC_FFMPEG_VERSION,
    from: `partir du fork ${MAC_FORK.repo.replace(/\.git$/, "")} au commit ${MAC_FORK.commit}`,
    notIncluded: `Non inclus, car fournis par macOS : iconv, libxml2, OpenCL. Non inclus, car
désactivés dans la variante LGPL : x264, x265, fdk-aac, fftw, chromaprint.${PLATFORM.target === "mac64" ? "\nNe10 n’est construit que pour Apple Silicon." : ""}`,
    rebuild: `1. Extraire \`${forkArchive}\`.
2. Appliquer les correctifs du fork : \`QUILT_PATCHES=debian/patches quilt push -a\`
   (c’est ce que fait node-av avant de construire).
3. Lancer \`builder/buildmac.sh ${PLATFORM.target === "macarm64" ? "arm64" : "x86_64"} lgpl\`. Les scripts
   \`builder/images/macos/*.sh\` puis \`builder/scripts.d/*.sh\` téléchargent
   chaque bibliothèque à la révision indiquée ci-dessus ; les archives de
   \`libraries/\` en sont des copies, pour ne dépendre d’aucun site.`,
  };
}

// ---- Windows ----------------------------------------------------------------

async function winComponents() {
  const components = [];
  const where = join(fetched, "win");
  mkdirSync(where, { recursive: true });

  // 1. The build scripts (and the patches they apply).
  process.stdout.write(`Source FFmpeg : ${MSVC.name}… `);
  const scripts = join(where, "ffmpeg-msvc-prebuilt");
  console.log((await gitFetch(scripts, MSVC.repo, MSVC.commit)).slice(0, 12));
  const scriptsArchive = `ffmpeg-msvc-prebuilt-${MSVC.commit.slice(0, 7)}.tar.gz`;
  tarInto(where, "ffmpeg-msvc-prebuilt", join(staging, scriptsArchive));
  components.push({
    dir: "ffmpeg-msvc-prebuilt", name: "Scripts de construction (ffmpeg-msvc-prebuilt)", origin: MSVC.repo,
    revision: `${MSVC.commit} (release ${MSVC.release})`, archive: scriptsArchive, licenseDirs: [["", scripts]],
  });

  // 2. FFmpeg and the libraries, at the revisions sources.sh pins. Resolved
  //    the way its fetch-sources.sh does: a builder script of the jellyfin
  //    fork (SCRIPT_REPO / SCRIPT_COMMIT), shaderc's DEPS file, or given as is.
  const tree = join(where, "tree");
  const sources = readFileSync(join(scripts, "sources.sh"), "utf8");
  const jellyfinRepo = sources.match(/^JELLYFIN_REPO=(\S+)/m)[1];
  const jellyfinCommit = sources.match(/^JELLYFIN_COMMIT=(\S+)/m)[1];
  const list = sources.match(/^SOURCES="\n([\s\S]*?)^"/m)[1].split("\n").map((l) => l.trim().split(/\s+/)).filter((l) => l[0]);

  process.stdout.write("Source FFmpeg : FFmpeg (jellyfin-ffmpeg)… ");
  console.log((await gitFetch(join(tree, "FFmpeg"), jellyfinRepo, jellyfinCommit, { submodules: "all" })).slice(0, 12));
  const version = `${readFileSync(join(tree, "FFmpeg", "RELEASE"), "utf8").trim()}-Jellyfin`;

  const scriptVar = (script, name) => {
    const text = readFileSync(join(tree, "FFmpeg", "builder", "scripts.d", script), "utf8");
    const value = text.match(new RegExp(`^${name}="([^"]*)"`, "m"))?.[1];
    if (!value) throw new Error(`${name} introuvable dans builder/scripts.d/${script}`);
    return value;
  };
  // 'third_party/x': Var('base') + '/x.git@' + Var('x_revision'), both vars in vars.
  const shadercDep = (dep) => {
    const deps = readFileSync(join(tree, "shaderc", "DEPS"), "utf8").replace(/\s/g, "");
    const m = deps.match(new RegExp(`'third_party/${dep}':Var\\('([a-z_]+)'\\)\\+'([^@']*)@'\\+Var\\('([a-z_]+)'\\)`));
    if (!m) throw new Error(`third_party/${dep} introuvable dans shaderc/DEPS`);
    const v = (k) => deps.match(new RegExp(`'${k}':'([^']*)'`))[1];
    return [v(m[1]) + m[2], v(m[3])];
  };

  const entries = [["FFmpeg", jellyfinRepo, jellyfinCommit]];
  for (const [dir, source, given] of list) {
    let repo = source, rev = given;
    if (source.startsWith("jellyfin:")) {
      const [, script, n = ""] = source.split(":");
      repo = scriptVar(script, `SCRIPT_REPO${n}`);
      rev = scriptVar(script, `SCRIPT_COMMIT${n}`);
    } else if (source.startsWith("shaderc:")) {
      [repo, rev] = shadercDep(source.slice("shaderc:".length));
    }
    entries.push([dir, repo, rev]);
    if (MSVC_NOT_IN_LGPL[dir]) continue;
    process.stdout.write(`Source FFmpeg : ${MSVC_NAMES[dir] || dir}… `);
    console.log((await gitFetch(join(tree, dir), repo, rev, { submodules: "all" })).slice(0, 12));
  }

  for (const [dir, repo, rev] of entries) {
    if (MSVC_NOT_IN_LGPL[dir]) continue;
    const path = join(tree, dir);
    const commit = run("git", ["rev-parse", "HEAD"], path);
    const name = dir === "FFmpeg" ? `FFmpeg ${version}` : MSVC_NAMES[dir] || dir;
    const archive = dir === "FFmpeg" ? `ffmpeg-${version}-${commit.slice(0, 7)}.tar.gz` : `libraries/${dir}-${commit.slice(0, 12)}.tar.gz`;
    console.log(`Source FFmpeg : ${name} ${commit.slice(0, 12)}`);
    if (MSVC_PARTS[dir]) run("tar", ["-czf", join(staging, archive), "-C", tree, ...MSVC_PARTS[dir].map((p) => `${dir}/${p}`)]);
    else tarInto(tree, dir, join(staging, archive));
    const subs = submodulePaths(path);
    components.push({
      dir, name, origin: repo, revision: rev === commit ? commit : `${rev} (${commit})`, archive,
      licenseDirs: [["", path], ...subs.map((s) => [s.path, join(path, s.path)])], submodules: subs,
    });
  }

  return {
    components,
    version,
    from: `partir de ${jellyfinRepo.replace(/\.git$/, "")} au commit ${jellyfinCommit}, avec MSVC, par les
scripts de ${MSVC.repo.replace(/\.git$/, "")} (release ${MSVC.release}, variante
lgpl, archive \`ffmpeg-lgpl-${PLATFORM.arch}-static.zip\`)`,
    notIncluded: `Non inclus, car désactivés dans la variante LGPL : ${Object.values(MSVC_NOT_IN_LGPL).join(", ")}.
Les bibliothèques système de Windows et l’environnement d’exécution de MSVC
(liés en tant que composants du système) ne sont pas inclus non plus.`,
    rebuild: `1. Extraire \`${scriptsArchive}\` (scripts et correctifs de \`patches/\`).
2. Extraire à côté, sous leur nom de dossier, \`ffmpeg-*.tar.gz\` (dossier
   \`FFmpeg\`) et les archives de \`libraries/\` : c’est ce que \`fetch-sources.sh\`
   télécharge, aux révisions indiquées ci-dessus.
3. Dans un « Developer Command Prompt » de Visual Studio, avec MSYS2, lancer
   \`build.sh\` comme le fait \`.github/workflows/build.yml\` de ce dépôt, avec
   \`FF_VARIANT=lgpl\` et l’architecture ${PLATFORM.arch}.`,
  };
}

// ---- Both -------------------------------------------------------------------

async function main() {
  const configure = buildconf();
  mkdirSync(fetched, { recursive: true });
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, "libraries"), { recursive: true });

  const { components, version, from, notIncluded, rebuild } = PLATFORM.kind === "mac" ? await macComponents() : await winComponents();

  // Manifest.
  const rows = components.map((c) => `| ${c.name} | \`${c.archive}\` | ${c.origin} | ${c.revision} |`).join("\n");
  const subs = components.filter((c) => c.submodules?.length)
    .map((c) => `- ${c.name} : ${c.submodules.map((s) => `\`${s.path}\` @ ${s.commit}`).join(", ")}`).join("\n");
  writeFileSync(join(staging, "SOURCES.md"), `# Source de FFmpeg dans Taitos (${PLATFORM.label})

Le programme \`ffmpeg\` placé dans ${PLATFORM.where.startsWith("le ") ? PLATFORM.where : `\`${PLATFORM.where}\``} est
FFmpeg ${version}, sous licence GNU LGPL version 3 ou ultérieure. Cette
archive contient son code source complet : FFmpeg et chaque bibliothèque
compilée dedans, aux révisions exactes utilisées.

Il provient du paquet npm \`${PACKAGE}\`
(projet node-av, https://github.com/seydx/node-av, version 7.1.0), construit à
${from}.

## Contenu

| Composant | Archive | Origine | Révision |
| --- | --- | --- | --- |
${rows}

Sous-modules inclus dans les archives :
${subs || "(aucun)"}

${notIncluded}

## Reconstruire

${rebuild}

Ligne de configuration du binaire livré (\`ffmpeg -buildconf\`) :

\`\`\`
${configure}
\`\`\`

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.
`);

  // Licenses of the libraries, shipped in the app.
  const seen = new Map();
  let notices = `# Bibliothèques incluses dans FFmpeg (${PLATFORM.label})

Le programme \`ffmpeg\` de ce dossier est FFmpeg ${version},
sous licence LGPL v3 ou ultérieure (voir \`LICENSE.md\` et \`licenses/\`). Les
bibliothèques ci-dessous sont compilées dedans ; chacune garde sa licence,
reproduite ici. Leur code source, à la révision exacte, est fourni avec
l’application (voir \`NOTICE.md\`).

Ce fichier est produit par \`scripts/ffmpeg-source.mjs --platform ${platform}\`.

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
  const noticesFile = join(root, "src-tauri", "ffmpeg-notices", `${platform}.md`);
  mkdirSync(dirname(noticesFile), { recursive: true });
  writeFileSync(noticesFile, notices);
  cpSync(noticesFile, join(staging, "THIRD-PARTY-NOTICES.md"));

  // One archive to hand over.
  const name = `taitos-ffmpeg-${platform}-source`;
  const finalDir = join(work, name);
  rmSync(finalDir, { recursive: true, force: true });
  renameSync(staging, finalDir);
  const tarFile = join(outDir, `${name}.tar`);
  run("tar", ["-cf", tarFile, "-C", work, name]);
  rmSync(finalDir, { recursive: true, force: true });
  const size = (statSync(tarFile).size / 1e6).toFixed(0);
  console.log(`Source FFmpeg : ${relative(root, tarFile)} (${size} Mo), sha256 ${sha256(tarFile)}`);
  console.log(`Avis de licence : ${relative(root, noticesFile)}`);
}

main().catch((error) => {
  console.error(`Source FFmpeg : échec. ${error.message}`);
  process.exit(1);
});
