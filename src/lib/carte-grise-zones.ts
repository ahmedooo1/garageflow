import { rubriqueOf } from "./carte-grise";

/**
 * Masquage physique de la zone du titulaire, AVANT la lecture.
 *
 * Le moteur sait localiser les mots d'une image sans les lire. On s'en sert
 * en trois temps :
 *  1. localisation de tous les mots (aucun texte n'est reconnu) ;
 *  2. lecture des seuls « candidats codes » : mots courts placés là où une
 *     rubrique peut commencer (début de ligne, ou après un saut de colonne).
 *     Le mot qui suit un candidat, sa valeur, n'est pas lu ;
 *  3. les valeurs des rubriques du titulaire (C.1, C.3, C.4.1…) et leurs
 *     lignes de suite (adresse sur plusieurs lignes) sont recouvertes de
 *     blanc. La carte ainsi masquée est alors lue normalement.
 *
 * Le nom et l'adresse du titulaire ne sont donc pas soumis à la
 * reconnaissance de texte quand leur rubrique est localisée. Quand elle ne
 * l'est pas (photo trop dégradée), la lecture se poursuit et l'exclusion
 * logique de l'analyseur (`extractCarteGrise`) s'applique seule, comme avant :
 * le résultat dit laquelle des deux protections a joué.
 *
 * Limite : un mot court (six caractères au plus) qui commence une ligne sans
 * code et se trouve aligné avec au moins deux autres candidats (cas d'une
 * adresse dont trois lignes de suite commencent par un mot court) est lu à
 * l'étape 2, reconnu comme n'étant pas un code, et aussitôt écarté.
 */
export type Box = { x0: number; y0: number; x1: number; y1: number };
export type LayoutWord = { bbox: Box; symbols: number };

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const height = (b: Box) => b.y1 - b.y0;
const midY = (b: Box) => (b.y0 + b.y1) / 2;

function medianHeight(words: LayoutWord[]): number {
  const hs = words.map((w) => height(w.bbox)).sort((a, b) => a - b);
  return hs[Math.floor(hs.length / 2)] ?? 0;
}

function rows(words: LayoutWord[], h: number): LayoutWord[][] {
  const out: LayoutWord[][] = [];
  for (const w of [...words].sort((a, b) => midY(a.bbox) - midY(b.bbox))) {
    const row = out.find((r) => Math.abs(midY(r[0].bbox) - midY(w.bbox)) < h * 0.55);
    if (row) row.push(w);
    else out.push([w]);
  }
  for (const r of out) r.sort((a, b) => a.bbox.x0 - b.bbox.x0);
  return out;
}

const usable = (words: LayoutWord[]) => words.filter((w) => height(w.bbox) > 4 && w.bbox.x1 - w.bbox.x0 > 2);

/** Écart au-delà duquel deux mots d'une ligne n'appartiennent plus à la même valeur (saut de colonne). */
const COLUMN_GAP = 2.2;
/** Distance maximale entre un code et le premier mot de sa valeur. */
const VALUE_REACH = 9;

/**
 * Inclinaison de la photo, en degrés, d'après les lignes de base que le moteur a localisées (médiane des lignes
 * assez longues). 0 quand elle ne peut pas être estimée, ou quand le texte n'est pas à peu près horizontal.
 */
export function skewAngle(baselines: Box[]): number {
  const angles = baselines
    .filter((b) => Math.hypot(b.x1 - b.x0, b.y1 - b.y0) > 60)
    .map((b) => (Math.atan2(b.y1 - b.y0, b.x1 - b.x0) * 180) / Math.PI)
    .sort((a, b) => a - b);
  if (angles.length < 3) return 0;
  const median = angles[Math.floor(angles.length / 2)];
  return Math.abs(median) <= 15 ? median : 0;
}

/** Un code de rubrique tient en six caractères au plus (« D.2.1 », « C.4.1 ») et reste étroit. */
const MAX_CODE_SYMBOLS = 6;
const looksLikeCode = (w: LayoutWord, h: number) => w.symbols <= MAX_CODE_SYMBOLS && w.bbox.x1 - w.bbox.x0 <= h * 5;

/**
 * Mots qui peuvent être un code de rubrique, d'après la seule géométrie : le
 * premier mot d'une ligne, ou le premier mot après un saut de colonne. Le mot
 * qui suit un candidat est une valeur : il n'est jamais candidat.
 *
 * Les codes d'une carte sont imprimés en colonnes : un candidat qui n'est
 * aligné avec aucun autre (le code postal en tête d'une ligne de suite de
 * l'adresse, par exemple) n'est pas un code et n'est pas lu.
 */
export function codeCandidates(layout: LayoutWord[]): LayoutWord[] {
  const words = usable(layout);
  const h = medianHeight(words);
  const out: LayoutWord[] = [];
  for (const row of rows(words, h)) {
    let state: "debut" | "code" | "valeur" = "debut";
    let prev: LayoutWord | null = null;
    for (const w of row) {
      const gap = prev ? w.bbox.x0 - prev.bbox.x1 : Infinity;
      const starts = state === "debut" || (state === "valeur" && gap > h * COLUMN_GAP) || (state === "code" && gap > h * VALUE_REACH);
      if (starts && looksLikeCode(w, h)) {
        out.push(w);
        state = "code";
      } else {
        state = "valeur";
      }
      prev = w;
    }
  }
  // Alignement vertical seulement, sur toute la hauteur : un code dont les voisins immédiats n'ont pas été localisés
  // (photo inclinée ou sombre) reste candidat tant que sa colonne compte deux autres codes.
  const aligned = (c: LayoutWord) => out.filter((o) => o !== c && Math.abs(o.bbox.x0 - c.bbox.x0) <= h * 1.2).length >= 2;
  return out.filter(aligned);
}

/**
 * Découpe d'un candidat pour sa lecture : un peu de marge autour du mot (le moteur lit mal un mot collé au
 * bord), sans jamais mordre sur un mot voisin.
 */
export function isolate(word: LayoutWord, layout: LayoutWord[], size: { width: number; height: number }): Box {
  const b = word.bbox;
  const pad = Math.max(6, Math.round(height(b) * 0.5));
  const box = { x0: Math.max(0, b.x0 - pad), y0: Math.max(0, b.y0 - pad), x1: Math.min(size.width, b.x1 + pad), y1: Math.min(size.height, b.y1 + pad) };
  for (const o of usable(layout)) {
    if (o === word || !overlaps(o.bbox, box)) continue;
    if (o.bbox.x0 >= b.x1) box.x1 = Math.min(box.x1, Math.floor((b.x1 + o.bbox.x0) / 2));
    else if (o.bbox.x1 <= b.x0) box.x0 = Math.max(box.x0, Math.ceil((o.bbox.x1 + b.x0) / 2));
    else if (o.bbox.y0 >= b.y1) box.y1 = Math.min(box.y1, Math.floor((b.y1 + o.bbox.y0) / 2));
    else if (o.bbox.y1 <= b.y0) box.y0 = Math.max(box.y0, Math.ceil((o.bbox.y1 + b.y0) / 2));
  }
  return box;
}

export type LocatedCode = { bbox: Box; code: string; kept: boolean; owner: boolean };

/** Associe chaque mot lu à l'étape 2 à un code de rubrique, quand c'en est un. Le texte des autres mots est écarté ici. */
export function locateCodes(read: { text: string; bbox: Box }[]): LocatedCode[] {
  return read.flatMap((w) => {
    const r = rubriqueOf(w.text);
    // Rubriques « C » : titulaire, cotitulaires, adresse.
    return r.code ? [{ bbox: w.bbox, code: r.code, kept: r.kept, owner: /^C(\.|$)/.test(r.code) }] : [];
  });
}

/** Candidats lus à l'étape 2 qui ne sont aucun code connu (lecture illisible) : leur texte n'est pas gardé, seulement leur place. */
export function unreadCandidates(read: { text: string; bbox: Box }[]): Box[] {
  return read.filter((w) => !rubriqueOf(w.text).code).map((w) => w.bbox);
}

/**
 * Codes illisibles voisins d'une rubrique du titulaire : un candidat non reconnu, dans la même colonne de codes,
 * juste au-dessus d'un code du titulaire, ou au-dessous (lignes de suite de l'adresse comprises), en fait partie :
 * C.1, C.3 et C.4.1 se suivent sur la carte, et aucune rubrique retenue ne suit la zone du titulaire dans sa colonne.
 * De proche en proche : C.1 illisible au-dessus de C.3 lisible est rattaché, puis la ligne au-dessus, s'il le faut.
 */
function ownerNeighbours(owner: Box[], unread: Box[], h: number): Box[] {
  const found: Box[] = [];
  const pending = [...unread];
  let frontier = [...owner];
  while (frontier.length && pending.length) {
    const next: Box[] = [];
    for (let i = pending.length - 1; i >= 0; i--) {
      const u = pending[i];
      const near = (o: Box) => {
        const dy = midY(u) - midY(o);
        // Au-dessus : la ligne immédiatement voisine seulement (la rubrique B est juste au-dessus de C.1).
        // Au-dessous : au-delà des lignes de suite de l'adresse (sous la zone du titulaire, aucune rubrique retenue).
        return dy < 0 ? -dy <= h * CONTINUATION_REACH : dy <= h * CONTINUATION_REACH * (MAX_CONTINUATION + 1);
      };
      if (frontier.some((o) => Math.abs(o.x0 - u.x0) <= h * 1.2 && near(o))) {
        next.push(u);
        pending.splice(i, 1);
      }
    }
    found.push(...next);
    frontier = next;
  }
  return found;
}

/** Nombre de lignes de suite recouvertes sous une rubrique du titulaire (adresse sur plusieurs lignes). */
const MAX_CONTINUATION = 3;
/** Écart vertical maximal, en hauteurs de ligne, entre deux lignes d'une même adresse. */
const CONTINUATION_REACH = 2.6;

/**
 * Zones à recouvrir : pour chaque rubrique du titulaire localisée (ou code illisible qui la jouxte),
 * tout ce qui suit son code sur la ligne, jusqu'au code suivant ou au saut de
 * colonne, puis les lignes de suite placées juste dessous, dans la même
 * colonne, tant qu'aucune ne commence par un code.
 */
export function ownerRegions(layout: LayoutWord[], located: LocatedCode[], size: { width: number; height: number }, unread: Box[] = []): Box[] {
  const words = usable(layout);
  const h = medianHeight(words);
  const neighbours = ownerNeighbours(located.filter((c) => c.owner).map((c) => c.bbox), unread, h);
  const codes: LocatedCode[] = [...located, ...neighbours.map((bbox) => ({ bbox, code: "C", kept: false, owner: true }))];
  const all = rows(words, h);
  const codeOf = (w: LayoutWord) => codes.find((c) => overlaps(c.bbox, w.bbox) && Math.abs(midY(c.bbox) - midY(w.bbox)) < h * 0.55);
  const pad = Math.max(3, Math.round(h * 0.3));
  const regions: Box[] = [];
  /** Lignes du titulaire déjà recouvertes : point de départ des lignes de suite. */
  const spans: { row: number; x0: number; x1: number; y1: number }[] = [];

  /** Mots d'une valeur à partir du mot `from` de la ligne : enchaînés tant que l'écart reste celui d'un même texte. */
  const chain = (row: LayoutWord[], from: number): number => {
    let end = from;
    while (end + 1 < row.length && !codeOf(row[end + 1]) && row[end + 1].bbox.x0 - row[end].bbox.x1 <= h * COLUMN_GAP) end++;
    return end;
  };
  const cover = (x0: number, x1: number, y0: number, y1: number) =>
    regions.push({ x0: Math.max(0, x0), y0: Math.max(0, y0 - pad), x1: Math.min(size.width, x1 + pad), y1: Math.min(size.height, y1 + pad) });

  all.forEach((row, r) => {
    row.forEach((w, i) => {
      if (!codeOf(w)?.owner) return;
      const next = row[i + 1];
      const start = w.bbox.x1 + 2;
      if (next && !codeOf(next) && next.bbox.x0 - w.bbox.x1 <= h * VALUE_REACH) {
        const end = chain(row, i + 1);
        const y0 = Math.min(...row.slice(i + 1, end + 1).map((x) => x.bbox.y0), w.bbox.y0);
        const y1 = Math.max(...row.slice(i + 1, end + 1).map((x) => x.bbox.y1), w.bbox.y1);
        cover(start, row[end].bbox.x1, y0, y1);
        spans.push({ row: r, x0: next.bbox.x0, x1: row[end].bbox.x1, y1 });
      } else {
        // Aucun mot localisé après le code : la place de la valeur est recouverte quand même, jusqu'au mot suivant.
        const limit = next ? Math.min(next.bbox.x0 - pad - 2, w.bbox.x1 + h * VALUE_REACH) : w.bbox.x1 + h * VALUE_REACH;
        if (limit > start) cover(start, limit - pad, w.bbox.y0, w.bbox.y1);
        spans.push({ row: r, x0: w.bbox.x1 + h, x1: limit, y1: w.bbox.y1 });
      }
    });
  });

  for (const span of spans) {
    let bottom = span.y1;
    let lines = 0;
    for (let r = span.row + 1; r < all.length && lines < MAX_CONTINUATION; r++) {
      const row = all[r];
      // Ligne trop éloignée de la dernière ligne du titulaire : fin de la zone.
      if (Math.min(...row.map((w) => w.bbox.y0)) - bottom > h * CONTINUATION_REACH) break;
      const i = row.findIndex((w) => w.bbox.x1 > span.x0 - h * 1.5 && w.bbox.x0 < Math.max(span.x1, span.x0 + h * 6));
      // Ligne d'une autre colonne, intercalée (les deux colonnes d'une carte ne sont pas toujours à la même hauteur) : on continue.
      if (i < 0) continue;
      const w = row[i];
      const before = row[i - 1];
      // Mot aligné sur la colonne des codes, mot qui est un code, ou valeur d'un code placé à sa gauche : fin de la zone.
      if (w.bbox.x0 < span.x0 - h * 1.5 || codeOf(w)) break;
      if (before && codeOf(before) && w.bbox.x0 - before.bbox.x1 <= h * VALUE_REACH) break;
      const end = chain(row, i);
      const y1 = Math.max(...row.slice(i, end + 1).map((x) => x.bbox.y1));
      cover(w.bbox.x0 - pad, row[end].bbox.x1, Math.min(...row.slice(i, end + 1).map((x) => x.bbox.y0)), y1);
      bottom = y1;
      lines++;
    }
  }
  return regions;
}
