import { describe, expect, it } from "vitest";
import { measureCsv, measureRows, outcome } from "@/lib/carte-grise-mesure";
import { buildReport } from "../../scripts/rapport-precision-lib.mjs";

const scan = { orientation: 0, durationMs: 1500, width: 2000, height: 1250 };
const empty = { A: "", B: "", "D.1": "", "D.2": "", "D.2.1": "", "D.3": "", E: "", "P.1": "", "P.2": "", "P.3": "", "P.6": "" };

describe("relevé de précision", () => {
  it("classe chaque rubrique sans garder aucune valeur", () => {
    expect([outcome("AB-123-CD", "AB-123-CD"), outcome("AB-123-CD", "AB-123-CE"), outcome("", "96"), outcome("", ""), outcome("12", "")]).toEqual(["exact", "faux", "manque", "vide", "faux"]);
    const rows = measureRows(
      1,
      { A: { value: "AB-123-CD", confidence: 93, flags: [] }, "D.2": { value: "BHOFB", confidence: 90, flags: ["caractere_ambigu"] } },
      { E: { raw: "VF3LBYHZPMSOOOOO1", reason: "contient I, O ou Q" } },
      { ...empty, A: "AB-123-CD", "D.2": "BH0FB", E: "VF3LBYHZPMS000001" },
      scan,
    );
    const csv = measureCsv(rows);
    for (const secret of ["AB-123-CD", "BHOFB", "BH0FB", "VF3LBYHZPMS", "OOOOO"]) expect(csv).not.toContain(secret);
    expect(csv.split("\n")[0]).toBe("carte;rubrique;resultat;lecture;confiance;reserves;orientation;duree_ms;largeur;hauteur");
    expect(csv).toContain("1;A;exact;nette;93;;0;1500;2000;1250");
    expect(csv).toContain("1;D.2;faux;incertaine;90;caractere_ambigu;");
    expect(csv).toContain("1;E;manque;rejetee;;;");
    expect(csv).toContain("1;P.1;vide;non_lu;");
  });

  it("le rapport agrège plusieurs relevés et isole les faux en lecture nette", () => {
    const a = measureCsv(measureRows(1, { A: { value: "AB-123-CD", confidence: 93, flags: [] }, "P.2": { value: "96", confidence: 95, flags: [] } }, {}, { ...empty, A: "AB-123-CD", "P.2": "98", E: "VF3LBYHZPMS000001" }, scan));
    const b = measureCsv(measureRows(1, { A: { value: "EF-456-GH", confidence: 91, flags: [] } }, {}, { ...empty, A: "EF-456-GH" }, { ...scan, durationMs: 2500 }));
    const r = buildReport([a, b]);
    expect(r.cards).toBe(2);
    expect(r.total).toMatchObject({ exact: 2, faux: 1, manque: 1, presentes: 4, fauxNette: 1 });
    expect(r.perField.A).toMatchObject({ exact: 2, presentes: 2 });
    expect(r.markdown).toContain("| **Faux en « lecture nette »** (doit être 0) | **1** sur 3 lectures nettes |");
    expect(r.markdown).toContain("| A Immatriculation | 2 | 2 | 0 | 0 | 100,0 % | 0 |");
    expect(r.markdown).toContain("Cartes lues sans aucune correction | 1 / 2");
  });
});
