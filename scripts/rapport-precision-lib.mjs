/** Calcul du rapport de précision (sans accès au disque) : voir rapport-precision-carte-grise.mjs. */
const FIELDS = ["A", "B", "D.1", "D.2", "D.2.1", "D.3", "E", "P.1", "P.2", "P.3", "P.6"];
const LABELS = { A: "Immatriculation", B: "Date de 1re immatriculation", "D.1": "Marque", "D.2": "Type mine / TVV", "D.2.1": "CNIT", "D.3": "Dénomination commerciale", E: "VIN", "P.1": "Cylindrée", "P.2": "Puissance (kW)", "P.3": "Énergie", "P.6": "Puissance fiscale" };

export function parseReleve(text, source = 0) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const cols = header.split(";");
  return lines.filter(Boolean).map((line) => {
    const cells = line.split(";");
    const row = Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ""]));
    return { ...row, carte: `${source}-${row.carte}`, duree_ms: Number(row.duree_ms) };
  });
}

const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1).replace(".", ",")} %` : "sans objet");

function tally(rows) {
  const t = { exact: 0, faux: 0, manque: 0, vide: 0, fauxNette: 0, nette: 0 };
  for (const r of rows) {
    t[r.resultat]++;
    if (r.lecture === "nette") t.nette++;
    if (r.resultat === "faux" && r.lecture === "nette") t.fauxNette++;
  }
  return { ...t, presentes: t.exact + t.faux + t.manque };
}

export function buildReport(texts) {
  const rows = texts.flatMap((t, i) => parseReleve(t, i + 1));
  const cards = [...new Set(rows.map((r) => r.carte))];
  const total = tally(rows);
  const perField = Object.fromEntries(FIELDS.map((f) => [f, tally(rows.filter((r) => r.rubrique === f))]));
  const durations = cards.map((c) => rows.find((r) => r.carte === c).duree_ms).sort((a, b) => a - b);
  const complete = cards.filter((c) => rows.filter((r) => r.carte === c).every((r) => r.resultat === "exact" || r.resultat === "vide")).length;

  const md = [];
  md.push("# Précision de la lecture de carte grise", "");
  md.push(`Cartes relevées : **${cards.length}**. Rubriques présentes sur les cartes : ${total.presentes}.`, "");
  md.push("| Indicateur | Valeur |", "| --- | --- |");
  md.push(`| Rubriques lues exactement | ${total.exact} / ${total.presentes} (${pct(total.exact, total.presentes)}) |`);
  md.push(`| Rubriques lues autrement que sur la carte (faux) | ${total.faux} (${pct(total.faux, total.presentes)}) |`);
  md.push(`| Rubriques non lues (manque) | ${total.manque} (${pct(total.manque, total.presentes)}) |`);
  md.push(`| **Faux en « lecture nette »** (doit être 0) | **${total.fauxNette}** sur ${total.nette} lectures nettes |`);
  md.push(`| Cartes lues sans aucune correction | ${complete} / ${cards.length} |`);
  md.push(`| Durée de lecture (médiane, maximum) | ${durations[Math.floor(durations.length / 2)] ?? 0} ms, ${durations[durations.length - 1] ?? 0} ms |`, "");
  md.push("## Par rubrique", "");
  md.push("| Rubrique | Présente | Exact | Faux | Manque | Précision | Faux en lecture nette |", "| --- | --- | --- | --- | --- | --- | --- |");
  for (const f of FIELDS) {
    const t = perField[f];
    md.push(`| ${f} ${LABELS[f]} | ${t.presentes} | ${t.exact} | ${t.faux} | ${t.manque} | ${pct(t.exact, t.presentes)} | ${t.fauxNette} |`);
  }
  md.push("", "Précision = exact / (exact + faux + manque). Une rubrique vide sur la carte et non lue n'est pas comptée.", "");
  return { markdown: md.join("\n"), cards: cards.length, total, perField };
}
