#!/usr/bin/env node
// Puts the FFmpeg that ships with the app in src-tauri/ffmpeg/, for the system
// this runs on. Videos are read and encoded by that copy, so the app needs
// nothing installed.
//
//   node scripts/fetch-ffmpeg.mjs                         this computer
//   node scripts/fetch-ffmpeg.mjs --platform win32-x64    another system
//   node scripts/fetch-ffmpeg.mjs --force                 download again
//
// The binaries are LGPL builds (no x264, no x265, no fdk-aac) published on the
// npm registry by the node-av project. Each one is pinned by version and by the
// SHA-512 the registry gave for it: a download that differs is refused. They are
// kept out of git (about 50 MB on macOS, 110 MB on Windows).
//
// Linux has no copy: the app uses the FFmpeg of the system, which the .deb
// declares as a dependency (see src-tauri/tauri.linux.conf.json).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "7.1.0";
const SCOPE = "@seydx";
const PACKAGES = {
  "darwin-arm64": "sha512-Op798hj5pnCb8IZA3qCMwDElJRK3fzLWLBdGlvhs/IEBWn0hJukLtKJN28gKhQLMxWqXeL2RvIoaFbQu++0ZdQ==",
  "darwin-x64": "sha512-NfwGIwSuvL/qZUkDBx6t8BcekJFUoXsPtYTP7V6x9Pv8NyDZm3JMn4N1XTvSNn9qDPxSM3ZsakZwI+7h4fZEGw==",
  "win32-x64": "sha512-6lhB3VGRYxDd8kodIW6wDeNtaSwp9FyDYLXqYDWjSNVaCeSWYETYrHgwOuhXvQ6TRR5ioyDwhAgThKQWHXQnkQ==",
  "win32-arm64": "sha512-Ep4DLZv2nOW08d/6VkXqNWn1MeRYh7U2QtBIZOT4hUmHmS3U5CnP1XcWCFbPdQ10EkbKZD+86opMBjqHJi5RYA==",
};

const args = process.argv.slice(2);
const force = args.includes("--force");
const wanted = args.includes("--platform") ? args[args.indexOf("--platform") + 1] : `${process.platform}-${process.arch}`;
const folder = join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "ffmpeg");

if (wanted?.startsWith("linux")) {
  console.log("FFmpeg : sous Linux, l’app utilise celui du système. Rien à télécharger.");
  process.exit(0);
}
const integrity = PACKAGES[wanted];
if (!integrity) {
  console.error(`FFmpeg : pas de version prévue pour « ${wanted} ». Systèmes connus : ${Object.keys(PACKAGES).join(", ")}.`);
  process.exit(1);
}

const name = `node-av-ffmpeg-lgpl-${wanted}`;
const stamp = `${SCOPE}/${name}@${VERSION}`;
const binary = wanted.startsWith("win32") ? "ffmpeg.exe" : "ffmpeg";
const stampFile = join(folder, "VERSION");

// The licenses of the libraries built into this FFmpeg, made for each system by
// scripts/ffmpeg-source.mjs and kept in git: the one for this system ships.
function placeNotices() {
  const notices = join(folder, "..", "ffmpeg-notices", `${wanted}.md`);
  if (!existsSync(notices)) {
    // The release workflow makes them before building; a local build goes on without.
    console.warn(`FFmpeg : pas encore d’avis de licence pour ${wanted} (src-tauri/ffmpeg-notices/${wanted}.md) : lancez scripts/ffmpeg-source.mjs --platform ${wanted} avant de distribuer l’app.`);
    return;
  }
  mkdirSync(folder, { recursive: true });
  cpSync(notices, join(folder, "THIRD-PARTY-NOTICES.md"));
}

if (!force && existsSync(join(folder, binary)) && existsSync(stampFile) && readFileSync(stampFile, "utf8").trim() === stamp) {
  placeNotices();
  console.log(`FFmpeg : déjà en place (${stamp}).`);
  process.exit(0);
}

const url = `https://registry.npmjs.org/${SCOPE}/${name}/-/${name}-${VERSION}.tgz`;
console.log(`FFmpeg : téléchargement de ${stamp}…`);
const response = await fetch(url);
if (!response.ok) {
  console.error(`FFmpeg : le téléchargement a échoué (${response.status} ${response.statusText}).\n${url}`);
  process.exit(1);
}
const archive = Buffer.from(await response.arrayBuffer());
const found = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
if (found !== integrity) {
  console.error(`FFmpeg : l’archive reçue n’est pas celle attendue, elle est refusée.\n  attendu ${integrity}\n  reçu    ${found}`);
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), "ffmpeg-"));
try {
  const file = join(work, "package.tgz");
  writeFileSync(file, archive);
  // `tar` ships with macOS, Linux and Windows 10 and later. On Windows, call the
  // system's own: the GNU tar of Git for Windows, often first in PATH (as on
  // GitHub's runners), reads "C:\..." as a remote host.
  const tar = process.platform === "win32" ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  const untar = spawnSync(tar, ["-xzf", file, "-C", work], { stdio: "inherit" });
  if (untar.status !== 0) throw new Error("tar n’a pas pu ouvrir l’archive.");
  const source = join(work, "package");

  // Whatever an earlier version left, except the notice kept in git.
  for (const old of ["ffmpeg", "ffmpeg.exe", "LICENSE.md", "licenses", "VERSION", "THIRD-PARTY-NOTICES.md"]) {
    rmSync(join(folder, old), { recursive: true, force: true });
  }
  mkdirSync(folder, { recursive: true });
  cpSync(join(source, binary), join(folder, binary));
  chmodSync(join(folder, binary), 0o755);
  // The license texts and where the sources are: they ship with the binary.
  cpSync(join(source, "LICENSE.md"), join(folder, "LICENSE.md"));
  cpSync(join(source, "licenses"), join(folder, "licenses"), { recursive: true });
  writeFileSync(stampFile, `${stamp}\n`);
  placeNotices();
  console.log(`FFmpeg : en place dans src-tauri/ffmpeg/${binary}.`);
} catch (error) {
  console.error(`FFmpeg : ${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
