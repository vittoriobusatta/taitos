/**
 * Errors from Rust, in the language of the interface.
 *
 * The conversion library and the app's commands report errors as plain English
 * sentences, the same ones the command line prints. The known ones are
 * translated here; any other is shown as Rust wrote it.
 */

import { t } from "@lingui/core/macro";

type Rule = [RegExp, (match: RegExpExecArray) => string];

const RULES: Rule[] = [
  // Videos.
  [/^FFmpeg is not installed: videos need it\.$/, () => t`FFmpeg est introuvable sur cet ordinateur.`],
  [/^This video has no sound\.$/, () => t`Cette vidéo n’a pas de son.`],
  [/^This file has no video track\.$/, () => t`Ce fichier ne contient pas de vidéo.`],
  [/^No videos found\.$/, () => t`Aucune vidéo dans ce dossier.`],
  [/^This FFmpeg has no H\.264 encoder\.$/, () => t`Ce FFmpeg ne sait pas écrire du MP4.`],
  [/^This FFmpeg cannot write WebM\b/, () => t`Ce FFmpeg ne sait pas écrire du WebM.`],
  [/^This FFmpeg cannot write WebP\b/, () => t`Ce FFmpeg ne sait pas écrire du WebP animé.`],
  [/^This file is unreadable or damaged\.$/, () => t`Ce fichier est illisible ou abîmé.`],
  [/^FFmpeg could not read this file\.$/, () => t`Ce fichier est illisible ou abîmé.`],
  [/^No frame could be read from this video\.$/, () => t`Aucune image n’a pu être lue dans cette vidéo.`],
  [/^HEIC and HEIF photos are read by FFmpeg, which was not found\.$/, () => t`Les photos HEIC et HEIF sont lues par FFmpeg, introuvable sur cet ordinateur.`],

  // Images.
  [/^No PNG, JPEG, WebP, HEIC or HEIF images found\.$/, () => t`Aucune image PNG, JPEG, WebP, HEIC ou HEIF trouvée.`],
  [/^Could not decode the HEIC or HEIF image/, () => t`Impossible de lire cette photo HEIC ou HEIF.`],
  [/^Could not (encode WebP|set up the WebP encoder)/, () => t`Impossible d’écrire cette image en WebP.`],

  // PDF.
  [/^(Password-protected|Encrypted) PDFs are not supported/, () => t`Les PDF protégés par un mot de passe ne sont pas pris en charge.`],
  [/^The PDF could not be read\.$/, () => t`Ce PDF est illisible.`],
  [/^The PDF (files do|does) not contain any pages\.$|^The PDF did not produce any pages\.$/, () => t`Ce PDF ne contient aucune page.`],
  [/^The PDF page tree contains a cycle\.$/, () => t`Ce PDF est abîmé : ses pages se citent en boucle.`],
  [/^Could not render the page\.$/, () => t`Impossible d’afficher cette page.`],
  [/^Enter the pages to remove\.$/, () => t`Indique les pages à retirer.`],
  [/^Keep at least one page\.$/, () => t`Garde au moins une page.`],
  [/^Choose a rotation of 0, 90, 180 or 270 degrees\.$/, () => t`Choisis une rotation de 0, 90, 180 ou 270 degrés.`],
  [
    /^Page (\d+) is outside the range 1–(\d+)\.$/,
    ([, page, total]) => t`La page ${page} n’existe pas : ce PDF va de 1 à ${total}.`,
  ],
  [/^Page (\d+) appears more than once\.$/, ([, page]) => t`La page ${page} est indiquée deux fois.`],
  [/^Write ranges in ascending order/, () => t`Écris les plages dans l’ordre croissant, par exemple 2-5.`],
  [/^(invalid digit found in string|cannot parse integer from empty string)$/, () => t`Écris des numéros de page, par exemple 2, 5-7.`],
  [/^List the individual image or PDF files when creating a PDF\.$/, () => t`Sélectionne les fichiers un par un pour créer un PDF.`],

  // Where results go.
  [/^Output already exists: (.+)$/, ([, path]) => t`Ce fichier existe déjà : ${path}`],
  [/^Output folder already exists: (.+)$/, ([, path]) => t`Ce dossier existe déjà : ${path}`],
  [/^Choose an output path different from the input\.$/, () => t`Choisis un autre emplacement que celui de l’original.`],
  [/^Choose a destination\.$/, () => t`Choisis une destination.`],
  [/^Select a single PDF\.$/, () => t`Sélectionne un seul PDF.`],
  [/^Select a PDF operation\.$/, () => t`Choisis ce que tu veux faire de ce PDF.`],
  [/^Unknown staging folder\.$/, () => t`Ce dossier temporaire est inconnu.`],
  [/^Provide at least one (input file or folder|video)\.$/, () => t`Ajoute au moins un fichier.`],
];

function translate(reason: string): string | null {
  for (const [pattern, message] of RULES) {
    const match = pattern.exec(reason);
    if (match) return message(match);
  }
  return null;
}

/** An error as Rust reported it, in the user's language when it is a known one. */
export function errorMessage(error: unknown): string {
  const raw = String(error).replace(/^Error: /, "");
  // A path in front of the reason: `/Users/…/photo.heic: Could not decode…`. A
  // file name can hold ": " too, so each split after a folder separator is tried.
  for (let at = raw.indexOf(": "); at !== -1; at = raw.indexOf(": ", at + 2)) {
    const prefix = raw.slice(0, at);
    if (!/[\\/]/.test(prefix)) continue;
    const message = translate(raw.slice(at + 2));
    if (message !== null) return `${prefix}: ${message}`;
  }
  return translate(raw) ?? raw;
}
