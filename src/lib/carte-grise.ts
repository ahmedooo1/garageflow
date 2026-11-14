import type { FuelType } from "@prisma/client";
import { mapFuel } from "./fuel";
import { parseFrenchPlate } from "./plate";
import { vinContradictsMake, vinProblem } from "./vin";

/**
 * Extraction des rubriques techniques d'un certificat d'immatriculation à
 * partir des mots reconnus (texte, confiance, position). Fonction pure,
 * utilisée dans le navigateur : ni l'image ni le texte complet ne quittent
 * l'appareil, et seul le résultat ci-dessous est conservé.
 *
 * Garanties :
 * - liste blanche : seules les rubriques de `CARTE_GRISE_FIELDS` sont lues ;
 * - la zone C (titulaire : nom, adresse) et toute rubrique non listée sont
 *   écartées, ainsi que les mots qui ne suivent aucune rubrique reconnue ;
 * - chaque valeur est validée par son format ; une lecture qui ne passe pas
 *   la validation est rejetée, jamais « réparée » : aucun caractère n'est
 *   substitué (pas de O changé en 0, de I en 1…). La lecture rejetée est
 *   montrée telle quelle à l'utilisateur, qui saisit la bonne valeur.
 */
export const CARTE_GRISE_FIELDS = ["A", "B", "D.1", "D.2", "D.2.1", "D.3", "E", "P.1", "P.2", "P.3", "P.6"] as const;
export type CarteGriseField = (typeof CARTE_GRISE_FIELDS)[number];

export const CARTE_GRISE_LABELS: Record<CarteGriseField, string> = {
  A: "Immatriculation",
  B: "Date de 1re immatriculation",
  "D.1": "Marque",
  "D.2": "Type mine / TVV",
  "D.2.1": "CNIT",
  "D.3": "Dénomination commerciale",
  E: "VIN",
  "P.1": "Cylindrée (cm³)",
  "P.2": "Puissance nette (kW)",
  "P.3": "Énergie",
  "P.6": "Puissance fiscale (CV)",
};

export type OcrWord = { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } };

/** Raisons pour lesquelles une lecture, bien que valide, doit être comparée à la carte avec attention. */
export type FieldFlag = "hors_rubrique" | "code_approximatif" | "caractere_ambigu" | "marque_inconnue" | "valeur_inhabituelle" | "incoherence_vin_marque";

export const FLAG_LABELS: Record<FieldFlag, string> = {
  hors_rubrique: "trouvé hors de sa rubrique",
  code_approximatif: "code de rubrique mal lu",
  caractere_ambigu: "O/0 ou I/1 possibles",
  marque_inconnue: "marque non reconnue",
  valeur_inhabituelle: "valeur inhabituelle",
  incoherence_vin_marque: "VIN et marque ne concordent pas",
};

export type ExtractedField = {
  value: string;
  /**
   * Score interne du moteur de lecture (0 à 100), le plus faible des mots de la valeur. Ce n'est pas une
   * probabilité d'exactitude ni une mesure de netteté de la photo : il n'est pas affiché à l'utilisateur.
   */
  confidence: number;
  flags: FieldFlag[];
};

/** Lecture écartée par la validation : montrée telle quelle, jamais reprise dans le formulaire. */
export type RejectedReading = { raw: string; reason: string };

export type CarteGriseExtraction = {
  fields: Partial<Record<CarteGriseField, ExtractedField>>;
  rejected: Partial<Record<CarteGriseField, RejectedReading>>;
  missing: CarteGriseField[];
  /** Nombre de rubriques valides : sert à choisir la bonne orientation. */
  score: number;
};

/** Identifiants du véhicule : toujours confirmés un par un par l'utilisateur, avec ou sans alerte du logiciel. */
export const CRITICAL_FIELDS: readonly CarteGriseField[] = ["A", "E"];

/**
 * Seuil du score interne du moteur en dessous duquel une lecture est « à contrôler ». Valeur choisie par prudence,
 * non étalonnée : le rapport du protocole donne l'exactitude observée par tranche de score, pour la réviser.
 */
export const ENGINE_SCORE_FLOOR = 85;

/**
 * Tri des lectures pour l'écran de vérification. « sans_alerte » : le logiciel n'a relevé aucune anomalie
 * (score du moteur au-dessus du seuil, aucune réserve). Ce n'est ni une mesure de la qualité de la photo,
 * ni une probabilité, ni une garantie : une valeur peut être fausse sans aucune alerte.
 */
export function readingLevel(m: ExtractedField | undefined): "sans_alerte" | "a_controler" | "non_lu" {
  if (!m) return "non_lu";
  return m.confidence >= ENGINE_SCORE_FLOOR && m.flags.length === 0 ? "sans_alerte" : "a_controler";
}

/** Rubriques connues mais non retenues : elles terminent la valeur précédente et sont ignorées. */
const OTHER_CODES = new Set([
  "C.1", "C.2", "C.3", "C.4", "C.4.1", "C.4.A", "C.5", "F.1", "F.2", "F.3", "G", "G.1", "H", "I", "I.1", "J", "J.1", "J.2", "J.3", "K",
  "P.4", "P.5", "Q", "S.1", "S.2", "U.1", "U.2", "V.7", "V.9", "X.1", "Y.1", "Y.2", "Y.3", "Y.4", "Y.5", "Y.6", "Z.1", "Z.2", "Z.3", "Z.4",
]);
const KEPT = new Set<string>(CARTE_GRISE_FIELDS);
const SINGLE_LETTER_CODES = new Set(["A", "B", "E", "G", "H", "I", "J", "K", "Q"]);
const CODE_LIKE = /^[A-Za-z][.,:;]?\d(?:[.,:;]?[0-9A-Za-z])?[.,:;|]?$/;

/** Code de rubrique, tolérant aux erreurs de lecture courantes (« D1 », « D:3 », « P2 », « c.41 »). */
export function normalizeCode(raw: string): string | null {
  // Un caractère parasite collé devant un code (« pD.1 ») : le code est en capitales, suivi d'un chiffre.
  const t = raw.trim().replace(/^[a-z|(]([A-Z][.,:;]?\d)/, "$1");
  if (/^[A-Z]$/.test(t)) return SINGLE_LETTER_CODES.has(t) ? t : null;
  const m = /^([A-Za-z])[.,:;]?\s?(\d)(?:[.,:;]?(\d|[aA]))?[.,:;|]?$/.exec(t.replace(/[|()]/g, ""));
  if (!m) return null;
  const letter = m[1].toUpperCase();
  if (!"CDFGIJPSUVXYZ".includes(letter)) return null;
  const code = `${letter}.${m[2]}${m[3] ? `.${m[3].toUpperCase()}` : ""}`;
  return KEPT.has(code) || OTHER_CODES.has(code) ? code : null;
}

type Token = { code: string | null; exact: boolean; dotted: boolean; codeLike: boolean };

function classify(text: string): Token {
  const t = text.trim();
  const code = normalizeCode(t);
  const exact = code !== null && code === t;
  return { code, exact, dotted: exact && t.includes("."), codeLike: code !== null || (t.length <= 6 && CODE_LIKE.test(t)) };
}

/** Code de rubrique reconnu dans un mot, et s'il fait partie des rubriques retenues (pour la localisation avant lecture). */
export function rubriqueOf(text: string): { code: string | null; kept: boolean } {
  const code = normalizeCode(text);
  return { code, kept: code !== null && KEPT.has(code) };
}

/** `code` vaut « ? » pour un code illisible : ses mots ne sont rattachés à aucune rubrique. */
type Segment = { code: string; exact: boolean; words: OcrWord[] };
const isOwnerSegment = (s: Segment) => s.code === "?" || s.code.startsWith("C.");

/**
 * Regroupe les mots en lignes (même hauteur), puis en segments « code + valeur ».
 *
 * Un code écrit sous sa forme exacte avec point (« D.2.1 », « C.3 ») ouvre
 * toujours un segment. Une forme approchée ou une lettre seule (« C3 », « A »)
 * n'en ouvre un qu'en début de ligne ou après un saut de colonne, et jamais
 * juste après un code : « D.3 C3 » est la Citroën C3, pas la rubrique C.3.
 */
function segments(words: OcrWord[]): { segments: Segment[]; all: OcrWord[] } {
  const all = words.filter((w) => w.text.trim() && w.bbox.y1 > w.bbox.y0);
  if (!all.length) return { segments: [], all };
  const heights = all.map((w) => w.bbox.y1 - w.bbox.y0).sort((a, b) => a - b);
  const h = heights[Math.floor(heights.length / 2)];
  const rows: OcrWord[][] = [];
  for (const w of [...all].sort((a, b) => (a.bbox.y0 + a.bbox.y1) / 2 - (b.bbox.y0 + b.bbox.y1) / 2)) {
    const yc = (w.bbox.y0 + w.bbox.y1) / 2;
    const row = rows.find((r) => Math.abs((r[0].bbox.y0 + r[0].bbox.y1) / 2 - yc) < h * 0.55);
    if (row) row.push(w);
    else rows.push([w]);
  }
  const out: Segment[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    let current: Segment | null = null;
    let prev: OcrWord | null = null;
    for (const w of row) {
      const t = classify(w.text);
      const gap = prev ? w.bbox.x0 - prev.bbox.x1 : Infinity;
      const columnBreak = !prev || gap > h * 2.2;
      const expectingValue = current !== null && current.words.length === 0 && gap <= h * 9;
      let opens: string | null = null;
      if (t.dotted && t.code) opens = t.code;
      else if (t.codeLike && !expectingValue && columnBreak) opens = t.code ?? "?";

      if (opens) {
        current = { code: opens, exact: t.exact, words: [] };
        out.push(current);
      } else if (current) {
        // Zone du titulaire ou code illisible : tout le reste de la ligne y est rattaché, sans limite d'écart.
        // Ailleurs : l'écart peut être grand entre le code et sa valeur, il est petit entre deux mots d'une valeur.
        const limit = isOwnerSegment(current) ? Infinity : current.words.length === 0 ? h * 9 : h * 2.2;
        if (gap <= limit) current.words.push(w);
        else current = null; // colonne suivante sans code lisible : mots orphelins, ignorés
      }
      prev = w;
    }
  }
  return { segments: out, all };
}

/** Marques courantes en France : une marque inconnue reste proposée, avec une réserve. */
const MAKES = new Set([
  ..."ABARTH ALPINE AUDI BENTLEY BMW BYD CADILLAC CHEVROLET CHRYSLER CITROEN CUPRA DACIA DAEWOO DAIHATSU DODGE DS FERRARI FIAT FORD HONDA HYUNDAI INFINITI ISUZU IVECO JAGUAR JEEP KIA LADA LAMBORGHINI LANCIA LEXUS LIGIER LOTUS LYNK MASERATI MAZDA MERCEDES MERCEDES-BENZ MG MICROCAR MINI MITSUBISHI NISSAN OPEL PEUGEOT POLESTAR PORSCHE RENAULT ROVER SAAB SEAT SKODA SMART SSANGYONG SUBARU SUZUKI TESLA TOYOTA VOLKSWAGEN VW VOLVO AIXAM".split(
    " ",
  ),
  "ALFA ROMEO",
  "ASTON MARTIN",
  "LAND ROVER",
]);
const isKnownMake = (s: string) => MAKES.has(s) || MAKES.has(s.split(" ")[0]);

/** Ponctuation parasite en bord de mot (bord de cadre, pli) : retirée pour les seuls libellés, jamais pour un identifiant. */
const trimEdges = (s: string) => s.replace(/^[\s.,;:|_'"()-]+|[\s.,;:|_'"()-]+$/g, "");

export type Validation = { ok: true; value: string; flags: FieldFlag[] } | { ok: false; error: string };
const valid = (value: string, flags: FieldFlag[] = []): Validation => ({ ok: true, value, flags });
const invalid = (error: string): Validation => ({ ok: false, error });

/**
 * Validation stricte d'une rubrique, pour une lecture comme pour une saisie.
 * Seule la mise en forme est normalisée (casse, espaces, séparateurs de date) :
 * aucun caractère n'est remplacé par un autre.
 */
export function validateRubrique(key: CarteGriseField, input: string, now = new Date()): Validation {
  const raw = input.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!raw) return invalid("valeur vide");
  switch (key) {
    case "A": {
      const p = parseFrenchPlate(raw);
      return p ? valid(p.display) : invalid("format AA-123-AA ou 123 ABC 75 attendu");
    }
    case "B": {
      const m = /^(\d{2})[/.-](\d{2})[/.-](\d{4})$/.exec(raw.replace(/\s/g, ""));
      if (!m) return invalid("date JJ/MM/AAAA attendue");
      const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
      const dt = new Date(Date.UTC(year, month - 1, day));
      if (dt.getUTCDate() !== day || dt.getUTCMonth() !== month - 1 || year < 1900) return invalid("date impossible");
      if (dt.getTime() > now.getTime() + 86_400_000) return invalid("date dans le futur");
      return valid(`${m[1]}/${m[2]}/${m[3]}`);
    }
    case "D.1": {
      const s = trimEdges(raw).toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9 -]{1,29}$/.test(s) || s.split(" ").length > 3 || /\d{3,}/.test(s)) return invalid("nom de marque attendu");
      return valid(s, isKnownMake(s) ? [] : ["marque_inconnue"]);
    }
    case "D.2": {
      const s = raw.toUpperCase();
      if (!/^[A-Z0-9*/. -]{1,25}$/.test(s)) return invalid("lettres, chiffres et / - * . uniquement, 25 caractères au plus");
      return valid(s, /[O0I1]/.test(s) ? ["caractere_ambigu"] : []);
    }
    case "D.2.1": {
      const s = raw.toUpperCase().replace(/\s/g, "");
      if (!/^[A-Z0-9]{10,15}$/.test(s)) return invalid("10 à 15 lettres et chiffres attendus");
      const flags: FieldFlag[] = [];
      if (/[O0I1]/.test(s)) flags.push("caractere_ambigu");
      if (s.length !== 12 && s.length !== 15) flags.push("valeur_inhabituelle");
      return valid(s, flags);
    }
    case "D.3": {
      const s = trimEdges(raw).toUpperCase();
      if (!/^[\p{L}\p{N}][\p{L}\p{N} .+'-]{0,39}$/u.test(s) || s.split(" ").length > 5) return invalid("dénomination de 40 caractères au plus attendue");
      return valid(s);
    }
    case "E": {
      const s = raw.toUpperCase().replace(/\s/g, "");
      const problem = vinProblem(s);
      return problem ? invalid(problem) : valid(s);
    }
    case "P.1":
      return integer(raw, /^\d{2,5}$/, 40, 10_000, 8000);
    case "P.2":
      return integer(raw.replace(/[.,]0{1,2}$/, ""), /^\d{1,4}$/, 1, 2000, 600);
    case "P.3": {
      const s = raw.toUpperCase().replace(/\s/g, "");
      // Deux lettres ; seule exception chiffrée connue : H2 (hydrogène).
      if (!/^[A-Z]{2}$/.test(s) && s !== "H2") return invalid("code d'énergie à deux lettres attendu (GO, ES, EL…)");
      return valid(s, mapFuel(s) ? [] : ["valeur_inhabituelle"]);
    }
    case "P.6":
      return integer(raw, /^\d{1,3}$/, 1, 200, 60);
  }
}

function integer(raw: string, shape: RegExp, min: number, max: number, unusualAbove: number): Validation {
  const s = raw.replace(/\s/g, "");
  if (!shape.test(s)) return invalid("nombre entier attendu");
  const n = Number(s);
  if (n < min || n > max) return invalid(`valeur hors limites (${min} à ${max})`);
  return valid(String(n), n > unusualAbove ? ["valeur_inhabituelle"] : []);
}

/** Rubriques dont la lecture rejetée peut être montrée : des identifiants et des nombres, jamais du texte libre. */
const SHOW_REJECTED = new Set<CarteGriseField>(["A", "B", "D.2.1", "E", "P.1", "P.2", "P.3", "P.6"]);

export function extractCarteGrise(words: OcrWord[], now = new Date()): CarteGriseExtraction {
  const { segments: segs, all } = segments(words);
  const fields: Partial<Record<CarteGriseField, ExtractedField>> = {};
  const rejected: Partial<Record<CarteGriseField, RejectedReading>> = {};

  // Mots de la zone du titulaire : ils ne doivent se retrouver dans aucune valeur. Les marques sont
  // exclues de cette liste, car le titulaire d'un véhicule en location est souvent « PEUGEOT FINANCE », etc.
  const ownerWords = new Set(segs.filter(isOwnerSegment).flatMap((s) => s.words));
  const ownerTokens = new Set(
    [...ownerWords].flatMap((w) => w.text.toUpperCase().split(/[^\p{L}]+/u)).filter((t) => t.length >= 3 && !MAKES.has(t)),
  );
  const mentionsOwner = (value: string) => value.split(/[^\p{L}]+/u).some((t) => ownerTokens.has(t));

  for (const seg of segs) {
    // Zone C (titulaire), codes illisibles et rubriques non retenues : jamais lus.
    if (!KEPT.has(seg.code) || seg.words.length === 0) continue;
    const key = seg.code as CarteGriseField;
    if (fields[key]) continue;
    const raw = seg.words.map((w) => w.text).join(" ");
    const v = validateRubrique(key, raw, now);
    if (v.ok && !mentionsOwner(v.value)) {
      const flags = [...v.flags];
      if (!seg.exact) flags.push("code_approximatif");
      fields[key] = { value: v.value, confidence: Math.round(Math.min(...seg.words.map((w) => w.confidence))), flags };
      delete rejected[key];
    } else if (!rejected[key]) {
      rejected[key] = { raw: v.ok || !SHOW_REJECTED.has(key) ? "" : raw.slice(0, 28), reason: v.ok ? "lecture écartée" : v.error };
    }
  }

  // Formes reconnaissables sans leur code : VIN de 17 caractères valide et plaque AA-123-AA.
  // Les mots de la zone du titulaire ne sont jamais candidats.
  const candidates = all.filter((w) => !ownerWords.has(w));
  if (!fields.E) {
    const w = candidates.find((c) => vinProblem(c.text) === null);
    if (w) fields.E = { value: w.text.toUpperCase(), confidence: Math.round(w.confidence), flags: ["hors_rubrique"] };
  }
  if (!fields.A) {
    const w = candidates.find((c) => /^[A-Z]{2}-\d{3}-[A-Z]{2}$/.test(c.text) && parseFrenchPlate(c.text));
    if (w) fields.A = { value: w.text, confidence: Math.round(w.confidence), flags: ["hors_rubrique"] };
  }
  for (const k of ["A", "E"] as const) if (fields[k]) delete rejected[k];

  // Cohérence entre le VIN et la marque : signalée sur les deux, jamais corrigée.
  if (fields.E && fields["D.1"] && vinContradictsMake(fields.E.value, fields["D.1"].value)) {
    fields.E.flags.push("incoherence_vin_marque");
    fields["D.1"].flags.push("incoherence_vin_marque");
  }

  const missing = CARTE_GRISE_FIELDS.filter((k) => !fields[k]);
  return { fields, rejected, missing, score: CARTE_GRISE_FIELDS.length - missing.length };
}

/** Correspondance rubrique → champ du formulaire véhicule. */
export function carteGriseToForm(fields: Partial<Record<CarteGriseField, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  const fuelType: FuelType | null = fields["P.3"] ? mapFuel(fields["P.3"]) : null;
  if (fields.A) out.plate = fields.A;
  if (fields.B) {
    const [d, m, y] = fields.B.split("/");
    if (d && m && y) {
      out.firstRegistrationDate = `${y}-${m}-${d}`;
      out.year = y;
    }
  }
  if (fields["D.1"]) out.make = makeCase(fields["D.1"]);
  if (fields["D.2"]) out.tvv = fields["D.2"];
  if (fields["D.2.1"]) out.cnit = fields["D.2.1"];
  if (fields["D.3"]) out.model = fields["D.3"];
  if (fields.E) out.vin = fields.E;
  if (fields["P.1"]) out.displacementCc = fields["P.1"];
  if (fields["P.2"]) out.powerKw = fields["P.2"];
  if (fuelType) out.fuel = fuelType;
  if (fields["P.6"]) out.fiscalPower = fields["P.6"];
  return out;
}

/** « PEUGEOT » → « Peugeot », « LAND ROVER » → « Land Rover » ; les sigles courts (BMW, DS, MG) restent en capitales. */
function makeCase(s: string): string {
  if (s.length <= 3) return s;
  return s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}
