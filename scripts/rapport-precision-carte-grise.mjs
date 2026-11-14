/**
 * Rapport de précision par rubrique, à partir des relevés du mode relevé
 * (un fichier CSV par téléphone ou par séance). Les relevés ne contiennent
 * aucune valeur lue sur les cartes, seulement le résultat de la comparaison.
 *
 *   node scripts/rapport-precision-carte-grise.mjs releve.csv > rapport.md
 *   node scripts/rapport-precision-carte-grise.mjs --methode=logique releve.csv
 *
 * Résultats : exact (lu comme sur la carte), faux (lu autrement), manque
 * (non lu alors que la carte porte une valeur), vide (rien sur la carte).
 * Objectifs : immatriculation 98 % ; VIN, marque, modèle, énergie 95 % ;
 * autres rubriques 90 % ; aucune valeur fausse sans alerte du logiciel ;
 * aucune donnée du titulaire reprise.
 *
 * Code de sortie : 0 conforme, 1 non conforme, 3 échantillon insuffisant.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { buildReport } from "./rapport-precision-lib.mjs";

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const methode = args.find((a) => a.startsWith("--methode="))?.split("=")[1];
  const files = args.filter((a) => !a.startsWith("--"));
  if (!files.length || (methode && methode !== "physique" && methode !== "logique")) {
    console.error("usage : node scripts/rapport-precision-carte-grise.mjs [--methode=physique|logique] releve.csv [autre.csv …]");
    process.exit(2);
  }
  const report = buildReport(files.map((f) => readFileSync(f, "utf8")), methode ? { methode } : {});
  console.log(report.markdown);
  process.exit(report.verdict === "conforme" ? 0 : report.verdict === "insuffisant" ? 3 : 1);
}
