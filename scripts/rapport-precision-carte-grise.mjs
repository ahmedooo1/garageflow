/**
 * Rapport de précision par rubrique, à partir des relevés du mode « ?mesure=1 »
 * (un fichier CSV par téléphone ou par séance). Les relevés ne contiennent
 * aucune valeur lue sur les cartes, seulement le résultat de la comparaison.
 *
 *   node scripts/rapport-precision-carte-grise.mjs releve-a.csv releve-b.csv > rapport.md
 *
 * Résultats : exact (lu comme sur la carte), faux (lu autrement), manque
 * (non lu alors que la carte porte une valeur), vide (rien sur la carte).
 * Indicateur de sécurité : « faux en lecture nette », qui doit rester à zéro.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { buildReport } from "./rapport-precision-lib.mjs";

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const files = process.argv.slice(2);
  if (!files.length) {
    console.error("usage : node scripts/rapport-precision-carte-grise.mjs releve.csv [autre.csv …]");
    process.exit(2);
  }
  const report = buildReport(files.map((f) => readFileSync(f, "utf8")));
  console.log(report.markdown);
  // Code de sortie 1 si une valeur fausse a été présentée comme nette : le critère bloquant du protocole.
  process.exit(report.total.fauxNette > 0 ? 1 : 0);
}
