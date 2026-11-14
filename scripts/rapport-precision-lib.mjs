/** Calcul du rapport de précision (sans accès au disque) : voir rapport-precision-carte-grise.mjs. */
const FIELDS = ["A", "B", "D.1", "D.2", "D.2.1", "D.3", "E", "P.1", "P.2", "P.3", "P.6"];
const LABELS = { A: "Immatriculation", B: "Date de 1re immatriculation", "D.1": "Marque", "D.2": "Type mine / TVV", "D.2.1": "CNIT", "D.3": "Dénomination commerciale", E: "VIN", "P.1": "Cylindrée", "P.2": "Puissance (kW)", "P.3": "Énergie", "P.6": "Puissance fiscale" };
const COLUMNS = ["carte", "methode", "rubrique", "resultat", "lecture", "score_moteur", "reserves", "orientation", "duree_ms", "mpx", "zone_titulaire", "source", "type", "eclairage", "etat", "format", "titulaire_repris"];

/** Objectifs de précision par rubrique (part des rubriques présentes sur la carte et lues exactement). */
export const TARGETS = { A: 0.98, E: 0.95, "D.1": 0.95, "D.3": 0.95, "P.3": 0.95, B: 0.9, "D.2": 0.9, "D.2.1": 0.9, "P.1": 0.9, "P.2": 0.9, "P.6": 0.9 };
/** En dessous, aucun verdict n'est rendu : l'échantillon ne permet pas de conclure. */
export const MIN_CARDS = 30;
const ALPHA = 0.05;

export function parseReleve(text, source = 0) {
  const [header, ...lines] = text.replace(/^﻿/, "").trim().split(/\r?\n/);
  const cols = header.split(";");
  if (COLUMNS.some((c) => !cols.includes(c))) throw new Error(`relevé n° ${source} : colonnes attendues « ${COLUMNS.join(";")} »`);
  return lines.filter(Boolean).map((line) => {
    const cells = line.split(";");
    const row = Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ""]));
    return { ...row, fichier: source, carte: `${source}-${row.carte}`, duree_ms: Number(row.duree_ms), mpx: Number(row.mpx), score_moteur: row.score_moteur === "" ? null : Number(row.score_moteur) };
  });
}

// --- Statistiques ------------------------------------------------------------

function logChoose(n, k) {
  let s = 0;
  for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i);
  return s;
}

/** P(X >= x) pour X suivant une loi binomiale (n, p). */
function upperTail(x, n, p) {
  if (x <= 0) return 1;
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let sum = 0;
  for (let k = x; k <= n; k++) sum += Math.exp(logChoose(n, k) + k * Math.log(p) + (n - k) * Math.log(1 - p));
  return Math.min(1, sum);
}

/** Racine d'une fonction croissante sur [0, 1], par dichotomie. */
function solve(f, target) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Borne basse exacte (Clopper-Pearson, unilatérale) de la proportion réelle :
 * avec une confiance de 95 %, la précision réelle n'est pas inférieure à cette valeur.
 */
export function lowerBound(x, n, alpha = ALPHA) {
  if (n === 0 || x === 0) return 0;
  return solve((p) => upperTail(x, n, p), alpha);
}

/** Borne haute exacte (unilatérale) : avec une confiance de 95 %, le taux réel ne dépasse pas cette valeur. */
export function upperBound(x, n, alpha = ALPHA) {
  if (n === 0 || x >= n) return 1;
  // P(X <= x | p) = alpha, soit P(X >= x + 1 | p) = 1 - alpha.
  return solve((p) => upperTail(x + 1, n, p), 1 - alpha);
}

/** Nombre de lectures sans aucune erreur nécessaires pour démontrer un objectif (borne basse à 95 %). */
export function sampleToProve(target, alpha = ALPHA) {
  return Math.ceil(Math.log(alpha) / Math.log(target));
}

/** Nombre maximal d'erreurs compatible avec l'objectif sur n lectures (précision observée au moins égale à l'objectif). */
export function allowedErrors(target, n) {
  return Math.floor(n * (1 - target) + 1e-9);
}

// --- Agrégats ----------------------------------------------------------------

const pct = (p, digits = 1) => `${(100 * p).toFixed(digits).replace(".", ",")} %`;
const ratio = (n, d) => (d ? pct(n / d) : "sans objet");

function tally(rows) {
  const t = { exact: 0, faux: 0, manque: 0, vide: 0, sansAlerte: 0, fauxSansAlerte: 0 };
  for (const r of rows) {
    t[r.resultat]++;
    if (r.lecture === "sans_alerte") t.sansAlerte++;
    if (r.resultat === "faux" && r.lecture === "sans_alerte") t.fauxSansAlerte++;
  }
  return { ...t, presentes: t.exact + t.faux + t.manque };
}

function verdictOf(field, t) {
  const target = TARGETS[field];
  if (!t.presentes) return { target, precision: null, borne: null, verdict: "sans objet" };
  const precision = t.exact / t.presentes;
  const borne = lowerBound(t.exact, t.presentes);
  const verdict = borne >= target ? "démontré" : precision >= target ? "atteint, non démontré" : "non atteint";
  return { target, precision, borne, verdict };
}

function analyse(rows) {
  const cards = [...new Set(rows.map((r) => r.carte))];
  const total = tally(rows);
  const perField = Object.fromEntries(
    FIELDS.map((f) => {
      const t = tally(rows.filter((r) => r.rubrique === f));
      return [f, { ...t, ...verdictOf(f, t) }];
    }),
  );
  const first = cards.map((c) => rows.find((r) => r.carte === c));
  const durations = first.map((r) => r.duree_ms).sort((a, b) => a - b);
  const complete = cards.filter((c) => rows.filter((r) => r.carte === c).every((r) => r.resultat === "exact" || r.resultat === "vide")).length;
  const titulaire = first.filter((r) => r.titulaire_repris === "oui").length;
  const masquee = first.filter((r) => r.zone_titulaire === "masquee").length;
  return { cards, total, perField, durations, complete, titulaire, masquee };
}

const SCORE_BANDS = [[0, 69], [70, 84], [85, 89], [90, 94], [95, 100]];
const MPX_BANDS = [[0, 4, "moins de 4 Mpx"], [4, 16, "4 à 16 Mpx"], [16, 40, "16 à 40 Mpx"], [40, Infinity, "40 Mpx et plus"]];
const STRATA = [["Format", "format"], ["Éclairage", "eclairage"], ["État", "etat"], ["Origine", "source"], ["Type d'image", "type"]];

/**
 * @param {string[]} texts contenu des relevés CSV (un par téléphone ou par séance)
 * @param {{ methode?: string }} [options] méthode de lecture jugée (celle de l'application par défaut)
 */
export function buildReport(texts, options = {}) {
  const all = texts.flatMap((t, i) => parseReleve(t, i + 1));
  const methods = [...new Set(all.map((r) => r.methode))];
  const methode = options.methode ?? (methods.includes("physique") ? "physique" : methods[0]);
  const rows = all.filter((r) => r.methode === methode);
  const a = analyse(rows);
  const { cards, total, perField } = a;
  const n = cards.length;

  const failed = FIELDS.filter((f) => perField[f].verdict === "non atteint");
  const blocking = [];
  if (total.fauxSansAlerte > 0) blocking.push(`${total.fauxSansAlerte} valeur(s) fausse(s) sans alerte du logiciel`);
  if (a.titulaire > 0) blocking.push(`donnée du titulaire reprise sur ${a.titulaire} carte(s)`);
  if (failed.length) blocking.push(`objectif non atteint : ${failed.join(", ")}`);
  const verdict = blocking.length ? "non_conforme" : n < MIN_CARDS ? "insuffisant" : "conforme";

  const md = [];
  md.push("# Précision de la lecture de carte grise", "");
  md.push(`Méthode jugée : **${methode}**. Cartes relevées : **${n}** (${texts.length} relevé${texts.length > 1 ? "s" : ""}). Rubriques présentes sur les cartes : ${total.presentes}.`, "");
  md.push(
    verdict === "conforme"
      ? "**Verdict : CONFORME sur cet échantillon.** Tous les objectifs sont atteints ; voir plus bas ce que l'échantillon démontre et ne démontre pas."
      : verdict === "insuffisant"
        ? `**Verdict : ÉCHANTILLON INSUFFISANT** (${n} cartes, ${MIN_CARDS} au moins). Aucun critère n'est en échec, mais aucune conclusion n'est permise.`
        : `**Verdict : NON CONFORME.** Motif : ${blocking.join(" ; ")}.`,
    "",
  );

  md.push("## Critères à zéro tolérance", "");
  md.push("| Critère | Observé | Ce que l'échantillon permet d'affirmer (confiance 95 %) |", "| --- | --- | --- |");
  md.push(`| Valeur fausse sans alerte du logiciel | **${total.fauxSansAlerte}** sur ${total.sansAlerte} lectures sans alerte | ${total.sansAlerte ? `taux réel inférieur à ${pct(upperBound(total.fauxSansAlerte, total.sansAlerte))}` : "sans objet"} |`);
  md.push(`| Donnée du titulaire reprise à l'écran | **${a.titulaire}** sur ${n} cartes | ${n ? `taux réel inférieur à ${pct(upperBound(a.titulaire, n))} des cartes` : "sans objet"} |`, "");

  if (methode === "physique") {
    md.push(`Zone du titulaire recouverte avant la lecture : **${a.masquee} cartes sur ${n}**${n ? ` (${pct(a.masquee / n)})` : ""}. Sur les autres, elle n'a pas été localisée : seule l'analyse l'a écartée, comme avec la méthode logique.`, "");
  }

  md.push("## Par rubrique", "");
  md.push("| Rubrique | Présente | Exact | Faux | Manque | Précision | Borne basse à 95 % | Objectif | Verdict | Faux sans alerte |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const f of FIELDS) {
    const t = perField[f];
    md.push(`| ${f} ${LABELS[f]} | ${t.presentes} | ${t.exact} | ${t.faux} | ${t.manque} | ${t.precision === null ? "sans objet" : pct(t.precision)} | ${t.borne === null ? "sans objet" : pct(t.borne)} | ${pct(t.target, 0)} | ${t.verdict} | ${t.fauxSansAlerte} |`);
  }
  md.push(
    "",
    "Précision = exact / (exact + faux + manque) ; une rubrique vide sur la carte et non lue n'est pas comptée.",
    "Borne basse : limite exacte de Clopper-Pearson, unilatérale. « Démontré » : la borne basse atteint l'objectif.",
    "« Atteint, non démontré » : la précision observée atteint l'objectif, mais l'échantillon est trop petit pour l'établir.",
    "",
  );

  md.push("## Vue d'ensemble", "");
  md.push("| Indicateur | Valeur |", "| --- | --- |");
  md.push(`| Rubriques lues exactement | ${total.exact} / ${total.presentes} (${ratio(total.exact, total.presentes)}) |`);
  md.push(`| Rubriques lues autrement que sur la carte (faux) | ${total.faux} (${ratio(total.faux, total.presentes)}) |`);
  md.push(`| Rubriques non lues (manque) | ${total.manque} (${ratio(total.manque, total.presentes)}) |`);
  md.push(`| Cartes lues sans aucune correction | ${a.complete} / ${n} |`);
  md.push(`| Durée de lecture (médiane, maximum) | ${a.durations[Math.floor(a.durations.length / 2)] ?? 0} ms, ${a.durations[a.durations.length - 1] ?? 0} ms |`, "");

  if (methods.length > 1) {
    md.push("## Comparaison des méthodes de lecture", "");
    md.push("| Méthode | Exact | Faux | Manque | Faux sans alerte | Titulaire repris | Durée médiane |", "| --- | --- | --- | --- | --- | --- | --- |");
    for (const m of methods) {
      const x = analyse(all.filter((r) => r.methode === m));
      md.push(`| ${m} | ${x.total.exact} / ${x.total.presentes} (${ratio(x.total.exact, x.total.presentes)}) | ${x.total.faux} | ${x.total.manque} | ${x.total.fauxSansAlerte} | ${x.titulaire} | ${x.durations[Math.floor(x.durations.length / 2)] ?? 0} ms |`);
    }
    md.push("", "Les deux méthodes lisent les mêmes photos : l'écart entre elles se lit directement.", "");
  }

  md.push("## Par condition de prise de vue (indicatif)", "");
  md.push("| Condition | Cartes | Exact / présentes | Précision | Faux sans alerte |", "| --- | --- | --- | --- | --- |");
  const line = (label, subset) => {
    if (!subset.length) return;
    const t = tally(subset);
    md.push(`| ${label} | ${new Set(subset.map((r) => r.carte)).size} | ${t.exact} / ${t.presentes} | ${ratio(t.exact, t.presentes)} | ${t.fauxSansAlerte} |`);
  };
  for (const [label, key] of STRATA) for (const v of [...new Set(rows.map((r) => r[key]))].sort()) line(`${label} : ${v}`, rows.filter((r) => r[key] === v));
  for (const [lo, hi, label] of MPX_BANDS) line(`Taille : ${label}`, rows.filter((r) => r.mpx >= lo && r.mpx < hi));
  if (texts.length > 1) for (let i = 1; i <= texts.length; i++) line(`Relevé n° ${i}`, rows.filter((r) => r.fichier === i));
  md.push("", "Ces sous-groupes sont petits : ils servent à repérer une condition difficile, pas à conclure.", "");

  md.push("## Score interne du moteur et exactitude", "");
  md.push("| Score du moteur | Lectures | Exactes | Fausses | Part exacte |", "| --- | --- | --- | --- | --- |");
  const read = rows.filter((r) => r.score_moteur !== null && (r.resultat === "exact" || r.resultat === "faux"));
  const exactIn = (set) => set.filter((r) => r.resultat === "exact").length;
  for (const [lo, hi] of SCORE_BANDS) {
    const band = read.filter((r) => r.score_moteur >= lo && r.score_moteur <= hi);
    md.push(`| ${lo} à ${hi} | ${band.length} | ${exactIn(band)} | ${band.length - exactIn(band)} | ${ratio(exactIn(band), band.length)} |`);
  }
  const flagged = read.filter((r) => r.reserves);
  md.push(`| Avec réserve du logiciel | ${flagged.length} | ${exactIn(flagged)} | ${flagged.length - exactIn(flagged)} | ${ratio(exactIn(flagged), flagged.length)} |`);
  md.push("", "Le score du moteur n'est pas une probabilité : ce tableau montre ce qu'il vaut réellement sur l'échantillon, et sert à réviser le seuil d'alerte (85).", "");

  md.push("## Limites de l'échantillon", "");
  md.push(`- Avec ${n} cartes, chaque rubrique est jugée sur ${n} lectures au plus. Erreurs tolérées pour que la précision observée atteigne l'objectif : ${allowedErrors(0.98, n)} pour 98 %, ${allowedErrors(0.95, n)} pour 95 %, ${allowedErrors(0.9, n)} pour 90 %.`);
  md.push(`- Démontrer un objectif (borne basse à 95 %) demande, sans aucune erreur, ${sampleToProve(0.98)} lectures pour 98 %, ${sampleToProve(0.95)} pour 95 % et ${sampleToProve(0.9)} pour 90 %. ${n} lectures parfaites établissent seulement une précision réelle d'au moins ${n ? pct(lowerBound(n, n)) : "sans objet"}.`);
  md.push("- Les bornes supposent des lectures indépendantes. La même carte relevée sur plusieurs téléphones ne compte pas pour autant de cartes : pour le verdict, lancer le rapport sur un seul relevé par carte (un rapport par téléphone).");
  md.push("- L'échantillon n'est pas tiré au hasard : il décrit les cartes et les téléphones essayés, pas l'ensemble des cartes en circulation.");
  md.push("- La comparaison avec la carte est faite par l'opérateur : une erreur de sa part fausse le relevé dans les deux sens.", "");

  return { markdown: md.join("\n"), cards: n, methode, methods, total, perField, titulaire: a.titulaire, masquee: a.masquee, verdict, blocking };
}
