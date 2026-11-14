import { extractCarteGrise, type CarteGriseExtraction, type OcrWord } from "./carte-grise";
import { imageSize, isHeic } from "./image-size";
import { codeCandidates, isolate, locateCodes, ownerRegions, skewAngle, unreadCandidates, type Box, type LayoutWord } from "./carte-grise-zones";

/**
 * Lecture d'une carte grise dans le navigateur, sans aucun envoi :
 * - le moteur (Tesseract.js) et le modèle de langue sont servis par
 *   GarageFlow lui-même (/ocr/), jamais par un service tiers ;
 * - l'image est décodée et lue en mémoire, sur l'appareil ; elle n'est ni
 *   envoyée, ni écrite (pas de cache de navigateur, pas d'IndexedDB) ;
 * - seules les rubriques retenues par `extractCarteGrise` sont rendues : le
 *   texte reconnu n'est ni conservé, ni journalisé ;
 * - la zone du titulaire est recouverte de blanc avant la lecture quand elle
 *   est localisée (méthode « physique », voir carte-grise-zones.ts).
 *
 * Mémoire : la photo d'origine est libérée dès qu'une copie réduite existe ;
 * un seul canevas de travail vit à la fois ; le moteur (WebAssembly) est
 * arrêté à la fin de chaque lecture, y compris en cas d'erreur, d'annulation
 * ou de dépassement du délai.
 */
export const OCR_ASSETS = { workerPath: "/ocr/worker.min.js", corePath: "/ocr/core", langPath: "/ocr/lang" } as const;

export const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
/** Au-delà (appareils à 100 ou 200 millions de pixels en pleine définition), le décodage seul dépasse la mémoire d'un téléphone. */
export const MAX_IMAGE_PIXELS = 64_000_000;
/** L'en-tête d'une photo de téléphone (EXIF, vignette) tient largement dans ce début de fichier. */
const HEADER_BYTES = 512 * 1024;
/** Plus grand côté de l'image de travail : au-delà, la précision ne gagne rien et la mémoire explose sur téléphone. */
const MAX_SIDE = 2200;
/** En deçà, les caractères sont trop petits pour le moteur : l'image est agrandie (lissage de qualité). */
const MIN_SIDE = 1600;
const MAX_UPSCALE = 2.5;
/** En deçà (en degrés), l'inclinaison ne gêne pas la lecture : la photo n'est pas redressée. */
const MIN_SKEW = 0.7;
/**
 * Méthode physique : en deçà de ce nombre de rubriques lues sur une carte masquée, la carte est relue en entier en
 * dernier recours, si les rubriques ont été reconnues sans la zone du titulaire. Relevé : « zone_titulaire » le dit.
 */
const FALLBACK_BELOW = 6;
export const SCAN_TIMEOUT_MS = 60_000;

export type ScanStep = "chargement" | "lecture";
/**
 * « physique » : les valeurs des rubriques du titulaire sont localisées sans être lues, recouvertes de blanc,
 * puis la carte masquée est lue (voir carte-grise-zones.ts). L'analyse écarte ensuite la zone du titulaire, comme
 * pour « logique » : les deux protections se cumulent.
 * « logique » : toute la carte est lue en mémoire ; seule l'analyse écarte la zone du titulaire.
 */
export type ScanMethod = "physique" | "logique";
export const DEFAULT_METHOD: ScanMethod = "physique";
/** « masquee » : zone du titulaire localisée et recouverte avant la lecture. « non_localisee » : seule l'analyse l'a écartée. */
export type OwnerZone = "masquee" | "non_localisee" | "sans_objet";
export type Reading = { extraction: CarteGriseExtraction; orientation: 0 | 90 | 180 | 270; durationMs: number; ownerZone: OwnerZone };
export type ScanResult = Reading & {
  method: ScanMethod;
  width: number;
  height: number;
  /** Taille de la photo d'origine, en millions de pixels. */
  megapixels: number;
  /** Seconde méthode, en mode relevé seulement. */
  comparison?: Reading & { method: ScanMethod };
};
export type ScanOptions = { onProgress?: (step: ScanStep, ratio: number) => void; signal?: AbortSignal; timeoutMs?: number; method?: ScanMethod; compare?: boolean };

export class ScanError extends Error {
  constructor(readonly code: "type" | "taille" | "pixels" | "heic" | "image" | "moteur" | "delai" | "annule") {
    super(code);
    this.name = "ScanError";
  }
}

function release(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

/** Copie de travail de la photo, ramenée entre MIN_SIDE et MAX_SIDE. La photo d'origine est libérée par l'appelant. */
function baseCanvas(bitmap: ImageBitmap): HTMLCanvasElement {
  const longest = Math.max(bitmap.width, bitmap.height);
  if (longest < 50) throw new ScanError("image");
  const scale = longest > MAX_SIDE ? MAX_SIDE / longest : longest < MIN_SIDE ? Math.min(MAX_UPSCALE, MIN_SIDE / longest) : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ScanError("image");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 255;

/** Couleur médiane des pixels donnés (RVBA à plat). Le texte occupe peu de pixels : c'est la couleur du fond. */
function medianColor(data: Uint8ClampedArray, keep: (pixel: number) => boolean = () => true): string {
  const channels: number[][] = [[], [], []];
  for (let p = 0; p < data.length / 4; p++) {
    if (!keep(p)) continue;
    for (let c = 0; c < 3; c++) channels[c].push(data[p * 4 + c]);
  }
  return `rgb(${median(channels[0])}, ${median(channels[1])}, ${median(channels[2])})`;
}

/** Couleur du fond de la carte, estimée sur une vignette de l'image. */
function backgroundOf(source: HTMLCanvasElement): string {
  const thumb = document.createElement("canvas");
  thumb.width = 64;
  thumb.height = Math.max(1, Math.round((64 * source.height) / source.width));
  const ctx = thumb.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "#fff";
  ctx.drawImage(source, 0, 0, thumb.width, thumb.height);
  const color = medianColor(ctx.getImageData(0, 0, thumb.width, thumb.height).data);
  release(thumb);
  return color;
}

/**
 * Image de même taille où seules les zones données sont recopiées, sur la couleur du fond de la carte : le reste
 * n'existe pas pour le moteur. (Un fond blanc sur une photo sombre fausserait le seuillage du moteur.)
 */
function compose(source: HTMLCanvasElement, boxes: Box[], pad: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ScanError("image");
  ctx.fillStyle = backgroundOf(source);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const b of boxes) {
    const x = Math.max(0, Math.floor(b.x0 - pad));
    const y = Math.max(0, Math.floor(b.y0 - pad));
    const w = Math.min(canvas.width, Math.ceil(b.x1 + pad)) - x;
    const h = Math.min(canvas.height, Math.ceil(b.y1 + pad)) - y;
    if (w > 0 && h > 0) ctx.drawImage(source, x, y, w, h, x, y, w, h);
  }
  return canvas;
}

/** Image redressée de `degrees` (photo légèrement inclinée), agrandie pour ne rien rogner. La source est libérée. */
function straighten(source: HTMLCanvasElement, degrees: number): HTMLCanvasElement {
  const rad = (degrees * Math.PI) / 180;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(source.width * Math.abs(Math.cos(rad)) + source.height * Math.abs(Math.sin(rad)));
  canvas.height = Math.ceil(source.width * Math.abs(Math.sin(rad)) + source.height * Math.abs(Math.cos(rad)));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ScanError("image");
  // Coins découverts par la rotation : couleur du fond de la photo, pas du blanc (voir `compose`).
  ctx.fillStyle = backgroundOf(source);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(rad);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  release(source);
  return canvas;
}

/**
 * Recouvre les zones données, dans l'image elle-même, de la couleur du fond qui les entoure (médiane d'un liseré
 * de quelques pixels autour de chaque zone). Un aplat blanc sur une photo sombre empêcherait toute lecture.
 */
function blank(canvas: HTMLCanvasElement, boxes: Box[]) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new ScanError("image");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const RING = 4;
  // Couleurs mesurées avant tout recouvrement : une zone voisine déjà peinte ne fausse pas la suivante.
  const fills = boxes.map((b) => {
    const x0 = Math.max(0, Math.floor(b.x0) - RING);
    const y0 = Math.max(0, Math.floor(b.y0) - RING);
    const w = Math.min(canvas.width, Math.ceil(b.x1) + RING) - x0;
    const h = Math.min(canvas.height, Math.ceil(b.y1) + RING) - y0;
    if (w <= 0 || h <= 0) return "#fff";
    const ring = (p: number) => {
      const x = p % w;
      const y = Math.floor(p / w);
      return x < RING || y < RING || x >= w - RING || y >= h - RING;
    };
    return medianColor(ctx.getImageData(x0, y0, w, h).data, ring);
  });
  boxes.forEach((b, i) => {
    ctx.fillStyle = fills[i];
    ctx.fillRect(Math.floor(b.x0), Math.floor(b.y0), Math.ceil(b.x1 - b.x0), Math.ceil(b.y1 - b.y0));
  });
}

/** Découpe d'une zone dans une petite image à part. */
function crop(source: HTMLCanvasElement, b: Box): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(b.x1 - b.x0));
  canvas.height = Math.max(1, Math.round(b.y1 - b.y0));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ScanError("image");
  ctx.fillStyle = backgroundOf(source);
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, Math.round(b.x0), Math.round(b.y0), canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Image tournée. Avec `stretch`, niveaux de gris et contraste étiré (2 % à
 * 98 %) : utile sur une photo terne, mais il crée des artefacts sur une image
 * nette, d'où son usage en dernier essai seulement.
 */
function prepare(base: HTMLCanvasElement, rotation: number, stretch: boolean): HTMLCanvasElement {
  const quarter = rotation % 180 !== 0;
  const canvas = document.createElement("canvas");
  canvas.width = quarter ? base.height : base.width;
  canvas.height = quarter ? base.width : base.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: stretch });
  if (!ctx) throw new ScanError("image");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(base, -base.width / 2, -base.height / 2);
  if (!stretch) return canvas;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    d[i] = d[i + 1] = d[i + 2] = g;
    hist[g | 0]++;
  }
  const total = d.length / 4;
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255 && (acc += hist[lo]) < total * 0.02; ) lo++;
  for (let acc = 0; hi > 0 && (acc += hist[hi]) < total * 0.02; ) hi--;
  if (hi - lo > 20) {
    const k = 255 / (hi - lo);
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = Math.max(0, Math.min(255, (d[i] - lo) * k));
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Lit la carte grise. L'orientation normale est essayée d'abord, puis la
 * photo retournée (180°), puis les quarts de tour, et enfin un essai avec
 * contraste renforcé. Le meilleur résultat est gardé.
 */
export async function scanCarteGrise(file: File, options: ScanOptions = {}): Promise<ScanResult> {
  let finished = false;
  const { signal } = options;
  // Après la fin (résultat, erreur ou annulation), un message tardif du moteur ne doit plus rien afficher.
  const onProgress = (step: ScanStep, ratio: number) => {
    if (!finished) options.onProgress?.(step, ratio);
  };
  const heic = isHeic(file);
  if (!file.type.startsWith("image/") && !heic) throw new ScanError("type");
  if (file.size > MAX_IMAGE_BYTES) throw new ScanError("taille");
  if (signal?.aborted) throw new ScanError("annule");
  const t0 = performance.now();

  // Arrêt demandé par l'utilisateur, ou délai dépassé : la lecture en cours est abandonnée et le moteur arrêté.
  let stop: (e: ScanError) => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => (stop = reject));
  stopped.catch(() => undefined);
  const onAbort = () => stop(new ScanError("annule"));
  signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => stop(new ScanError("delai")), options.timeoutMs ?? SCAN_TIMEOUT_MS);

  let base: HTMLCanvasElement | null = null;
  let worker: Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>> | null = null;
  let modes: (typeof import("tesseract.js"))["PSM"] | null = null;
  try {
    // Dimensions lues dans l'en-tête : une photo démesurée est refusée avant tout décodage.
    const declared = imageSize(new Uint8Array(await Promise.race([file.slice(0, HEADER_BYTES).arrayBuffer(), stopped])));
    if (declared && declared.width * declared.height > MAX_IMAGE_PIXELS) throw new ScanError("pixels");
    let bitmap: ImageBitmap;
    try {
      // Respecte l'orientation enregistrée par l'appareil photo (EXIF).
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // HEIC : lu par Safari, pas par Chrome ni Firefox. Le message dit quoi faire.
      throw new ScanError(heic ? "heic" : "image");
    }
    if (bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) {
      bitmap.close();
      throw new ScanError("pixels");
    }
    const megapixels = Math.round((bitmap.width * bitmap.height) / 100_000) / 10;
    try {
      base = baseCanvas(bitmap);
    } finally {
      // La photo en pleine définition (jusqu'à 200 Mo décodée) n'est plus utile : seule la copie réduite est gardée.
      bitmap.close();
    }
    const { width, height } = base;

    onProgress("chargement", 0);
    try {
      const { createWorker, OEM, PSM } = await Promise.race([import("tesseract.js"), stopped]);
      modes = PSM;
      const starting = createWorker("fra", OEM.LSTM_ONLY, {
        ...OCR_ASSETS,
        workerBlobURL: false,
        cacheMethod: "none",
        // Seuls l'état et l'avancement sont lus : jamais le texte reconnu.
        logger: (m: { status: string; progress: number }) => {
          if (m.status.startsWith("loading")) onProgress("chargement", m.progress);
        },
        errorHandler: () => undefined,
      });
      // Arrêt pendant le démarrage : le moteur est arrêté dès qu'il a fini de se lancer, il ne reste pas en mémoire.
      starting
        .then((w) => {
          if (finished) void w.terminate();
        })
        .catch(() => undefined);
      worker = await Promise.race([starting, stopped]);
      // Texte épars : chaque code de rubrique et chaque valeur sont lus séparément, avec leur position.
      await Promise.race([worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT }), stopped]);
    } catch (e) {
      throw e instanceof ScanError ? e : new ScanError("moteur");
    }

    const engine = worker;
    const psm = modes;
    const readWords = async (canvas: HTMLCanvasElement): Promise<OcrWord[]> => {
      const r = await Promise.race([engine.recognize(canvas, {}, { blocks: true, text: false }), stopped]);
      return (r.data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((w) => ({ text: w.text, confidence: w.confidence, bbox: w.bbox })))));
    };
    /** Localisation des mots et des lignes sans reconnaissance : aucune lettre n'est lue ici. */
    const layoutOf = async (canvas: HTMLCanvasElement): Promise<{ words: LayoutWord[]; angle: number }> => {
      const r = await Promise.race([engine.recognize(canvas, {}, { text: false, blocks: false, layoutBlocks: true }), stopped]);
      // `layoutBlocks` existe à l'exécution mais manque aux types de la bibliothèque.
      type Blocks = { paragraphs: { lines: { baseline: Box; words: { bbox: Box; symbols: unknown[] }[] }[] }[] }[];
      const lines = ((r.data as unknown as { layoutBlocks: Blocks | null }).layoutBlocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
      return { words: lines.flatMap((l) => l.words.map((w) => ({ bbox: w.bbox, symbols: w.symbols.length }))), angle: skewAngle(lines.map((l) => l.baseline)) };
    };
    /**
     * Lecture des seuls candidats codes. D'abord tous ensemble, sur une image où eux seuls figurent ; puis, pour
     * ceux que cette lecture n'a pas rendus (une lettre isolée : « A », « B », « E »), un par un, découpés seuls.
     */
    const readCandidates = async (canvas: HTMLCanvasElement, layout: LayoutWord[], candidates: LayoutWord[]) => {
      const together = compose(canvas, candidates.map((c) => isolate(c, layout, canvas)), 0);
      let read: OcrWord[];
      try {
        read = await readWords(together);
      } finally {
        release(together);
      }
      const touches = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
      const out: { text: string; bbox: Box }[] = [];
      const alone: LayoutWord[] = [];
      for (const c of candidates) {
        const hits = read.filter((w) => touches(w.bbox, c.bbox));
        if (hits.length) out.push({ text: hits.map((w) => w.text).join(""), bbox: c.bbox });
        else alone.push(c);
      }
      if (alone.length) {
        await Promise.race([engine.setParameters({ tessedit_pageseg_mode: psm!.SINGLE_WORD }), stopped]);
        try {
          for (const c of alone) {
            const piece = crop(canvas, isolate(c, layout, canvas));
            try {
              const r = await Promise.race([engine.recognize(piece, {}, { text: true }), stopped]);
              out.push({ text: r.data.text.trim(), bbox: c.bbox });
            } finally {
              release(piece);
            }
          }
        } finally {
          await engine.setParameters({ tessedit_pageseg_mode: psm!.SPARSE_TEXT }).catch(() => undefined);
        }
      }
      return out;
    };

    type Attempt = { extraction: CarteGriseExtraction; ownerZone: OwnerZone };
    const NOTHING = (ownerZone: OwnerZone): Attempt => ({ extraction: extractCarteGrise([]), ownerZone });
    const readLogical = async (canvas: HTMLCanvasElement): Promise<Attempt> => ({ extraction: extractCarteGrise(await readWords(canvas)), ownerZone: "sans_objet" });
    /**
     * Lecture « physique » d'un essai. Sans zone du titulaire localisée, la carte n'est pas lue dans cet essai
     * (`deferred`) : elle ne le sera, en entier, qu'en dernier recours (voir `run`).
     */
    const readPhysical = async (canvas: HTMLCanvasElement, layout: LayoutWord[]): Promise<Attempt & { deferred?: number }> => {
      const candidates = codeCandidates(layout);
      if (candidates.length < 3) return NOTHING("non_localisee");
      const read = await readCandidates(canvas, layout, candidates);
      const codes = locateCodes(read);
      // Trop peu de rubriques reconnues : mauvaise orientation ou image illisible. La carte n'est pas lue dans ce sens.
      if (codes.length < 3) return NOTHING("non_localisee");
      const zones = ownerRegions(layout, codes, canvas, unreadCandidates(read));
      if (!zones.length) return { ...NOTHING("non_localisee"), deferred: codes.length };
      blank(canvas, zones);
      return { extraction: extractCarteGrise(await readWords(canvas)), ownerZone: "masquee" };
    };

    type Shot = { rotation: 0 | 90 | 180 | 270; stretch: boolean };
    /** Prépare l'image d'un essai : rotation, contraste éventuel, redressement d'une légère inclinaison. */
    const shoot = async (shot: Shot, relayout: boolean) => {
      let canvas = prepare(base!, shot.rotation, shot.stretch);
      try {
        let layout = await layoutOf(canvas);
        if (Math.abs(layout.angle) > MIN_SKEW) {
          canvas = straighten(canvas, -layout.angle);
          if (relayout) layout = await layoutOf(canvas);
        }
        return { canvas, layout };
      } catch (e) {
        release(canvas);
        throw e;
      }
    };

    const run = async (method: ScanMethod, share: number, offset: number): Promise<Reading> => {
      const started = performance.now();
      let best: (Attempt & { orientation: 0 | 90 | 180 | 270 }) | null = null;
      /** Méthode physique : essai où les rubriques ont été reconnues, mais pas la zone du titulaire. */
      let fallback: (Shot & { codes: number }) | null = null;
      const attempts: Shot[] = ([0, 180, 90, 270] as const).map((rotation) => ({ rotation, stretch: false }));
      for (let i = 0; i < attempts.length; i++) {
        onProgress("lecture", offset + (share * i) / (attempts.length + 2));
        const shot = attempts[i];
        const { canvas, layout } = await shoot(shot, method === "physique").catch((e) => {
          throw e instanceof ScanError ? e : new ScanError("moteur");
        });
        try {
          const attempt: Attempt & { deferred?: number } = method === "physique" ? await readPhysical(canvas, layout.words) : await readLogical(canvas);
          const deferred = attempt.deferred ?? 0;
          if (deferred && (!fallback || deferred > fallback.codes)) fallback = { ...shot, codes: deferred };
          if (!best || attempt.extraction.score > best.extraction.score) best = { ...attempt, orientation: shot.rotation };
        } catch (e) {
          throw e instanceof ScanError ? e : new ScanError("moteur");
        } finally {
          release(canvas);
        }
        if (best.extraction.score >= 9) break;
        // Après les quatre orientations sans résultat complet : un dernier essai avec contraste renforcé.
        if (i === 3 && (best.extraction.score >= 1 || fallback)) attempts.push({ rotation: fallback && best.extraction.score === 0 ? fallback.rotation : best.orientation, stretch: true });
      }
      // Dernier recours de la méthode physique : aucun essai masqué n'a donné de lecture exploitable. La carte est
      // lue en entier dans le meilleur sens trouvé ; l'analyse écarte la zone du titulaire, comme la méthode logique.
      if (method === "physique" && fallback && (!best || best.extraction.score < FALLBACK_BELOW)) {
        onProgress("lecture", offset + share * 0.9);
        const { canvas } = await shoot(fallback, false).catch((e) => {
          throw e instanceof ScanError ? e : new ScanError("moteur");
        });
        try {
          const attempt = await readLogical(canvas);
          if (!best || attempt.extraction.score > best.extraction.score) best = { ...attempt, ownerZone: "non_localisee", orientation: fallback.rotation };
        } catch (e) {
          throw e instanceof ScanError ? e : new ScanError("moteur");
        } finally {
          release(canvas);
        }
      }
      return { ...(best ?? { ...NOTHING(method === "physique" ? "non_localisee" : "sans_objet"), orientation: 0 as const }), durationMs: Math.round(performance.now() - started) };
    };

    const method = options.method ?? DEFAULT_METHOD;
    const main = await run(method, options.compare ? 0.5 : 1, 0);
    const other: ScanMethod = method === "physique" ? "logique" : "physique";
    const comparison = options.compare ? { ...(await run(other, 0.5, 0.5)), method: other } : undefined;
    onProgress("lecture", 1);
    return { ...main, method, width, height, megapixels, comparison, durationMs: options.compare ? main.durationMs : Math.round(performance.now() - t0) };
  } finally {
    finished = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    if (base) release(base);
    await worker?.terminate().catch(() => undefined);
  }
}
