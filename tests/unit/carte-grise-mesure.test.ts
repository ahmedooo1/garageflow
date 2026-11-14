import { describe, expect, it } from "vitest";
import { imageKind, measureCsv, measureEnabled, measureRows, outcome, sanitizeRow, type MeasureContext, type MeasureRow } from "@/lib/carte-grise-mesure";
import { allowedErrors, buildReport, lowerBound, sampleToProve, upperBound } from "../../scripts/rapport-precision-lib.mjs";

const scan = { orientation: 0, durationMs: 1500, megapixels: 12.2, ownerZone: "masquee" as const };
const ctx: MeasureContext = { source: "photo", type: "jpeg", eclairage: "jour", etat: "bon", format: "actuel", titulaire_repris: "non" };
const empty = { A: "", B: "", "D.1": "", "D.2": "", "D.2.1": "", "D.3": "", E: "", "P.1": "", "P.2": "", "P.3": "", "P.6": "" };
const ok = (v: string) => ({ value: v, confidence: 93, flags: [] });

/** Relevé de n cartes où toutes les rubriques sont lues exactement, sauf `errors` (rubrique vers nombre de cartes fausses). */
function releve(n: number, errors: Record<string, number> = {}, context: Partial<MeasureContext> = {}, methode: MeasureRow["methode"] = "physique") {
  const card = { A: "AB-123-CD", B: "12/03/2021", "D.1": "PEUGEOT", "D.2": "LBYHZ", "D.2.1": "M10PGTVP0025671", "D.3": "308", E: "VF3LBYHZPMS000001", "P.1": "1499", "P.2": "96", "P.3": "GO", "P.6": "5" };
  const rows: MeasureRow[] = [];
  for (let i = 1; i <= n; i++) {
    const meta = Object.fromEntries(Object.entries(card).map(([k, v]) => [k, { value: (errors[k] ?? 0) >= i ? "X" : v, confidence: (errors[k] ?? 0) >= i ? 60 : 93, flags: [] }]));
    rows.push(...measureRows(i, methode, meta, {}, card, scan, { ...ctx, ...context }));
  }
  return measureCsv(rows);
}

describe("relevé de précision", () => {
  it("classe chaque rubrique sans garder aucune valeur", () => {
    expect([outcome("AB-123-CD", "AB-123-CD"), outcome("AB-123-CD", "AB-123-CE"), outcome("", "96"), outcome("", ""), outcome("12", "")]).toEqual(["exact", "faux", "manque", "vide", "faux"]);
    const rows = measureRows(
      1,
      "physique",
      { A: ok("AB-123-CD"), "D.2": { value: "BHOFB", confidence: 90, flags: ["caractere_ambigu"] } },
      { E: { raw: "VF3LBYHZPMSOOOOO1", reason: "contient I, O ou Q" } },
      { ...empty, A: "AB-123-CD", "D.2": "BH0FB", E: "VF3LBYHZPMS000001" },
      scan,
      ctx,
    );
    const csv = measureCsv(rows);
    for (const secret of ["AB-123-CD", "BHOFB", "BH0FB", "VF3LBYHZPMS", "OOOOO"]) expect(csv).not.toContain(secret);
    expect(csv.split("\n")[0]).toBe("carte;methode;rubrique;resultat;lecture;score_moteur;reserves;orientation;duree_ms;mpx;zone_titulaire;source;type;eclairage;etat;format;titulaire_repris");
    expect(csv).toContain("1;physique;A;exact;sans_alerte;93;;0;1500;12.2;masquee;photo;jpeg;jour;bon;actuel;non");
    expect(csv).toContain("1;physique;D.2;faux;a_controler;90;caractere_ambigu;");
    expect(csv).toContain("1;physique;E;manque;rejetee;;;");
    expect(csv).toContain("1;physique;P.1;vide;non_lu;");
  });

  it("le relevé ne contient ni date, ni heure, ni identifiant d'appareil ou d'opérateur", () => {
    const csv = releve(1);
    expect(csv).not.toMatch(/\d{4}-\d{2}-\d{2}|\d{2}:\d{2}|Mozilla|Android|iPhone/);
    expect(csv.split("\n")[0].split(";")).toHaveLength(17);
  });

  it("mode relevé : refusé sans l'accord du serveur", () => {
    expect(measureEnabled({ CARTE_GRISE_MESURE: "1" }, "1")).toBe(true);
    expect(measureEnabled({}, "1")).toBe(false);
    expect(measureEnabled({ CARTE_GRISE_MESURE: "0" }, "1")).toBe(false);
    expect(measureEnabled({ CARTE_GRISE_MESURE: "1" }, undefined)).toBe(false);
    expect(measureEnabled({ CARTE_GRISE_MESURE: "true" }, "1")).toBe(false);
  });

  it("une ligne altérée dans le stockage du navigateur est rejetée : ni texte libre, ni formule dans le CSV", () => {
    const [good] = measureRows(1, "physique", { A: ok("AB-123-CD") }, {}, { ...empty, A: "AB-123-CD" }, scan, ctx);
    expect(sanitizeRow(good)).toEqual(good);
    for (const bad of [
      { ...good, reserves: "=HYPERLINK(\"https://exemple.test\")" },
      { ...good, rubrique: "DUPONT" },
      { ...good, eclairage: "12 rue des Lilas" },
      { ...good, carte: "1;=cmd" },
      { ...good, score_moteur: 250 },
      { ...good, duree_ms: -1 },
      { ...good, titulaire_repris: "peut-être" },
      { ...good, zone_titulaire: "MARTIN JEANNE" },
      null,
      "texte",
    ]) {
      expect(sanitizeRow(bad)).toBeNull();
    }
    // Un champ en trop (par exemple une valeur lue) n'est jamais recopié.
    expect(sanitizeRow({ ...good, valeur: "AB-123-CD" })).not.toHaveProperty("valeur");
    expect(measureCsv([{ ...good, reserves: "=1+1" } as MeasureRow, good]).trim().split("\n")).toHaveLength(2);
  });

  it("type d'image : liste fermée", () => {
    expect([imageKind("image/jpeg"), imageKind("image/HEIC"), imageKind("image/heif"), imageKind("image/png"), imageKind("image/webp"), imageKind("image/x-adobe-dng"), imageKind("")]).toEqual(["jpeg", "heic", "heic", "png", "webp", "autre", "autre"]);
  });
});

describe("statistiques du rapport", () => {
  it("bornes exactes de Clopper-Pearson", () => {
    // 30 lectures parfaites : 0,05^(1/30).
    expect(lowerBound(30, 30)).toBeCloseTo(0.905, 3);
    expect(lowerBound(29, 30)).toBeCloseTo(0.851, 2);
    expect(lowerBound(0, 30)).toBe(0);
    // Zéro erreur sur 100 : « règle de trois ».
    expect(upperBound(0, 100)).toBeCloseTo(0.0295, 3);
    expect(upperBound(0, 30)).toBeCloseTo(0.095, 3);
    expect(upperBound(30, 30)).toBe(1);
  });

  it("taille d'échantillon et erreurs tolérées", () => {
    expect([sampleToProve(0.98), sampleToProve(0.95), sampleToProve(0.9)]).toEqual([149, 59, 29]);
    expect([allowedErrors(0.98, 30), allowedErrors(0.95, 30), allowedErrors(0.9, 30)]).toEqual([0, 1, 3]);
    expect(allowedErrors(0.98, 50)).toBe(1);
  });

  it("30 cartes parfaites : conforme, mais 98 % non démontré", () => {
    const r = buildReport([releve(30)]);
    expect(r.verdict).toBe("conforme");
    expect(r.perField.A.verdict).toBe("atteint, non démontré");
    expect(r.perField.B.verdict).toBe("démontré");
    expect(r.perField.E.verdict).toBe("atteint, non démontré");
    expect(r.markdown).toContain("**Verdict : CONFORME sur cet échantillon.**");
    expect(r.markdown).toContain("| A Immatriculation | 30 | 30 | 0 | 0 | 100,0 % | 90,5 % | 98 % | atteint, non démontré | 0 |");
    expect(r.markdown).toContain("149 lectures pour 98 %, 59 pour 95 % et 29 pour 90 %");
    expect(r.markdown).toContain("Zone du titulaire recouverte avant la lecture : **30 cartes sur 30** (100,0 %)");
  });

  it("une seule immatriculation fausse sur 30 : non conforme", () => {
    const r = buildReport([releve(30, { A: 1 })]);
    expect(r.verdict).toBe("non_conforme");
    expect(r.perField.A.verdict).toBe("non atteint");
    expect(r.blocking).toEqual(["objectif non atteint : A"]);
  });

  it("95 % : une erreur tolérée sur 30, pas deux ; 90 % : trois, pas quatre", () => {
    expect(buildReport([releve(30, { E: 1, "P.1": 3 })]).verdict).toBe("conforme");
    expect(buildReport([releve(30, { E: 2 })]).blocking).toEqual(["objectif non atteint : E"]);
    expect(buildReport([releve(30, { "P.1": 4 })]).blocking).toEqual(["objectif non atteint : P.1"]);
  });

  it("valeur fausse sans alerte, ou titulaire repris : non conforme quel que soit le reste", () => {
    const wrong = measureCsv(measureRows(1, "physique", { "P.2": { value: "96", confidence: 95, flags: [] } }, {}, { ...empty, "P.2": "98" }, scan, ctx));
    const r = buildReport([releve(30), wrong]);
    expect(r.total.fauxSansAlerte).toBe(1);
    expect(r.verdict).toBe("non_conforme");
    const owner = buildReport([releve(30, {}, { titulaire_repris: "oui" })]);
    expect(owner.titulaire).toBe(30);
    expect(owner.verdict).toBe("non_conforme");
  });

  it("moins de 30 cartes : aucun verdict", () => {
    const r = buildReport([releve(12)]);
    expect(r.verdict).toBe("insuffisant");
    expect(r.markdown).toContain("ÉCHANTILLON INSUFFISANT");
  });

  it("deux méthodes dans le relevé : jugement sur la méthode de l'application, comparaison à part", () => {
    const r = buildReport([releve(30) + releve(30, { A: 5 }, {}, "logique").split("\n").slice(1).join("\n")]);
    expect(r.methode).toBe("physique");
    expect(r.cards).toBe(30);
    expect(r.verdict).toBe("conforme");
    expect(r.markdown).toContain("## Comparaison des méthodes de lecture");
    expect(buildReport([releve(30) + releve(30, { A: 5 }, {}, "logique").split("\n").slice(1).join("\n")], { methode: "logique" }).verdict).toBe("non_conforme");
  });

  it("conditions de prise de vue et score du moteur : tableaux présents", () => {
    const r = buildReport([releve(30, { E: 1 }, { eclairage: "faible", format: "ancien" })]);
    expect(r.markdown).toContain("| Éclairage : faible | 30 |");
    expect(r.markdown).toContain("| Format : ancien | 30 |");
    expect(r.markdown).toContain("| 0 à 69 | 1 | 0 | 1 | 0,0 % |");
    expect(r.markdown).toContain("| 90 à 94 | 329 | 329 | 0 | 100,0 % |");
  });

  it("relevé d'un autre format : erreur claire", () => {
    expect(() => buildReport(["carte;rubrique;resultat\n1;A;exact\n"])).toThrow(/colonnes attendues/);
  });
});
