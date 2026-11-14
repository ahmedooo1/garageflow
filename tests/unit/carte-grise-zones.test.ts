import { describe, expect, it } from "vitest";
import { codeCandidates, isolate, locateCodes, ownerRegions, skewAngle, unreadCandidates, type Box, type LayoutWord } from "@/lib/carte-grise-zones";

/*
 * Carte fictive décrite par sa seule géométrie, comme la voit l'étape de
 * localisation : des boîtes et un nombre de caractères, aucun texte.
 * Hauteur de ligne 30 ; largeur d'un caractère 16.
 */
const H = 30;
const CW = 16;
const SIZE = { width: 1400, height: 700 };
const COLUMN_2 = 720;
type Placed = LayoutWord & { text: string };

/** Une ligne : mots séparés par un espace normal ; « | » marque un saut de colonne. */
function line(y: number, x: number, text: string): Placed[] {
  const out: Placed[] = [];
  for (const part of text.split(" ")) {
    if (part === "|") {
      // Les codes d'une carte sont imprimés en colonnes : la seconde commence toujours au même endroit.
      x = COLUMN_2;
      continue;
    }
    out.push({ text: part, symbols: part.length, bbox: { x0: x, y0: y, x1: x + part.length * CW, y1: y + H } });
    x += part.length * CW + 12;
  }
  return out;
}

const CARD: Placed[] = [
  ...line(100, 50, "A AB-123-CD | D.1 PEUGEOT"),
  ...line(150, 50, "B 12/03/2021 | D.2 LBYHZ"),
  ...line(200, 50, "C.1 DUPONT MARIE | D.3 308 SW"),
  ...line(250, 50, "C.3 12 RUE DES LILAS | E VF3LBYHZPMS000001"),
  ...line(300, 110, "RESIDENCE LES TILLEULS"),
  ...line(350, 110, "76000 ROUEN"),
  ...line(400, 50, "C.4.1 1 | P.2 96"),
  ...line(450, 50, "J.1 VP | P.3 GO"),
];
const OWNER = ["DUPONT", "MARIE", "12", "RUE", "DES", "LILAS", "RESIDENCE", "LES", "TILLEULS", "76000", "ROUEN"];
const TECHNICAL = ["A", "AB-123-CD", "D.1", "PEUGEOT", "B", "12/03/2021", "D.2", "LBYHZ", "D.3", "308", "SW", "E", "VF3LBYHZPMS000001", "P.2", "96", "J.1", "VP", "P.3", "GO"];

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const inside = (inner: Box, outer: Box) => inner.x0 >= outer.x0 && inner.x1 <= outer.x1 && inner.y0 >= outer.y0 && inner.y1 <= outer.y1;
const textOf = (w: LayoutWord) => (w as Placed).text;
/** Simule l'étape 2 : lecture des seuls candidats. */
const readCandidates = (card: Placed[]) => codeCandidates(card).map((w) => ({ text: textOf(w), bbox: w.bbox }));
const regionsOf = (card: Placed[], codes = locateCodes(readCandidates(card))) => ownerRegions(card, codes, SIZE);
const covered = (card: Placed[], regions: Box[]) => card.filter((w) => regions.some((r) => inside(w.bbox, r))).map((w) => w.text);
const touched = (card: Placed[], regions: Box[]) => card.filter((w) => regions.some((r) => overlaps(w.bbox, r))).map((w) => w.text);

describe("masquage physique de la zone du titulaire", () => {
  it("étape 1 : les candidats sont les débuts de ligne et de colonne, jamais une valeur après un code", () => {
    expect(codeCandidates(CARD).map(textOf)).toEqual(["A", "D.1", "B", "D.2", "C.1", "D.3", "C.3", "E", "C.4.1", "P.2", "J.1", "P.3"]);
  });

  it("étape 2 : aucun nom ni mot d'adresse placé après un code n'est soumis à la lecture des codes", () => {
    const read = codeCandidates(CARD).map(textOf);
    // Y compris le code postal en tête d'une ligne de suite : il n'est aligné avec aucune colonne de codes.
    for (const owner of OWNER) expect(read).not.toContain(owner);
  });

  it("limite documentée : trois lignes de suite commençant par un mot court sont lues à l'étape 2, puis écartées", () => {
    const card = [...CARD.filter((w) => w.bbox.y0 < 300 || w.bbox.y0 >= 400), ...line(300, 110, "BAT B"), ...line(325, 110, "ESC 2"), ...line(350, 110, "76000 ROUEN")];
    const read = codeCandidates(card).map(textOf);
    expect(read).toEqual(expect.arrayContaining(["BAT", "ESC", "76000"]));
    for (const never of ["DUPONT", "MARIE", "RUE", "LILAS", "ROUEN", "B", "2"].filter((w) => w !== "B")) expect(read, never).not.toContain(never);
    expect(locateCodes(readCandidates(card)).map((c) => c.code)).not.toEqual(expect.arrayContaining(["BAT", "ESC", "76000"]));
    // Et ces lignes sont recouvertes quand même avant la lecture finale.
    expect(covered(card, regionsOf(card))).toEqual(expect.arrayContaining(["BAT", "ESC", "76000", "ROUEN"]));
  });

  it("les rubriques C sont reconnues comme celles du titulaire", () => {
    const codes = locateCodes([..."A B C.1 C.3 C.4.1 D.1 E P.2".split(" ").map((text, i) => ({ text, bbox: { x0: 0, y0: i * 40, x1: 30, y1: i * 40 + 30 } }))]);
    expect(codes.filter((c) => c.owner).map((c) => c.code)).toEqual(["C.1", "C.3", "C.4.1"]);
    expect(codes.filter((c) => c.kept).map((c) => c.code)).toEqual(["A", "B", "D.1", "E", "P.2"]);
  });

  it("étape 3 : tout le titulaire est recouvert, lignes de suite de l'adresse comprises", () => {
    const regions = regionsOf(CARD);
    expect(covered(CARD, regions).sort()).toEqual([...OWNER, "1"].sort());
  });

  it("aucune rubrique technique n'est touchée par le masque", () => {
    const hit = touched(CARD, regionsOf(CARD));
    for (const t of TECHNICAL) expect(hit, t).not.toContain(t);
    // Le code du titulaire reste visible : l'analyse s'en sert pour écarter sa ligne.
    for (const code of ["C.1", "C.3", "C.4.1"]) expect(covered(CARD, regionsOf(CARD)), code).not.toContain(code);
  });

  it("la zone s'arrête à la première ligne qui commence par un code, même non lu comme tel", () => {
    // « K » n'est pas reconnu à l'étape 2 (lettre isolée illisible) : sa valeur, sous l'adresse, est recouverte ; la suivante ne l'est pas.
    const card = [...line(50, 50, "C.1 DURAND PAUL"), ...line(100, 50, "C.3 4 AVENUE DU PORT"), ...line(150, 110, "76600 LE HAVRE"), ...line(200, 50, "K e2*2007/46*0534*12"), ...line(250, 50, "F.1 1860")];
    const codes = locateCodes(readCandidates(card).filter((w) => w.text !== "K"));
    const hidden = covered(card, ownerRegions(card, codes, SIZE));
    expect(hidden).toEqual(expect.arrayContaining(["4", "AVENUE", "DU", "PORT", "76600", "LE", "HAVRE"]));
    expect(hidden).not.toContain("1860");
    expect(hidden).not.toContain("F.1");
  });

  it("colonnes décalées en hauteur : les lignes de droite, intercalées, n'interrompent pas la zone du titulaire", () => {
    // Comme sur les spécimens : la colonne de droite est décalée d'une demi-ligne par rapport à celle du titulaire.
    const left = [...line(100, 50, "C.1 BERNARD LUCIE"), ...line(150, 50, "C.3 18 CHEMIN DU VERGER"), ...line(200, 110, "RESIDENCE DES EXEMPLES"), ...line(250, 110, "76130 MONT SAINT AIGNAN"), ...line(300, 50, "C.4.1 1")];
    const right = [...line(80, COLUMN_2, "D.1 RENAULT"), ...line(130, COLUMN_2, "D.2 CR4J7F"), ...line(180, COLUMN_2, "D.3 CLIO"), ...line(230, COLUMN_2, "E VF1CR4J7F36000004"), ...line(280, COLUMN_2, "P.2 63")];
    const card = [...left, ...right];
    const regions = regionsOf(card);
    expect(covered(card, regions).sort()).toEqual(["BERNARD", "LUCIE", "18", "CHEMIN", "DU", "VERGER", "RESIDENCE", "DES", "EXEMPLES", "76130", "MONT", "SAINT", "AIGNAN", "1"].sort());
    expect(touched(card, regions).filter((t) => right.some((w) => w.text === t))).toEqual([]);
  });

  it("trois lignes de suite au plus : le masque ne descend pas le long de la carte", () => {
    const card = [...line(100, 50, "C.3 1 RUE A"), ...line(150, 110, "LIGNE DEUX"), ...line(200, 110, "LIGNE TROIS"), ...line(250, 110, "LIGNE QUATRE"), ...line(300, 110, "LIGNE CINQ")];
    const hidden = covered(card, ownerRegions(card, locateCodes([{ text: "C.3", bbox: card[0].bbox }]), SIZE));
    expect(hidden).toEqual(expect.arrayContaining(["DEUX", "TROIS", "QUATRE"]));
    expect(hidden).not.toContain("CINQ");
  });

  it("une ligne trop éloignée n'est pas une ligne de suite", () => {
    const card = [...line(100, 50, "C.1 DUPONT MARIE"), ...line(300, 110, "AB-123-CD")];
    expect(covered(card, ownerRegions(card, locateCodes([{ text: "C.1", bbox: card[0].bbox }]), SIZE))).toEqual(["DUPONT", "MARIE"]);
  });

  it("valeur du titulaire non localisée (photo floue) : sa place est recouverte quand même, sans mordre sur la colonne voisine", () => {
    const card = [...line(100, 50, "C.1 | D.1 PEUGEOT")];
    const regions = ownerRegions(card, locateCodes([{ text: "C.1", bbox: card[0].bbox }, { text: "D.1", bbox: card[1].bbox }]), SIZE);
    expect(regions).toHaveLength(1);
    expect(regions[0].x0).toBeGreaterThan(card[0].bbox.x1);
    expect(touched(card, regions)).toEqual([]);
  });

  it("code C.1 illisible au-dessus de C.3 lisible : sa ligne est recouverte aussi, de proche en proche", () => {
    // Étape 2 simulée : « C.1 » et « C.4.1 » mal lus (« c1i », « (CA »), « C.3 » bien lu.
    const misread: Record<string, string> = { "C.1": "c1i", "C.4.1": "(CA" };
    const read = codeCandidates(CARD).map((w) => ({ text: misread[textOf(w)] ?? textOf(w), bbox: w.bbox }));
    const codes = locateCodes(read);
    expect(codes.filter((c) => c.owner).map((c) => c.code)).toEqual(["C.3"]);
    const regions = ownerRegions(CARD, codes, SIZE, unreadCandidates(read));
    expect(covered(CARD, regions)).toEqual(expect.arrayContaining(["DUPONT", "MARIE", "12", "RUE", "LILAS", "76000", "ROUEN", "1"]));
    // Sans la règle de voisinage, la ligne C.1 resterait visible.
    expect(covered(CARD, ownerRegions(CARD, codes, SIZE))).not.toContain("DUPONT");
    // Les rubriques techniques restent intactes, et un code technique illisible ailleurs n'est pas rattaché.
    for (const t of TECHNICAL) expect(touched(CARD, regions), t).not.toContain(t);
  });

  it("un code technique illisible, loin de toute rubrique du titulaire, n'est pas recouvert", () => {
    const read = codeCandidates(CARD).map((w) => ({ text: textOf(w) === "D.1" ? "Di" : textOf(w), bbox: w.bbox }));
    const regions = ownerRegions(CARD, locateCodes(read), SIZE, unreadCandidates(read));
    expect(touched(CARD, regions)).not.toContain("PEUGEOT");
  });

  it("un code reste candidat même si ses voisins immédiats n'ont pas été localisés", () => {
    // A et B absents de la localisation (photo inclinée) : C.1 n'a de voisins alignés qu'au-dessous, et loin.
    const card = [...line(100, 50, "C.1 BERNARD LUCIE"), ...line(150, 50, "C.3 18 RUE"), ...line(600, 50, "J.1 VP"), ...line(650, 50, "F.1 1585")];
    expect(codeCandidates(card).map(textOf)).toEqual(["C.1", "C.3", "J.1", "F.1"]);
  });

  it("un candidat isolé, aligné avec aucune colonne de codes, n'est pas lu", () => {
    const card = [...line(100, 50, "A AB-123-CD"), ...line(150, 50, "B 12/03/2021"), ...line(200, 50, "C.1 DUPONT MARIE"), ...line(250, 300, "NOTE")];
    expect(codeCandidates(card).map(textOf)).toEqual(["A", "B", "C.1"]);
  });

  it("aucune rubrique du titulaire localisée : aucun masque", () => {
    expect(ownerRegions(CARD, locateCodes(readCandidates(CARD)).filter((c) => !c.owner), SIZE)).toEqual([]);
    expect(codeCandidates([])).toEqual([]);
  });
});

describe("découpe d'un candidat", () => {
  it("garde une marge, sans jamais mordre sur le mot voisin", () => {
    const [code, value] = line(100, 50, "C.1 DUPONT");
    const box = isolate(code, [code, value], SIZE);
    expect(box.x0).toBeLessThan(code.bbox.x0);
    expect(box.y0).toBeLessThan(code.bbox.y0);
    expect(box.x1).toBeLessThanOrEqual(value.bbox.x0);
    expect(overlaps(box, value.bbox)).toBe(false);
  });
});

describe("inclinaison de la photo", () => {
  const baseline = (degrees: number, length = 400): Box => ({ x0: 0, y0: 0, x1: length * Math.cos((degrees * Math.PI) / 180), y1: length * Math.sin((degrees * Math.PI) / 180) });

  it("médiane des lignes assez longues", () => {
    expect(skewAngle([baseline(3.8), baseline(4), baseline(4.2), baseline(4.1), baseline(30)])).toBeCloseTo(4.1, 1);
    expect(skewAngle([baseline(-2), baseline(-2.2), baseline(-1.9)])).toBeCloseTo(-2, 1);
  });

  it("pas d'estimation : trop peu de lignes, lignes trop courtes, ou texte qui n'est pas horizontal", () => {
    expect(skewAngle([baseline(4), baseline(4)])).toBe(0);
    expect(skewAngle([baseline(4, 20), baseline(4, 30), baseline(4, 25)])).toBe(0);
    expect(skewAngle([baseline(90), baseline(89), baseline(91)])).toBe(0);
  });
});
