import { CARTE_GRISE_FIELDS, readingLevel, type CarteGriseField, type ExtractedField, type RejectedReading } from "./carte-grise";

/**
 * Relevé de précision pour le protocole de test sur cartes réelles.
 *
 * Aucune donnée personnelle n'est enregistrée : ni immatriculation, ni VIN,
 * ni marque, ni nom, ni image, ni date ou heure, ni identifiant de l'appareil
 * ou de l'opérateur. Seul le résultat de la comparaison est gardé, rubrique
 * par rubrique, une fois que l'opérateur a corrigé l'écran pour qu'il
 * reproduise la carte, avec les conditions de prise de vue qu'il a choisies
 * dans des listes fermées.
 */
export type Outcome = "exact" | "faux" | "manque" | "vide";

export const CONTEXT_CHOICES = {
  source: ["photo", "import"],
  type: ["jpeg", "png", "webp", "heic", "autre"],
  eclairage: ["jour", "atelier", "faible"],
  etat: ["bon", "plie", "use", "plastifie"],
  format: ["actuel", "ancien"],
  titulaire_repris: ["non", "oui"],
} as const;
export type MeasureContext = { [K in keyof typeof CONTEXT_CHOICES]: (typeof CONTEXT_CHOICES)[K][number] };
export const CONTEXT_LABELS: Record<string, string> = { jour: "Lumière du jour", atelier: "Éclairage d'atelier", faible: "Faible lumière", bon: "Bon état", plie: "Pliée", use: "Usée", plastifie: "Plastifiée", actuel: "Format actuel (depuis 2009)", ancien: "Ancien format" };

export type MeasureRow = MeasureContext & {
  carte: number;
  methode: "physique" | "logique";
  rubrique: CarteGriseField;
  /** exact : lu comme sur la carte. faux : lu autrement. manque : non lu alors que la carte porte une valeur. vide : rien sur la carte, rien de lu. */
  resultat: Outcome;
  lecture: "sans_alerte" | "a_controler" | "non_lu" | "rejetee";
  score_moteur: number | "";
  reserves: string;
  orientation: number;
  duree_ms: number;
  mpx: number;
  /** Zone du titulaire recouverte avant la lecture (méthode physique), ou écartée par la seule analyse. */
  zone_titulaire: "masquee" | "non_localisee" | "sans_objet";
};

export const MEASURE_COLUMNS = [
  "carte", "methode", "rubrique", "resultat", "lecture", "score_moteur", "reserves", "orientation", "duree_ms", "mpx", "zone_titulaire",
  "source", "type", "eclairage", "etat", "format", "titulaire_repris",
] as const;

/** Le mode relevé n'existe que si le serveur l'autorise (CARTE_GRISE_MESURE=1) : jamais en production par défaut. */
export function measureEnabled(env: Record<string, string | undefined>, param: string | undefined): boolean {
  return env.CARTE_GRISE_MESURE === "1" && param === "1";
}

export function imageKind(mime: string): MeasureContext["type"] {
  const t = mime.toLowerCase();
  if (t === "image/jpeg") return "jpeg";
  if (t === "image/png") return "png";
  if (t === "image/webp") return "webp";
  if (t === "image/heic" || t === "image/heif") return "heic";
  return "autre";
}

export function outcome(read: string, onCard: string): Outcome {
  const [a, b] = [read.trim(), onCard.trim()];
  if (!a) return b ? "manque" : "vide";
  return a === b ? "exact" : "faux";
}

export function measureRows(
  carte: number,
  methode: MeasureRow["methode"],
  meta: Partial<Record<CarteGriseField, ExtractedField>>,
  rejected: Partial<Record<CarteGriseField, RejectedReading>>,
  onCard: Record<CarteGriseField, string>,
  scan: { orientation: number; durationMs: number; megapixels: number; ownerZone: MeasureRow["zone_titulaire"] },
  context: MeasureContext,
): MeasureRow[] {
  return CARTE_GRISE_FIELDS.map((k) => {
    const m = meta[k];
    return {
      carte,
      methode,
      rubrique: k,
      resultat: outcome(m?.value ?? "", onCard[k] ?? ""),
      lecture: m ? readingLevel(m) : rejected[k] ? "rejetee" : "non_lu",
      score_moteur: m ? m.confidence : "",
      reserves: m ? m.flags.join("+") : "",
      orientation: scan.orientation,
      duree_ms: scan.durationMs,
      mpx: scan.megapixels,
      zone_titulaire: scan.ownerZone,
      ...context,
    };
  });
}

const ENUMS: Record<string, readonly string[]> = {
  ...CONTEXT_CHOICES,
  methode: ["physique", "logique"],
  zone_titulaire: ["masquee", "non_localisee", "sans_objet"],
  rubrique: CARTE_GRISE_FIELDS,
  resultat: ["exact", "faux", "manque", "vide"],
  lecture: ["sans_alerte", "a_controler", "non_lu", "rejetee"],
};
const RESERVES = /^[a-z_+]{0,120}$/;

/**
 * Ne garde d'une ligne que ce qui a la forme attendue : listes fermées et nombres bornés. Une ligne altérée
 * (stockage du navigateur modifié) est rejetée, ce qui exclut aussi toute formule dans le fichier CSV.
 */
export function sanitizeRow(input: unknown): MeasureRow | null {
  if (typeof input !== "object" || input === null) return null;
  const r = input as Record<string, unknown>;
  for (const [k, allowed] of Object.entries(ENUMS)) if (typeof r[k] !== "string" || !allowed.includes(r[k] as string)) return null;
  const int = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
  const carte = int(r.carte, 10_000);
  const orientation = int(r.orientation, 270);
  const duree = int(r.duree_ms, 600_000);
  const mpx = int(r.mpx, 500);
  const score = r.score_moteur === "" ? "" : int(r.score_moteur, 100);
  if (carte === null || orientation === null || duree === null || mpx === null || score === null) return null;
  if (typeof r.reserves !== "string" || !RESERVES.test(r.reserves)) return null;
  const out = { carte: Math.round(carte), orientation, duree_ms: Math.round(duree), mpx, score_moteur: score === "" ? "" : Math.round(score), reserves: r.reserves } as Record<string, unknown>;
  for (const k of Object.keys(ENUMS)) out[k] = r[k];
  return out as unknown as MeasureRow;
}

export function measureCsv(rows: MeasureRow[]): string {
  const clean = rows.map(sanitizeRow).filter((r): r is MeasureRow => r !== null);
  return [MEASURE_COLUMNS.join(";"), ...clean.map((r) => MEASURE_COLUMNS.map((c) => String(r[c])).join(";"))].join("\n") + "\n";
}

const KEY = "gf-cg-mesures";

/** Relevé gardé le temps de la session de test, dans l'onglet seulement : il disparaît à sa fermeture. */
export function loadMeasures(): MeasureRow[] {
  try {
    const rows: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(rows) ? rows.map(sanitizeRow).filter((r): r is MeasureRow => r !== null) : [];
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
