import { extractCarteGrise, type CarteGriseExtraction, type OcrWord } from "./carte-grise";

/**
 * Lecture d'une carte grise dans le navigateur, sans aucun envoi :
 * - le moteur (Tesseract.js) et le modèle de langue sont servis par
 *   GarageFlow lui-même (/ocr/), jamais par un service tiers ;
 * - l'image est décodée et lue en mémoire, sur l'appareil ; elle n'est ni
 *   envoyée, ni écrite (pas de cache de navigateur, pas d'IndexedDB) ;
 * - seules les rubriques retenues par `extractCarteGrise` sont rendues : le
 *   texte reconnu n'est ni conservé, ni journalisé.
 *
 * Mémoire : la photo d'origine est libérée dès qu'une copie réduite existe ;
 * un seul canevas de travail vit à la fois ; le moteur (WebAssembly) est
 * arrêté à la fin de chaque lecture, y compris en cas d'erreur, d'annulation
 * ou de dépassement du délai.
 */
export const OCR_ASSETS = { workerPath: "/ocr/worker.min.js", corePath: "/ocr/core", langPath: "/ocr/lang" } as const;

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
/** Plus grand côté de l'image de travail : au-delà, la précision ne gagne rien et la mémoire explose sur téléphone. */
const MAX_SIDE = 2200;
/** En deçà, les caractères sont trop petits pour le moteur : l'image est agrandie (lissage de qualité). */
const MIN_SIDE = 1600;
const MAX_UPSCALE = 2.5;
export const SCAN_TIMEOUT_MS = 60_000;

export type ScanStep = "chargement" | "lecture";
export type ScanResult = { extraction: CarteGriseExtraction; orientation: 0 | 90 | 180 | 270; durationMs: number; width: number; height: number };
export type ScanOptions = { onProgress?: (step: ScanStep, ratio: number) => void; signal?: AbortSignal; timeoutMs?: number };

export class ScanError extends Error {
  constructor(readonly code: "type" | "taille" | "image" | "moteur" | "delai" | "annule") {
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
  if (!file.type.startsWith("image/")) throw new ScanError("type");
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
  try {
    let bitmap: ImageBitmap;
    try {
      // Respecte l'orientation enregistrée par l'appareil photo (EXIF).
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      throw new ScanError("image");
    }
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

    let best: { extraction: CarteGriseExtraction; orientation: 0 | 90 | 180 | 270 } | null = null;
    const attempts: { rotation: 0 | 90 | 180 | 270; stretch: boolean }[] = ([0, 180, 90, 270] as const).map((rotation) => ({ rotation, stretch: false }));
    for (let i = 0; i < attempts.length; i++) {
      onProgress("lecture", i / (attempts.length + 1));
      const { rotation, stretch } = attempts[i];
      const canvas = prepare(base, rotation, stretch);
      try {
        const r = await Promise.race([worker.recognize(canvas, {}, { blocks: true, text: false }), stopped]);
        const words: OcrWord[] = (r.data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((w) => ({ text: w.text, confidence: w.confidence, bbox: w.bbox })))));
        const extraction = extractCarteGrise(words);
        if (!best || extraction.score > best.extraction.score) best = { extraction, orientation: rotation };
      } catch (e) {
        throw e instanceof ScanError ? e : new ScanError("moteur");
      } finally {
        release(canvas);
      }
      if (best.extraction.score >= 9) break;
      // Après les quatre orientations sans résultat complet : un dernier essai avec contraste renforcé.
      if (i === 3 && best.extraction.score >= 1) attempts.push({ rotation: best.orientation, stretch: true });
    }
    onProgress("lecture", 1);
    const result = best ?? { extraction: extractCarteGrise([]), orientation: 0 as const };
    return { ...result, durationMs: Math.round(performance.now() - t0), width, height };
  } finally {
    finished = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    if (base) release(base);
    await worker?.terminate().catch(() => undefined);
  }
}
