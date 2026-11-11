import { CARTE_GRISE_FIELDS, readingLevel, type CarteGriseField, type ExtractedField, type RejectedReading } from "./carte-grise";

/**
 * Relevé de précision pour le protocole de test sur cartes réelles.
 *
 * Aucune valeur n'est enregistrée : ni immatriculation, ni VIN, ni marque.
 * Seul le résultat de la comparaison est gardé, rubrique par rubrique, une
 * fois que l'opérateur a corrigé l'écran pour qu'il reproduise la carte.
 */
export type Outcome = "exact" | "faux" | "manque" | "vide";
export type MeasureRow = {
  carte: number;
  rubrique: CarteGriseField;
  /** exact : lu comme sur la carte. faux : lu autrement. manque : non lu alors que la carte porte une valeur. vide : rien sur la carte, rien de lu. */
  resultat: Outcome;
  lecture: "nette" | "incertaine" | "non_lu" | "rejetee";
  confiance: number | "";
  reserves: string;
  orientation: number;
  duree_ms: number;
  largeur: number;
  hauteur: number;
};

export function outcome(read: string, onCard: string): Outcome {
  const [a, b] = [read.trim(), onCard.trim()];
  if (!a) return b ? "manque" : "vide";
  return a === b ? "exact" : "faux";
}

export function measureRows(
  carte: number,
  meta: Partial<Record<CarteGriseField, ExtractedField>>,
  rejected: Partial<Record<CarteGriseField, RejectedReading>>,
  onCard: Record<CarteGriseField, string>,
  scan: { orientation: number; durationMs: number; width: number; height: number },
): MeasureRow[] {
  return CARTE_GRISE_FIELDS.map((k) => {
    const m = meta[k];
    return {
      carte,
      rubrique: k,
      resultat: outcome(m?.value ?? "", onCard[k] ?? ""),
      lecture: m ? readingLevel(m) : rejected[k] ? "rejetee" : "non_lu",
      confiance: m ? m.confidence : "",
      reserves: m ? m.flags.join("+") : "",
      orientation: scan.orientation,
      duree_ms: scan.durationMs,
      largeur: scan.width,
      hauteur: scan.height,
    };
  });
}

export const MEASURE_COLUMNS = ["carte", "rubrique", "resultat", "lecture", "confiance", "reserves", "orientation", "duree_ms", "largeur", "hauteur"] as const;

export function measureCsv(rows: MeasureRow[]): string {
  return [MEASURE_COLUMNS.join(";"), ...rows.map((r) => MEASURE_COLUMNS.map((c) => String(r[c])).join(";"))].join("\n") + "\n";
}

const KEY = "gf-cg-mesures";

/** Relevé gardé le temps de la session de test, dans l'onglet seulement : il disparaît à sa fermeture. */
export function loadMeasures(): MeasureRow[] {
  try {
    const rows = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export function saveMeasures(rows: MeasureRow[]): void {
  try {
    if (rows.length) sessionStorage.setItem(KEY, JSON.stringify(rows));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Stockage indisponible (navigation privée) : le relevé reste en mémoire le temps de la page.
  }
}
