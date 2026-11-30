#!/usr/bin/env node
// Lists the open source code built into Taitos itself, with each license text,
// in src-tauri/licenses/THIRD-PARTY-NOTICES.md. The file ships in the app
// (Resources/licenses/) and is made again before each `npm run desktop:build`.
//
//   node scripts/notices.mjs
//
// Rust: the crates linked into the app (cargo metadata, normal dependencies of
// project-x-desktop for the system being built). Build scripts, procedural
// macros and test-only crates run on the build machine and are not shipped.
//
// Web interface: the packages whose code ends up in the page (React, Base UI,
// StyleX, the Tauri API, the Geist fonts) and their own dependencies. Astro
// and @astrojs/react are listed for their small client runtime only; the rest
// of their dependency tree is build tooling that stays on the build machine.
//
// FFmpeg and its libraries have their own notices in src-tauri/ffmpeg/.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "src-tauri", "licenses", "THIRD-PARTY-NOTICES.md");

const WEB_ROOTS = ["react", "react-dom", "@base-ui/react", "@stylexjs/stylex", "@tauri-apps/api", "@tauri-apps/plugin-dialog", "@fontsource-variable/geist", "@fontsource-variable/geist-mono"];
const WEB_ALONE = ["astro", "@astrojs/react"];

const LICENSE_NAME = /^(copying|licen[cs]e|copyright|notice|unlicense|ofl|patents)([._-][\w.-]*)?$/i;
const NOT_TEXT = /\.(c|h|rs|py|sh|js|ts|json|toml|html?)$/i;

function licenseTexts(dir, extra) {
  const files = new Set(extra ? [join(dir, extra)] : []);
  // Some crates compile C code they carry in vendor/ (libwebp-sys): its license too.
  for (const sub of [dir, join(dir, "vendor")]) {
    if (!existsSync(sub)) continue;
    for (const name of readdirSync(sub)) {
      if (LICENSE_NAME.test(name) && !NOT_TEXT.test(name)) files.add(join(sub, name));
    }
  }
  return [...files]
    .filter((f) => existsSync(f) && statSync(f).isFile())
    .sort()
    .map((f) => ({ name: f.slice(dir.length + 1), text: readFileSync(f, "utf8").replace(/\r\n/g, "\n").trimEnd() }));
}

function target() {
  const arch = { arm64: "aarch64", x64: "x86_64" }[process.arch];
  const os = { darwin: "apple-darwin", win32: "pc-windows-msvc", linux: "unknown-linux-gnu" }[process.platform];
  return process.env.TAITOS_TARGET || `${arch}-${os}`;
}

function crates() {
  const r = spawnSync("cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", target()], {
    cwd: root, encoding: "utf8", maxBuffer: 1 << 28,
  });
  if (r.status !== 0) throw new Error(`cargo metadata :\n${r.stderr}`);
  const meta = JSON.parse(r.stdout);
  const packages = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const app = meta.packages.find((p) => p.name === "project-x-desktop");
  const seen = new Set();
  const queue = [app.id];
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    const pkg = packages.get(id);
    if (pkg.targets.some((t) => t.kind.includes("proc-macro"))) continue;
    seen.add(id);
    for (const dep of nodes.get(id).deps) {
      if (dep.dep_kinds.some((k) => k.kind === null)) queue.push(dep.pkg);
    }
  }
  return [...seen]
    .map((id) => packages.get(id))
    .filter((p) => p.source) // our own crates (path dependencies) are not third-party
    .map((p) => ({
      name: p.name,
      version: p.version,
      license: p.license || (p.license_file ? "voir le texte" : "non indiquée"),
      url: p.repository || p.homepage || `https://crates.io/crates/${p.name}`,
      texts: licenseTexts(dirname(p.manifest_path), p.license_file),
    }));
}

function npmPackages() {
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages;
  // Resolves `name` the way Node does from the package installed at `from`.
  const resolve = (from, name) => {
    for (let base = from; ; ) {
      const key = `${base ? base + "/" : ""}node_modules/${name}`;
      if (lock[key]) return key;
      if (!base) return null;
      const at = base.lastIndexOf("/node_modules/");
      base = at > 0 ? base.slice(0, at) : "";
    }
  };
  const seen = new Set();
  const walk = (key, deep) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    if (!deep) return;
    const entry = lock[key];
    for (const name of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) {
      const found = resolve(key, name);
      if (found && !lock[found].dev) walk(found, true);
    }
    for (const name of Object.keys(entry.peerDependencies || {})) walk(resolve(key, name), true);
  };
  for (const name of WEB_ROOTS) walk(resolve("", name), true);
  for (const name of WEB_ALONE) walk(resolve("", name), false);
  return [...seen].map((key) => {
    const dir = join(root, key);
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
    return {
      name: pkg.name,
      version: pkg.version,
      license: typeof pkg.license === "string" ? pkg.license : pkg.license?.type || "non indiquée",
      url: (repo || pkg.homepage || `https://www.npmjs.com/package/${pkg.name}`).replace(/^git\+/, ""),
      texts: licenseTexts(dir),
    };
  }).filter((p, i, all) => all.findIndex((q) => q.name === p.name && q.version === p.version) === i);
}

// The Apache and MIT texts come back hundreds of times: each different text is
// written once, and the others point to it.
const written = new Map();
const key = (text) => text.replace(/\s+/g, " ").trim();

function section(title, list) {
  list.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  let text = `\n# ${title}\n\n${list.length} composants.\n`;
  for (const p of list) {
    text += `\n---\n\n## ${p.name} ${p.version}\n\nLicence : ${p.license}  \n${p.url}\n`;
    if (!p.texts.length) text += `\nLe paquet ne contient pas de fichier de licence ; il se déclare sous ${p.license}, dont le texte type figure ailleurs dans ce fichier.\n`;
    for (const t of p.texts) {
      const first = written.get(key(t.text));
      if (first) {
        text += `\n### ${t.name}\n\nMême texte que ${first}.\n`;
        continue;
      }
      written.set(key(t.text), `${p.name} ${p.version}, \`${t.name}\``);
      text += `\n### ${t.name}\n\n\`\`\`\`text\n${t.text}\n\`\`\`\`\n`;
    }
  }
  return text;
}

const rust = crates();
const web = npmPackages();
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `# Logiciels libres utilisés par Taitos

Taitos contient le code des projets ci-dessous, chacun sous sa propre licence,
dont le texte suit. FFmpeg, programme séparé, a ses propres avis dans le
dossier \`ffmpeg/\` à côté de celui-ci.

Fichier produit par \`scripts/notices.mjs\` pour ${target()}.
${section("Rust (application)", rust)}${section("Interface (page web)", web)}`);
const missing = [...rust, ...web].filter((p) => !p.texts.length).map((p) => `${p.name}@${p.version}`);
console.log(`Avis de licence : ${rust.length} crates, ${web.length} paquets npm → src-tauri/licenses/THIRD-PARTY-NOTICES.md`);
if (missing.length) console.log(`  Sans fichier de licence (licence déclarée seulement) : ${missing.join(", ")}`);
