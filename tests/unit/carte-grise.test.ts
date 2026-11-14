import { describe, expect, it } from "vitest";
import { carteGriseToForm, extractCarteGrise, normalizeCode, readingLevel, validateRubrique, type CarteGriseField, type OcrWord } from "@/lib/carte-grise";
import { makeFromVin, vinCheckDigitValid, vinContradictsMake, vinProblem } from "@/lib/vin";

const NOW = new Date("2026-11-05");

/** Construit des mots positionnés : une ligne par tableau, colonnes à x donné. */
function page(rows: [number, string][][], conf = 92): OcrWord[] {
  const words: OcrWord[] = [];
  rows.forEach((row, i) => {
    const y = 100 + i * 46;
    for (const [x, text] of row) {
      let cx = x;
      for (const t of text.split(" ")) {
        words.push({ text: t, confidence: conf, bbox: { x0: cx, y0: y, x1: cx + t.length * 15, y1: y + 28 } });
        cx += t.length * 15 + 10;
      }
    }
  });
  return words;
}

const FULL = page([
  [[50, "A"], [160, "AB-123-CD"], [830, "D.1"], [950, "PEUGEOT"]],
  [[50, "B"], [160, "12/03/2021"], [830, "D.2"], [950, "MLBYHZR"]],
  [[50, "C.1"], [180, "MARTIN JEANNE"], [830, "D.2.1"], [950, "M32PGTVP4425678"]],
  [[50, "C.3"], [180, "12 RUE DES ESSAIS 76000 ROUEN"], [830, "D.3"], [950, "308"]],
  [[50, "I"], [160, "05/06/2023"], [830, "E"], [950, "VF3LBYHZPMS234567"]],
  [[50, "K"], [160, "e2*2007/46*0534*12"], [830, "P.1"], [950, "1499"]],
  [[50, "F.1"], [160, "1860"], [830, "P.2"], [950, "96"]],
  [[830, "P.3"], [950, "GO"]],
  [[830, "P.6"], [950, "7"]],
]);

const values = (r: ReturnType<typeof extractCarteGrise>) => Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, v.value]));
const check = (k: CarteGriseField, v: string) => validateRubrique(k, v, NOW);

describe("codes de rubrique", () => {
  it("tolère les lectures approximatives", () => {
    expect(["D1", "D.1", "D,1", "D:1", "d.1"].map(normalizeCode)).toEqual(["D.1", "D.1", "D.1", "D.1", "D.1"]);
    expect(["pD.1", "|P.2", "(D.3"].map(normalizeCode)).toEqual(["D.1", "P.2", "D.3"]);
    expect(["D21", "D.21", "D.2.1", "P2", "P.6", "c.41", "C.4.1", "c1"].map(normalizeCode)).toEqual(["D.2.1", "D.2.1", "D.2.1", "P.2", "P.6", "C.4.1", "C.4.1", "C.1"]);
    expect(["A", "E", "B", "Z", "AB", "308", "D.9", "PEUGEOT"].map(normalizeCode)).toEqual(["A", "E", "B", null, null, null, null, null]);
  });

  it("un code lu approximativement est accepté, avec une réserve", () => {
    const r = extractCarteGrise(page([[[50, "D1"], [160, "RENAULT"]], [[50, "P.6"], [160, "5"]]]), NOW);
    expect(r.fields["D.1"]).toMatchObject({ value: "RENAULT", flags: ["code_approximatif"] });
    expect(readingLevel(r.fields["D.1"])).toBe("a_controler");
    expect(readingLevel(r.fields["P.6"])).toBe("sans_alerte");
  });
});

describe("modèles qui ressemblent à un code de rubrique", () => {
  it("« D.3 C3 » est la Citroën C3, pas la rubrique C.3 du titulaire", () => {
    for (const model of ["C3", "C1", "C4", "C5", "X1", "Z4", "S1", "V7"]) {
      const r = extractCarteGrise(page([[[50, "D.3"], [160, model]]]), NOW);
      expect(r.fields["D.3"]?.value, model).toBe(model);
    }
    expect(extractCarteGrise(page([[[50, "D.3"], [160, "C4 PICASSO"]]]), NOW).fields["D.3"]?.value).toBe("C4 PICASSO");
  });

  it("une lettre seule dans une valeur n'ouvre pas de rubrique (« CLASSE A », « SERIE 1 »)", () => {
    const r = extractCarteGrise(page([[[50, "D.3"], [160, "CLASSE A"]], [[50, "D.1"], [160, "MERCEDES"]]]), NOW);
    expect(r.fields["D.3"]?.value).toBe("CLASSE A");
    expect(r.fields.A).toBeUndefined();
  });

  it("un vrai code écrit exactement ouvre toujours sa rubrique, même collé à la valeur précédente", () => {
    const r = extractCarteGrise(page([[[50, "D.3"], [120, "308"], [175, "C.3"], [240, "RUE DES ESSAIS"]]]), NOW);
    expect(r.fields["D.3"]?.value).toBe("308");
    expect(JSON.stringify(r)).not.toContain("ESSAIS");
  });
});

describe("extraction", () => {
  it("lit les onze rubriques d'une carte nette, malgré deux colonnes sur la même ligne", () => {
    const r = extractCarteGrise(FULL, NOW);
    expect(r.score).toBe(11);
    expect(values(r)).toEqual({
      A: "AB-123-CD", B: "12/03/2021", "D.1": "PEUGEOT", "D.2": "MLBYHZR", "D.2.1": "M32PGTVP4425678", "D.3": "308",
      E: "VF3LBYHZPMS234567", "P.1": "1499", "P.2": "96", "P.3": "GO", "P.6": "7",
    });
    expect(readingLevel(r.fields.A)).toBe("sans_alerte");
    expect(r.rejected).toEqual({});
  });

  it("le score retenu est celui du mot le moins bien lu, pas la moyenne", () => {
    const words = page([[[50, "D.3"], [160, "MODEL 3"]]]);
    words[2].confidence = 40;
    expect(extractCarteGrise(words, NOW).fields["D.3"]).toMatchObject({ value: "MODEL 3", confidence: 40 });
  });
});

describe("zone du titulaire", () => {
  it("n'extrait jamais la zone C : ni le nom, ni l'adresse", () => {
    const json = JSON.stringify(extractCarteGrise(FULL, NOW));
    for (const secret of ["MARTIN", "JEANNE", "RUE", "ESSAIS", "76000", "ROUEN"]) expect(json).not.toContain(secret);
  });

  it("code C illisible : ses mots ne sont rattachés à aucune rubrique, même proches d'une autre", () => {
    const words = page([
      [[50, "c1i"], [180, "MARTIN JEANNE"], [830, "D.1"], [950, "RENAULT"]],
      [[50, "A"], [160, "FG-456-HJ"]],
    ]);
    const r = extractCarteGrise(words, NOW);
    expect(r.fields["D.1"]?.value).toBe("RENAULT");
    expect(JSON.stringify(r)).not.toContain("MARTIN");
  });

  it("toute la ligne d'une rubrique C lui reste rattachée, quel que soit l'écart entre les mots", () => {
    const r = extractCarteGrise(page([[[50, "C.3"], [180, "12 RUE DES ESSAIS"], [700, "AB-123-CD"], [1000, "VF3LBYHZPMS234567"]]]), NOW);
    expect(r.fields).toEqual({});
  });

  it("une valeur qui reprend un mot du titulaire est écartée, sans être montrée", () => {
    // Code C.1 lu, mais le nom déborde sur la rubrique D.3 de la ligne suivante.
    const r = extractCarteGrise(page([[[50, "C.1"], [180, "MARTIN JEANNE"]], [[50, "D.3"], [160, "MARTIN 308"]]]), NOW);
    expect(r.fields["D.3"]).toBeUndefined();
    expect(r.rejected["D.3"]).toEqual({ raw: "", reason: "lecture écartée" });
  });

  it("titulaire société de financement : la marque du véhicule n'est pas écartée pour autant", () => {
    const r = extractCarteGrise(page([[[50, "C.1"], [180, "PEUGEOT FINANCE"]], [[50, "D.1"], [160, "PEUGEOT"]]]), NOW);
    expect(r.fields["D.1"]?.value).toBe("PEUGEOT");
    expect(JSON.stringify(r)).not.toContain("FINANCE");
  });

  it("le texte libre rejeté (marque, modèle, type) n'est jamais montré tel quel", () => {
    const r = extractCarteGrise(page([[[50, "D.1"], [160, "DUPONT/JEAN@"]]]), NOW);
    expect(r.rejected["D.1"]?.raw).toBe("");
  });
});

describe("aucune correction automatique", () => {
  it("un VIN lu avec O, I ou Q est rejeté et montré tel quel, jamais transformé", () => {
    const r = extractCarteGrise(page([[[50, "E"], [160, "VF3LBYHZPMSOOOOO1"]]]), NOW);
    expect(r.fields.E).toBeUndefined();
    expect(r.rejected.E).toEqual({ raw: "VF3LBYHZPMSOOOOO1", reason: "contient I, O ou Q, qui n'existent pas dans un VIN" });
  });

  it("date, nombres, énergie et plaque : la lecture fautive est rejetée, pas réparée", () => {
    const r = extractCarteGrise(
      page([[[50, "A"], [160, "AB-I23-CD"]], [[50, "B"], [160, "1O/03/2021"]], [[50, "P.1"], [160, "I499"]], [[50, "P.2"], [160, "9B"]], [[50, "P.3"], [160, "G0"]], [[50, "P.6"], [160, "S"]]]),
      NOW,
    );
    expect(r.fields).toEqual({});
    expect(Object.fromEntries(Object.entries(r.rejected).map(([k, v]) => [k, v.raw]))).toEqual({ A: "AB-I23-CD", B: "1O/03/2021", "P.1": "I499", "P.2": "9B", "P.3": "G0", "P.6": "S" });
  });

  it("seule la mise en forme est normalisée : casse, espaces, séparateurs de date, zéro décimal", () => {
    expect(check("A", " ab 123 cd ")).toMatchObject({ ok: true, value: "AB-123-CD" });
    expect(check("B", "12.03.2021")).toMatchObject({ ok: true, value: "12/03/2021" });
    expect(check("P.2", "96,00")).toMatchObject({ ok: true, value: "96" });
    expect(check("P.2", "88,5").ok).toBe(false);
    expect(check("E", "vf3lbyhz pms234567")).toMatchObject({ ok: true, value: "VF3LBYHZPMS234567" });
    expect(check("D.1", "|PEUGEOT.")).toMatchObject({ ok: true, value: "PEUGEOT" });
  });
});

describe("validation des rubriques", () => {
  it("refuse les valeurs incohérentes", () => {
    const bad: [CarteGriseField, string][] = [
      ["A", "AB-12-C"], ["B", "31/02/2020"], ["B", "01/01/2030"], ["D.1", "MARQUE1234"], ["D.2", "TYPE<script>"], ["D.2.1", "M10"],
      ["D.3", "x".repeat(41)], ["E", "VF3LBY"], ["E", "12345678901234567"], ["P.1", "12"], ["P.1", "99999"], ["P.2", "0"], ["P.3", "DIESEL"], ["P.6", "900"],
    ];
    for (const [k, v] of bad) expect(check(k, v).ok, `${k} ${v}`).toBe(false);
  });

  it("signale sans refuser : caractères ambigus, marque inconnue, valeurs inhabituelles", () => {
    expect(check("D.2", "BH0FB")).toMatchObject({ ok: true, flags: ["caractere_ambigu"] });
    expect(check("D.2", "MRE5FS/1")).toMatchObject({ ok: true, flags: ["caractere_ambigu"] });
    expect(check("D.2", "MLBYHZR")).toMatchObject({ ok: true, flags: [] });
    expect(check("D.2.1", "M32PGTVP44256")).toMatchObject({ ok: true, flags: ["valeur_inhabituelle"] });
    expect(check("D.1", "MARQUEX")).toMatchObject({ ok: true, flags: ["marque_inconnue"] });
    expect(check("P.2", "750")).toMatchObject({ ok: true, flags: ["valeur_inhabituelle"] });
    expect(check("P.6", "75")).toMatchObject({ ok: true, flags: ["valeur_inhabituelle"] });
    expect(check("P.3", "ZZ")).toMatchObject({ ok: true, flags: ["valeur_inhabituelle"] });
    expect(check("P.3", "EL")).toMatchObject({ ok: true, flags: [] });
  });
});

describe("VIN", () => {
  it("17 caractères sans I, O ni Q, lettres et chiffres mêlés", () => {
    expect(vinProblem("VF3LBYHZPMS234567")).toBeNull();
    expect(vinProblem("VF3LBYHZPMS23456")).toMatch(/17 caractères attendus, 16 lus/);
    expect(vinProblem("VF3LBYHZPMS2345678")).toMatch(/18 lus/);
    expect(vinProblem("VF3LBYHZPMS23456I")).toMatch(/I, O ou Q/);
    expect(vinProblem("VF3LBYHZPM-234567")).toMatch(/non autorisé/);
    expect(vinProblem("ABCDEFGHJKLMNPRST")).toMatch(/lettres et chiffres/);
  });

  it("clé de contrôle exigée là où elle est obligatoire (Amérique du Nord), pas en Europe", () => {
    expect(vinCheckDigitValid("1M8GDM9AXKP042788")).toBe(true);
    expect(vinProblem("1M8GDM9AXKP042788")).toBeNull();
    expect(vinProblem("1M8GDM9A2KP042788")).toMatch(/clé de contrôle/);
    expect(vinProblem("1M8GDM9AXKP042789")).toMatch(/clé de contrôle/); // un seul caractère faux est détecté
    expect(vinCheckDigitValid("VF3LBYHZPMS234567")).toBe(false);
    expect(vinProblem("VF3LBYHZPMS234567")).toBeNull();
  });

  it("incohérence entre le VIN et la marque : signalée sur les deux rubriques, jamais corrigée", () => {
    expect(makeFromVin("VF3LBYHZPMS234567")).toBe("PEUGEOT");
    expect(vinContradictsMake("VF3LBYHZPMS234567", "Peugeot")).toBe(false);
    expect(vinContradictsMake("WDD2130041A123456", "MERCEDES-BENZ")).toBe(false);
    expect(vinContradictsMake("VF7YCCMFC12345678", "Citroën")).toBe(false);
    expect(vinContradictsMake("ZZZ99999999999999", "PEUGEOT")).toBe(false); // préfixe inconnu : pas d'avis
    const r = extractCarteGrise(page([[[50, "D.1"], [160, "RENAULT"]], [[50, "E"], [160, "VF3LBYHZPMS234567"]]]), NOW);
    expect(r.fields.E).toMatchObject({ value: "VF3LBYHZPMS234567", flags: ["incoherence_vin_marque"] });
    expect(r.fields["D.1"]).toMatchObject({ value: "RENAULT", flags: ["incoherence_vin_marque"] });
  });

  it("VIN et plaque reconnus à leur forme quand leur code n'a pas été lu : toujours avec une réserve", () => {
    const r = extractCarteGrise(page([[[160, "AB-123-CD"]], [[950, "VF3LBYHZPMS234567"]]]), NOW);
    expect(r.fields.A).toMatchObject({ value: "AB-123-CD", flags: ["hors_rubrique"] });
    expect(r.fields.E).toMatchObject({ value: "VF3LBYHZPMS234567", flags: ["hors_rubrique"] });
    expect(readingLevel(r.fields.E)).toBe("a_controler");
  });
});

describe("cas dégradés", () => {
  it("rubriques masquées : absentes, jamais devinées", () => {
    const masked = FULL.filter((w) => w.text !== "VF3LBYHZPMS234567" && w.text !== "96");
    expect(extractCarteGrise(masked, NOW).missing).toEqual(["E", "P.2"]);
  });

  it("aucun texte : échec propre", () => {
    expect(extractCarteGrise([], NOW)).toMatchObject({ score: 0, fields: {}, rejected: {} });
  });
});

describe("report dans le formulaire", () => {
  it("convertit les rubriques en champs du véhicule", () => {
    expect(
      carteGriseToForm({ A: "AB-123-CD", B: "12/03/2021", "D.1": "LAND ROVER", "D.2": "MLBYHZR", "D.2.1": "M32PGTVP4425678", "D.3": "308", E: "VF3LBYHZPMS234567", "P.1": "1499", "P.2": "96", "P.3": "GO", "P.6": "7" }),
    ).toEqual({
      plate: "AB-123-CD", firstRegistrationDate: "2021-03-12", year: "2021", make: "Land Rover", tvv: "MLBYHZR", cnit: "M32PGTVP4425678",
      model: "308", vin: "VF3LBYHZPMS234567", displacementCc: "1499", powerKw: "96", fuel: "DIESEL", fiscalPower: "7",
    });
    expect(carteGriseToForm({ "D.1": "BMW", "P.3": "EH" })).toEqual({ make: "BMW", fuel: "HYBRID" });
    // Code d'énergie inconnu : le carburant n'est pas choisi à la place de l'utilisateur.
    expect(carteGriseToForm({ "P.3": "ZZ" })).toEqual({});
  });
});
