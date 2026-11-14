import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import sharp from "sharp";
import { buildReport } from "../scripts/rapport-precision-lib.mjs";
import { devices, expect, test, type Browser, type BrowserContext, type BrowserContextOptions, type Page, type Request } from "@playwright/test";

/*
 * Lecture de la carte grise dans le navigateur, sur des spécimens SYNTHÉTIQUES
 * (tests/fixtures/carte-grise, générés par scripts/generer-specimens-carte-grise.mjs).
 */
const DIR = join(process.cwd(), "tests", "fixtures", "carte-grise");
const truth = JSON.parse(readFileSync(join(DIR, "attendu.json"), "utf8")) as {
  vehicles: Record<string, Record<string, string> & { owner: string[] }>;
  images: Record<string, { vehicle: string | null; variant: string; masked: string[] }>;
};
const FIELDS = ["A", "B", "D.1", "D.2", "D.2.1", "D.3", "E", "P.1", "P.2", "P.3", "P.6"] as const;
const OWNER_WORDS = Object.values(truth.vehicles).flatMap((v) => v.owner.flatMap((o) => o.split(" ").filter((w) => w.length > 3)));
const RUN = Date.now().toString(36);

let customerId = "";
let session: Awaited<ReturnType<BrowserContext["storageState"]>> | undefined;

/** Un seul garage pour tout le fichier : la limite d'inscriptions par adresse IP (10 par heure) vaut pour toute la suite. */
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/register");
  await page.getByLabel("Nom du garage").fill(`Garage Carte Grise ${RUN}`);
  await page.getByLabel("Prénom").fill("Camille");
  await page.locator("#lastName").fill("Lecture");
  await page.getByLabel("Email").fill(`cg-${RUN}@cg-e2e.test`);
  await page.getByLabel("Mot de passe").fill("E2E-CarteGrise-Password-1!");
  await page.getByRole("button", { name: "Créer le garage" }).click();
  await expect(page).toHaveURL(/\/app\/atelier/);
  await page.goto("/app/clients/new");
  await page.getByLabel("Prénom").fill("Jean");
  await page.locator("#lastName").fill("Carte");
  await page.getByLabel("Téléphone").fill("06 12 34 56 78");
  await page.getByRole("button", { name: "Créer le client" }).click();
  await expect(page.getByRole("heading", { name: "Jean Carte" })).toBeVisible();
  customerId = page.url().split("/").pop() ?? "";
  session = await context.storageState();
  await context.close();
});

/** Page connectée au garage du fichier, avec un gabarit d'appareil facultatif. */
async function openPage(browser: Browser, device: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({ ...device, storageState: session });
  return context.newPage();
}

/** Violations de la politique de sécurité du contenu, vues par la page ou écrites dans la console (worker compris). */
async function watch(page: Page): Promise<{ console: string[]; csp: string[] }> {
  const seen = { console: [] as string[], csp: [] as string[] };
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      const w = window as unknown as { __csp?: string[] };
      (w.__csp ??= []).push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  page.on("console", (m) => {
    seen.console.push(m.text());
    if (/content security policy/i.test(m.text())) seen.csp.push(m.text());
  });
  return seen;
}
const pageViolations = (page: Page) => page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);

/** Coche « vérifié sur la carte » partout où l'écran le demande. */
async function confirmAll(page: Page) {
  for (const k of FIELDS) {
    const box = page.getByLabel(`${k} vérifié sur la carte`);
    if (await box.isVisible()) await box.check();
  }
}

async function scan(page: Page, file: string) {
  await page.getByLabel("Importer une image de carte grise").setInputFiles(join(DIR, file));
  const region = page.getByRole("region", { name: "Lecture de la carte grise" });
  const failure = page.getByText(/n'a pas pu être lue/);
  await expect(region.or(failure)).toBeVisible({ timeout: 60_000 });
  return (await region.isVisible()) ? region : null;
}

const IMAGE_MAGIC = [Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from([0xff, 0xd8, 0xff])];
function carriesImage(req: Request): boolean {
  const body = req.postDataBuffer();
  if (!body) return false;
  return body.length > 150_000 || IMAGE_MAGIC.some((m) => body.includes(m)) || /multipart\/form-data[\s\S]*filename=/i.test(body.toString("latin1"));
}

function countFiles(dir: string): number {
  if (!existsSync(dir)) return 0;
  return readdirSync(dir).reduce((n, f) => (statSync(join(dir, f)).isDirectory() ? n + countFiles(join(dir, f)) : n + 1), 0);
}

test.describe.configure({ mode: "serial" });

test("lecture, vérification explicite, enregistrement : rien n'est envoyé, conservé ni journalisé", async ({ browser }) => {
  const page = await openPage(browser);
  const seen = await watch(page);
  const response = await page.goto(`/app/vehicules/new?customerId=${customerId}`);
  const csp = response?.headers()["content-security-policy"] ?? "";
  expect(csp).toContain("connect-src 'self'");
  expect(csp).not.toContain("'unsafe-eval'");
  // Scripts autorisés par nonce : pas de script en ligne libre sur la page où la carte est lue.
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]{20,}' 'strict-dynamic';/);
  expect(csp).not.toContain("'unsafe-inline' 'wasm");
  expect(csp.split("; ").find((d) => d.startsWith("script-src"))).not.toContain("unsafe-inline");
  const storageDir = join(process.cwd(), process.env.STORAGE_LOCAL_DIR ?? "storage");
  const filesBefore = countFiles(storageDir);

  const requests: Request[] = [];
  page.on("request", (r) => requests.push(r));

  const region = await scan(page, "peugeot-nominal.png");
  expect(region).not.toBeNull();
  await expect(page.getByLabel("D.1 Marque")).toHaveValue("PEUGEOT");
  await expect(page.getByLabel("E VIN")).toHaveValue("VF3LBYHZPMS000001");

  // Aucun score, aucun pourcentage, aucun mot qui évoque la netteté ou une garantie d'exactitude.
  await expect(region!).toContainText("l'absence d'alerte n'est pas une garantie");
  await expect(region!).toContainText("Seule la carte grise fait foi");
  await expect(page.getByTestId("cg-niveau-D.1")).toHaveText("Lu par le logiciel, à comparer avec la carte");
  await expect(region!).not.toContainText(/fiable|certifi|netteté|lecture nette|confiance|%/i);

  // Rien n'est repris avant confirmation, et la confirmation est explicite, rubrique par rubrique.
  const report = page.getByRole("button", { name: "Reporter dans le formulaire" });
  await expect(page.locator("#make")).toHaveValue("");
  await expect(report).toBeDisabled();
  await expect(page.getByTestId("cg-reste")).toContainText(/Reste à vérifier sur la carte : A, .*E/);
  // L'immatriculation, bien que lue sans alerte, doit être confirmée ; la cocher seule ne suffit pas.
  await expect(page.getByTestId("cg-niveau-A")).toHaveText("Lu par le logiciel, à comparer avec la carte");
  await expect(page.getByText("Vérifié sur la carte (obligatoire)")).toHaveCount(2);
  await page.getByLabel("A vérifié sur la carte").check();
  await expect(report).toBeDisabled();
  // Une valeur retapée vaut vérification.
  await page.getByLabel("D.3 Dénomination commerciale").fill("308 SW");
  await expect(page.getByTestId("cg-niveau-D.3")).toContainText("Saisi par vous");
  await confirmAll(page);
  await expect(report).toBeEnabled();
  await report.click();
  await expect(page.getByText(/reportées dans le formulaire/)).toBeVisible();
  await expect(page.locator("#plate")).toHaveValue("AB-123-CD");
  await expect(page.locator("#make")).toHaveValue("Peugeot");
  await expect(page.locator("#model")).toHaveValue("308 SW");
  await expect(page.locator("#fuel")).toHaveValue("DIESEL");
  await expect(page.locator("#firstRegistrationDate")).toHaveValue("2021-03-12");
  await expect(page.locator("#cnit")).toHaveValue("M10PGTVP0025671");
  await page.getByLabel("Kilométrage").fill("45200");
  await page.getByRole("button", { name: "Créer le véhicule" }).click();
  await expect(page.getByRole("heading", { name: /Peugeot 308 SW/ })).toBeVisible();
  await expect(page.getByText(/Caractéristiques : Carte grise \(lecture locale, vérifiée par l'utilisateur\)/)).toBeVisible();
  await expect(page.getByText("M10PGTVP0025671")).toBeVisible();
  await expect(page.getByText("1499 cm³")).toBeVisible();

  // 1. Réseau : uniquement l'application elle-même, et aucune image dans aucune requête.
  const hosts = new Set(requests.map((r) => new URL(r.url()).hostname));
  expect([...hosts]).toEqual(["localhost"]);
  expect(requests.filter(carriesImage).map((r) => r.url())).toEqual([]);
  for (const r of requests) {
    const body = r.postDataBuffer()?.toString("utf8") ?? "";
    for (const w of OWNER_WORDS) expect(body, `requête ${r.url()} : ${w}`).not.toContain(w);
  }
  expect(requests.some((r) => r.url().includes("/ocr/lang/fra.traineddata.gz"))).toBe(true);

  // 2. Serveur : aucun fichier écrit, aucune photo, rien du titulaire en base.
  expect(countFiles(storageDir)).toBe(filesBefore);
  const prisma = new PrismaClient();
  try {
    const vehicle = await prisma.vehicle.findFirstOrThrow({ where: { customerId, plate: "AB123CD" }, include: { garage: { include: { photos: true } } } });
    expect(vehicle.garage.photos).toHaveLength(0);
    const stored = JSON.stringify(vehicle);
    for (const w of OWNER_WORDS) expect(stored).not.toContain(w);
    // Journal d'audit du garage : ni titulaire, ni texte lu.
    const audit = JSON.stringify(await prisma.auditLog.findMany({ where: { garageId: vehicle.garageId } }));
    for (const w of OWNER_WORDS) expect(audit).not.toContain(w);
  } finally {
    await prisma.$disconnect();
  }

  // 3. Navigateur : ni stockage local, ni base IndexedDB, ni cache, ni trace dans la console.
  const browserState = await page.evaluate(async () => ({
    local: JSON.stringify(localStorage),
    session: JSON.stringify(sessionStorage),
    idb: (await indexedDB.databases()).map((d) => d.name),
    caches: await caches.keys(),
  }));
  // Seule base tolérée : celle du serveur de développement de Next (absente en production).
  expect(browserState.idb.filter((n) => n !== "__next_debug_channel")).toEqual([]);
  expect(browserState.caches).toEqual([]);
  const consoleText = seen.console.join("\n");
  for (const w of [...OWNER_WORDS, "VF3LBYHZPMS000001", "M10PGTVP0025671"]) {
    expect(browserState.local + browserState.session, w).not.toContain(w);
    expect(consoleText, `console : ${w}`).not.toContain(w);
  }

  // 4. Politique de sécurité du contenu : respectée, moteur de lecture compris.
  expect(seen.csp).toEqual([]);
  expect(await pageViolations(page)).toEqual([]);
});

test("valeur non valide : jamais corrigée automatiquement, et le report est bloqué", async ({ browser }) => {
  const page = await openPage(browser);
  await page.goto(`/app/vehicules/new?customerId=${customerId}`);
  await scan(page, "peugeot-nominal.png");
  await confirmAll(page);
  const report = page.getByRole("button", { name: "Reporter dans le formulaire" });
  await expect(report).toBeEnabled();

  // Un VIN avec des O : refusé tel quel, pas transformé en zéros.
  await page.getByLabel("E VIN").fill("VF3LBYHZPMSOOOOO1");
  await expect(page.getByText("Valeur non valide : contient I, O ou Q, qui n'existent pas dans un VIN.", { exact: false })).toBeVisible();
  await expect(page.getByLabel("E VIN")).toHaveValue("VF3LBYHZPMSOOOOO1");
  await expect(report).toBeDisabled();
  await expect(page.getByTestId("cg-reste")).toHaveText("À corriger : E.");

  await page.getByLabel("B Date de 1re immatriculation").fill("31/02/2021");
  await expect(page.getByTestId("cg-reste")).toHaveText("À corriger : B, E.");

  // Vider un champ est permis : il ne sera simplement pas reporté.
  await page.getByLabel("E VIN").fill("");
  await page.getByLabel("B Date de 1re immatriculation").fill("12/03/2021");
  await expect(report).toBeEnabled();
  await report.click();
  await expect(page.locator("#vin")).toHaveValue("");
  await expect(page.locator("#make")).toHaveValue("Peugeot");

  // Le serveur refuse aussi un VIN impossible saisi à la main.
  await page.locator("#vin").fill("VF3LBYHZPMSOOOOO1");
  await page.getByRole("button", { name: "Créer le véhicule" }).click();
  await expect(page.getByText(/VIN invalide/).first()).toBeVisible();
});

test("protocole de mesure : relevé sans aucune valeur, deux méthodes comparées, rapport par rubrique, sur tous les spécimens", async ({ browser }) => {
  test.setTimeout(900_000);
  const page = await openPage(browser);
  await page.goto(`/app/vehicules/new?customerId=${customerId}&mesure=1`);
  const requests: Request[] = [];
  page.on("request", (r) => requests.push(r));
  const cards = Object.entries(truth.images).filter(([, meta]) => meta.vehicle);

  for (const [file, meta] of cards) {
    await page.getByLabel("Importer une image de carte grise").setInputFiles(join(DIR, file));
    const region = page.getByRole("region", { name: "Lecture de la carte grise" });
    await expect(region).toBeVisible({ timeout: 180_000 });
    const expected = truth.vehicles[meta.vehicle!];
    // Zone du titulaire : rien n'en paraît à l'écran, pour aucune des deux méthodes (valeurs, lectures rejetées, seconde méthode).
    const shown = (await region.innerText()) + " " + (await region.locator("input").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value).join(" ")));
    for (const w of OWNER_WORDS) expect(shown, `${file} : ${w}`).not.toContain(w);
    for (const k of FIELDS) {
      const input = page.locator(`[id="cg-${k}"]`);
      const got = (await input.inputValue()).trim();
      // Une rubrique masquée sur l'image n'est jamais devinée.
      if (meta.masked.includes(k)) expect(got, `${file} ${k} masqué`).toBe("");
      // L'opérateur corrige l'écran pour qu'il reproduise la carte.
      if (got !== (expected[k] ?? "")) await input.fill(expected[k] ?? "");
    }
    // Conditions de prise de vue : listes fermées, choisies par l'opérateur.
    await page.getByLabel("Éclairage").selectOption(meta.variant === "sombre" ? "faible" : "atelier");
    await page.getByLabel("Format de la carte").selectOption(meta.vehicle === "clio_fni" ? "ancien" : "actuel");
    await page.getByRole("button", { name: /Enregistrer la mesure de la carte/ }).click();
  }
  await expect(page.getByTestId("cg-releve")).toHaveText(`Relevé : ${cards.length} cartes`);

  // Mémoire : après toutes ces lectures, aucun moteur de lecture ne reste en vie.
  expect(page.workers()).toHaveLength(0);

  // En mode relevé : aucun véhicule créé, aucune requête d'écriture.
  expect(requests.filter((r) => r.method() !== "GET").map((r) => r.url())).toEqual([]);
  // Le relevé reste dans l'onglet (sessionStorage), sans aucune valeur lue.
  const stored = await page.evaluate(() => JSON.stringify(sessionStorage) + JSON.stringify(localStorage));

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Télécharger le relevé (CSV)" }).click()]);
  mkdirSync("test-results", { recursive: true });
  await download.saveAs("test-results/releve-carte-grise.csv");
  const csv = readFileSync("test-results/releve-carte-grise.csv", "utf8");

  // Le relevé ne contient aucune valeur lue : ni plaque, ni VIN, ni marque, ni titulaire ; ni date, ni appareil.
  for (const v of Object.values(truth.vehicles)) {
    for (const secret of [v.A, v.E, v["D.1"], v["D.2.1"], ...v.owner.flatMap((o) => o.split(" ").filter((w) => w.length > 3))]) {
      expect(csv, secret).not.toContain(secret);
      expect(stored, secret).not.toContain(secret);
    }
  }
  expect(csv).not.toMatch(/Mozilla|Chrome|\d{4}-\d{2}-\d{2}/);
  expect(csv.split("\n")[0]).toBe("carte;methode;rubrique;resultat;lecture;score_moteur;reserves;orientation;duree_ms;mpx;zone_titulaire;source;type;eclairage;etat;format;titulaire_repris");

  const summary = (m: "physique" | "logique") => {
    const r = buildReport([csv], { methode: m });
    writeFileSync(`test-results/rapport-precision-carte-grise-${m}.md`, r.markdown);
    console.log(JSON.stringify({ methode: m, cartes: r.cards, ...r.total, titulaire: r.titulaire, dureeMediane: r.markdown.match(/médiane, maximum\) \| (\d+) ms/)?.[1], parRubrique: Object.fromEntries(Object.entries(r.perField).map(([k, t]) => [k, `${(t as { exact: number }).exact}/${(t as { presentes: number }).presentes}`])) }));
    return r;
  };
  const physical = summary("physique");
  const logical = summary("logique");

  // Critères bloquants, pour chacune des deux méthodes : aucune valeur fausse sans alerte, aucune donnée du titulaire.
  for (const r of [physical, logical]) {
    expect(r.cards).toBe(cards.length);
    expect(r.total.fauxSansAlerte, r.methode).toBe(0);
    expect(r.titulaire, r.methode).toBe(0);
  }
  // L'exclusion physique de la zone du titulaire ne dégrade pas la lecture des rubriques techniques.
  expect(physical.total.exact).toBeGreaterThanOrEqual(logical.total.exact - 2);
  expect(physical.total.faux).toBeLessThanOrEqual(logical.total.faux);
  // Cartes nettes, quelle que soit l'orientation : lues presque entièrement par la méthode de l'application.
  const rows = csv.trim().split("\n").slice(1).map((l) => l.split(";")).filter((r) => r[1] === "physique");
  console.log(JSON.stringify({ zoneTitulaireMasquee: `${physical.masquee}/${physical.cards}` }));
  cards.forEach(([file, meta], i) => {
    if (meta.variant !== "nominal" && !meta.variant.startsWith("rot")) return;
    const mine = rows.filter((r) => r[0] === String(i + 1) && r[3] !== "vide");
    expect(mine.filter((r) => r[3] === "exact").length / mine.length, file).toBeGreaterThanOrEqual(0.8);
  });
});

test("mode relevé : absent sans « ?mesure=1 », et jamais de report dans le formulaire quand il est actif", async ({ browser }) => {
  const page = await openPage(browser);
  await page.goto(`/app/vehicules/new?customerId=${customerId}&mesure=oui`);
  await scan(page, "peugeot-nominal.png");
  await expect(page.getByRole("button", { name: "Reporter dans le formulaire" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Enregistrer la mesure/ })).toHaveCount(0);

  await page.goto(`/app/vehicules/new?customerId=${customerId}&mesure=1`);
  await scan(page, "peugeot-nominal.png");
  await expect(page.getByRole("button", { name: /Enregistrer la mesure/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reporter dans le formulaire" })).toHaveCount(0);
  await expect(page.locator("#make")).toHaveValue("");
});

test("masquage physique : le nom et l'adresse du titulaire n'atteignent pas le moteur de lecture", async ({ browser }) => {
  test.setTimeout(300_000);
  const page = await openPage(browser);
  // Tout ce que le moteur renvoie à la page est capté : c'est la totalité du texte qu'il a reconnu.
  await page.addInitScript(() => {
    const w = window as unknown as { __moteur: string[]; Worker: typeof Worker };
    w.__moteur = [];
    const Native = w.Worker;
    w.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", (e) => {
          try {
            w.__moteur.push(JSON.stringify(e.data));
          } catch {
            // message non sérialisable : sans texte
          }
        });
      }
    };
  });
  await page.goto(`/app/vehicules/new?customerId=${customerId}`);
  const ownerOf = (file: string) => truth.vehicles[truth.images[file].vehicle!].owner.flatMap((o) => o.split(" ").filter((w) => w.length > 3));
  const outcome: Record<string, string> = {};
  const cards = Object.entries(truth.images).filter(([, meta]) => meta.vehicle);
  for (const [file, meta] of cards) {
    await page.evaluate(() => ((window as unknown as { __moteur: string[] }).__moteur = []));
    const region = await scan(page, file);
    const engine = (await page.evaluate(() => (window as unknown as { __moteur: string[] }).__moteur)).join("\n");
    // Le titre du spécimen porte lui aussi le mot « TESTS » : seul le titulaire est recherché.
    const seen = ownerOf(file).filter((w) => w !== "TESTS" && engine.includes(w));
    // Titulaires fictifs des spécimens : les nommer dans le rapport de test ne divulgue rien.
    outcome[file] = seen.length ? `titulaire lu par le moteur : ${seen.join(", ")}` : "titulaire non lu";
    // Témoin : sur une carte lisible, la capture contient bien les rubriques techniques.
    if (meta.variant === "nominal") {
      expect(region, file).not.toBeNull();
      // (Comparaison par booléen : en cas d'échec, le texte reconnu n'est pas recopié dans le rapport de test.)
      expect(engine.includes(truth.vehicles[meta.vehicle!]["D.1"]), `${file} : marque absente de la capture`).toBe(true);
      expect(engine.includes(truth.vehicles[meta.vehicle!]["D.2.1"]), `${file} : CNIT absent de la capture`).toBe(true);
    }
    // À l'écran, rien du titulaire, quelle que soit la photo.
    if (region) for (const w of ownerOf(file)) expect(await region.innerText(), `${file} : ${w}`).not.toContain(w);
    if (region) await page.getByRole("button", { name: "Ignorer et saisir manuellement" }).click();
  }
  console.log(JSON.stringify({ masquage: outcome }));
  // Cartes lisibles, droites ou inclinées, adresse sur une ou plusieurs lignes, quelle que soit l'orientation : rien du titulaire n'est lu.
  for (const [file, meta] of cards) {
    if (["nominal", "rot90", "rot180", "rot270", "incline", "jpeg_q30", "cache"].includes(meta.variant)) expect(outcome[file], file).toBe("titulaire non lu");
  }
});

test("photos de téléphone : HEIC non lisible, photo démesurée, photo de 48 millions de pixels", async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await openPage(browser);
  await page.goto(`/app/vehicules/new?customerId=${customerId}`);
  const input = page.getByLabel("Importer une image de carte grise");

  // HEIC : Chromium ne sait pas l'ouvrir ; le message dit quoi faire, et la saisie reste possible.
  await input.setInputFiles({ name: "IMG_0042.HEIC", mimeType: "image/heic", buffer: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.alloc(64)]) });
  await expect(page.getByText("Cette photo est au format HEIC", { exact: false })).toBeVisible();
  await expect(page.getByText("Le plus compatible", { exact: false })).toBeVisible();
  await expect(page.locator("#make")).toBeEditable();

  // 81 millions de pixels : refusée d'après son en-tête, avant tout décodage (réponse immédiate).
  const huge = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: "#fff" } }).png({ compressionLevel: 9 }).toBuffer();
  const t0 = Date.now();
  await input.setInputFiles({ name: "geante.png", mimeType: "image/png", buffer: huge });
  await expect(page.getByText("Photo trop grande pour être lue sur un téléphone", { exact: false })).toBeVisible();
  expect(Date.now() - t0).toBeLessThan(5000);
  expect(page.workers()).toHaveLength(0);

  // 48 millions de pixels (8000 × 6000), comme un téléphone récent en pleine définition : lue après réduction.
  const big = await sharp(join(DIR, "peugeot-nominal.png")).resize(8000, 5000).extend({ bottom: 1000, background: "#b9b2a6" }).jpeg({ quality: 82 }).toBuffer();
  await input.setInputFiles({ name: "photo-48mpx.jpg", mimeType: "image/jpeg", buffer: big });
  await expect(page.getByRole("region", { name: "Lecture de la carte grise" })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByLabel("A Immatriculation")).toHaveValue("AB-123-CD");
  await expect(page.getByLabel("E VIN")).toHaveValue("VF3LBYHZPMS000001");
  await expect.poll(() => page.workers().length).toBe(0);
  console.log(JSON.stringify({ photo48Mpx: `${(big.length / 1e6).toFixed(1)} Mo` }));
});

test("photo sans carte grise, fichier qui n'est pas une image, lecture annulée : la saisie manuelle reste entière", async ({ browser }) => {
  const page = await openPage(browser);
  await page.goto(`/app/vehicules/new?customerId=${customerId}`);
  expect(await scan(page, "aucun-document.png")).toBeNull();
  await expect(page.getByText(/saisissez les informations manuellement/)).toBeVisible();

  await page.getByLabel("Importer une image de carte grise").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("pas une image") });
  await expect(page.getByText("Ce fichier n'est pas une image.", { exact: false })).toBeVisible();

  // Annulation en cours de lecture : pas d'écran de vérification, pas d'erreur, l'interface reste disponible.
  await page.getByLabel("Importer une image de carte grise").setInputFiles(join(DIR, "peugeot-incline.png"));
  await page.getByRole("button", { name: "Annuler la lecture" }).click();
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Lecture de la carte grise" })).toHaveCount(0);
  await expect(page.getByLabel("Importer une image de carte grise")).toBeEnabled();
  // Le moteur lancé puis annulé est bien arrêté.
  await expect.poll(() => page.workers().length).toBe(0);

  await page.locator("#plate").fill("MN-987-PQ");
  await page.locator("#make").fill("Fiat");
  await page.locator("#model").fill("Panda");
  await page.getByRole("button", { name: "Créer le véhicule" }).click();
  await expect(page.getByRole("heading", { name: /Fiat Panda/ })).toBeVisible();
  await expect(page.getByText(/Caractéristiques : saisie manuelle/)).toBeVisible();
});

test("sur téléphone : appareil photo proposé, vérification au doigt, aucun défilement horizontal", async ({ browser }) => {
  // Gabarit iPhone 13 (taille, tactile, densité), avec le moteur Chromium du projet.
  const { defaultBrowserType: _ignored, ...iphone } = devices["iPhone 13"];
  void _ignored;
  const page = await openPage(browser, iphone);
  await page.goto(`/app/vehicules/new?customerId=${customerId}`);
  await expect(page.getByLabel("Photographier la carte grise")).toHaveAttribute("capture", "environment");
  await expect(page.getByText("Photographier la carte grise", { exact: true })).toBeVisible();
  await scan(page, "peugeot-rot90.png");
  await expect(page.getByLabel("A Immatriculation")).toHaveValue("AB-123-CD");
  // Cases à cocher utilisables au doigt (44 px au moins), clavier numérique pour les nombres.
  const box = await page.getByLabel("A vérifié sur la carte").locator("xpath=..").boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect(page.getByLabel("P.2 Puissance nette (kW)")).toHaveAttribute("inputmode", "numeric");
  await page.getByLabel("A vérifié sur la carte").tap();
  await expect(page.getByLabel("A vérifié sur la carte")).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Ignorer et saisir manuellement" }).tap();
  await expect(page.locator("#make")).toBeEditable();
});

test("politique de sécurité du contenu : présente et respectée sur les pages de l'application", async ({ browser }) => {
  const page = await openPage(browser);
  const seen = await watch(page);
  for (const path of ["/", "/login", "/app/atelier", "/app/clients", "/app/vehicules", "/app/dossiers", "/app/dossiers/new", "/app/equipe", "/app/parametres", "/app/abonnement", `/app/clients/${customerId}`]) {
    const res = await page.goto(path);
    expect(res?.headers()["content-security-policy"], path).toContain("default-src 'self'");
    await page.waitForLoadState("networkidle");
    expect(await pageViolations(page), path).toEqual([]);
  }
  expect(seen.csp).toEqual([]);
  // Le script du moteur de lecture porte sa propre politique, plus étroite : elle s'applique au worker.
  const worker = await page.request.get("/ocr/worker.min.js");
  expect(worker.headers()["content-security-policy"]).toBe("default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  expect(worker.headers()["cross-origin-resource-policy"]).toBe("same-origin");
});

/** Injection type d'une faille XSS : un gestionnaire d'événement en ligne. Rend vrai s'il s'est exécuté. */
async function injectedScriptRuns(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const w = window as unknown as { __xss?: number };
    delete w.__xss;
    const holder = document.createElement("div");
    holder.innerHTML = '<img src="/image-introuvable.png" onerror="window.__xss = 1">';
    document.body.append(holder);
    await new Promise((r) => setTimeout(r, 1000));
    holder.remove();
    return w.__xss === 1;
  });
}
const scriptSrc = (csp: string | undefined) => (csp ?? "").split("; ").find((d) => d.startsWith("script-src")) ?? "";
const loadedAt = (page: Page) => page.evaluate(() => new URL((performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).name).pathname);

test("politique à nonce : un script injecté ne s'exécute pas, sur l'application comme sur les pages publiques", async ({ browser }) => {
  const page = await openPage(browser);
  const nonces = new Set<string>();
  for (const path of [`/app/vehicules/new?customerId=${customerId}`, "/app/atelier", "/app/atelier"]) {
    const res = await page.goto(path);
    const directive = scriptSrc(res?.headers()["content-security-policy"]);
    expect(directive, path).toMatch(/^script-src 'self' 'nonce-[A-Za-z0-9+/=]{20,}' 'strict-dynamic'$/);
    nonces.add(directive);
    expect(res?.headers()["cross-origin-opener-policy"]).toBe("same-origin");
    expect(await injectedScriptRuns(page), path).toBe(false);
  }
  // Un nonce neuf à chaque requête.
  expect(nonces.size).toBe(3);

  // Pages publiques, sans session : même protection.
  const visitor = await (await browser.newContext()).newPage();
  for (const path of ["/", "/login", "/register"]) {
    const res = await visitor.goto(path);
    expect(scriptSrc(res?.headers()["content-security-policy"]), path).toMatch(/'nonce-[A-Za-z0-9+/=]{20,}' 'strict-dynamic'$/);
    expect(await injectedScriptRuns(visitor), path).toBe(false);
  }

  // Mentions légales, rendues à l'avance : pas de nonce possible. Témoin que l'injection de test s'exécute bien sans la protection.
  const legal = await visitor.goto("/cgu");
  expect(scriptSrc(legal?.headers()["content-security-policy"])).toBe("script-src 'self' 'unsafe-inline'");
  expect(await injectedScriptRuns(visitor)).toBe(true);

  // Navigation interne depuis une page statique : la page d'arrivée est rechargée pour passer sous la politique stricte.
  await visitor.goto("/cgu");
  await visitor.locator('header a[href="/login"]').first().click();
  await expect(visitor).toHaveURL(/\/login/);
  await expect.poll(() => loadedAt(visitor).catch(() => "")).toBe("/login");
  await expect(visitor.getByLabel("Email")).toBeVisible();
  expect(await injectedScriptRuns(visitor)).toBe(false);

  // Adresse inconnue : politique stricte aussi, et la page d'erreur reste lisible.
  const missing = await visitor.goto("/page-qui-n-existe-pas");
  expect(missing?.status()).toBe(404);
  expect(scriptSrc(missing?.headers()["content-security-policy"])).toContain("'nonce-");
  await expect(visitor.locator("body")).toContainText(/404|introuvable/i);
});
