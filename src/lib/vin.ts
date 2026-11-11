/**
 * Validation d'un numéro d'identification du véhicule (VIN, ISO 3779).
 * Aucune correction n'est faite ici : un VIN est valide ou il ne l'est pas.
 *
 * - 17 caractères, lettres et chiffres, sans I, O ni Q ;
 * - clé de contrôle (9e caractère) vérifiée seulement là où elle est
 *   obligatoire : véhicules construits pour l'Amérique du Nord (premier
 *   caractère de 1 à 5). En Europe elle est facultative et souvent absente,
 *   la vérifier rejetterait des VIN corrects.
 */
const VIN_17 = /^[A-HJ-NPR-Z0-9]{17}$/;

const TRANSLITERATION: Record<string, number> = { A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8, J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9, S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9 };
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

export function vinCheckDigitValid(vin: string): boolean {
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const c = vin[i];
    const v = c >= "0" && c <= "9" ? Number(c) : TRANSLITERATION[c];
    if (v === undefined) return false;
    sum += v * WEIGHTS[i];
  }
  const r = sum % 11;
  return vin[8] === (r === 10 ? "X" : String(r));
}

/** Message d'erreur en français, ou null si le VIN de 17 caractères est valide. */
export function vinProblem(raw: string): string | null {
  const v = raw.toUpperCase().replace(/\s/g, "");
  if (v.length !== 17) return `17 caractères attendus, ${v.length} lu${v.length > 1 ? "s" : ""}`;
  if (/[IOQ]/.test(v)) return "contient I, O ou Q, qui n'existent pas dans un VIN";
  if (!VIN_17.test(v)) return "caractère non autorisé";
  if (!/[A-Z]/.test(v) || !/\d/.test(v)) return "un VIN mêle lettres et chiffres";
  if (/^[1-5]/.test(v) && !vinCheckDigitValid(v)) return "clé de contrôle (9e caractère) incorrecte";
  return null;
}

/**
 * Préfixes constructeur (WMI, trois premiers caractères) courants en France.
 * Sert uniquement à signaler une incohérence entre le VIN et la marque lue :
 * jamais à corriger l'un par l'autre (des usines sont partagées entre marques).
 */
const WMI: Record<string, string> = {
  VF1: "RENAULT", VF2: "RENAULT", VF6: "RENAULT", VF3: "PEUGEOT", VR3: "PEUGEOT", VF7: "CITROEN", VR7: "CITROEN", VR1: "DS", UU1: "DACIA",
  VNK: "TOYOTA", SB1: "TOYOTA", JTD: "TOYOTA", JTE: "TOYOTA", JTH: "LEXUS", VSS: "SEAT", VSK: "NISSAN", SJN: "NISSAN", JN1: "NISSAN",
  WVW: "VOLKSWAGEN", WV1: "VOLKSWAGEN", WV2: "VOLKSWAGEN", WVG: "VOLKSWAGEN", WAU: "AUDI", WUA: "AUDI", TRU: "AUDI",
  WBA: "BMW", WBS: "BMW", WBY: "BMW", WMW: "MINI", WDB: "MERCEDES", WDD: "MERCEDES", WDC: "MERCEDES", WDF: "MERCEDES", W1K: "MERCEDES", W1N: "MERCEDES",
  WME: "SMART", WP0: "PORSCHE", WP1: "PORSCHE", W0L: "OPEL", W0V: "OPEL", WF0: "FORD", VS6: "FORD", ZFA: "FIAT", ZAR: "ALFA ROMEO", ZLA: "LANCIA",
  ZFF: "FERRARI", ZAM: "MASERATI", ZCF: "IVECO", TMB: "SKODA", TMA: "HYUNDAI", KMH: "HYUNDAI", NLH: "HYUNDAI", KNA: "KIA", KND: "KIA", U5Y: "KIA",
  YV1: "VOLVO", YV4: "VOLVO", SAL: "LAND ROVER", SAJ: "JAGUAR", JMZ: "MAZDA", JHM: "HONDA", SHH: "HONDA", JSA: "SUZUKI", TSM: "SUZUKI",
  JF1: "SUBARU", JMB: "MITSUBISHI", "5YJ": "TESLA", "7SA": "TESLA", LRW: "TESLA", XP7: "TESLA",
};

/** Marque attendue d'après le VIN, si son préfixe est connu. */
export function makeFromVin(vin: string): string | null {
  return WMI[vin.toUpperCase().slice(0, 3)] ?? null;
}

/** Vrai si le VIN et la marque se contredisent (préfixe connu, marque différente). */
export function vinContradictsMake(vin: string, make: string): boolean {
  const expected = makeFromVin(vin);
  if (!expected) return false;
  const m = make.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z ]/g, " ").replace(/\s+/g, " ").trim();
  return !(m === expected || m.startsWith(`${expected} `) || expected.startsWith(`${m} `));
}
