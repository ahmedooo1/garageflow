import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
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
  const storageDir = join(process.cwd(), process.env.STORAGE_LOCAL_DIR ?? "storage");
  const filesBefore = countFiles(storageDir);

  const requests: Request[] = [];
  page.on("request", (r) => requests.push(r));

  const region = await scan(page, "peugeot-nominal.png");
  expect(region).not.toBeNull();
  await expect(page.getByLabel("D.1 Marque")).toHaveValue("PEUGEOT");
  await expect(page.getByLabel("E VIN")).toHaveValue("VF3LBYHZPMS000001");

  // La netteté n'est pas présentée comme une garantie.
  await expect(region!).toContainText("le pourcentage mesure la netteté, pas l'exactitude");
  await expect(region!).toContainText("Seule la carte grise fait foi");
  await expect(page.getByTestId("cg-niveau-D.1")).toContainText("Lecture nette");
  await expect(region!).not.toContainText(/fiable|garanti|certifi/i);

  // Rien n'est repris avant confirmation, et la confirmation est explicite, rubrique par rubrique.
  const report = page.getByRole("button", { name: "Reporter dans le formulaire" });
  await expect(page.locator("#make")).toHaveValue("");
  await expect(report).toBeDisabled();
  await expect(page.getByTestId("cg-reste")).toContainText(/Reste à vérifier sur la carte : A, .*E/);
  // L'immatriculation, bien que lue nettement, doit être confirmée ; la cocher seule ne suffit pas.
  await expect(page.getByTestId("cg-niveau-A")).toContainText("Lecture nette");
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

test("protocole de mesure : relevé sans aucune valeur, rapport par rubrique, sur tous les spécimens", async ({ browser }) => {
  test.setTimeout(600_000);
  const page = await openPage(browser);
  await page.goto(`/app/vehicules/new?customerId=${customerId}&mesure=1`);
  const requests: Request[] = [];
  page.on("request", (r) => requests.push(r));
  const cards = Object.entries(truth.images).filter(([, meta]) => meta.vehicle);

  for (const [file, meta] of cards) {
    await page.getByLabel("Importer une image de carte grise").setInputFiles(join(DIR, file));
    await expect(page.getByRole("region", { name: "Lecture de la carte grise" })).toBeVisible({ timeout: 60_000 });
    const expected = truth.vehicles[meta.vehicle!];
    for (const k of FIELDS) {
      const input = page.locator(`[id="cg-${k}"]`);
      const got = (await input.inputValue()).trim();
      // Une rubrique masquée sur l'image n'est jamais devinée.
      if (meta.masked.includes(k)) expect(got, `${file} ${k} masqué`).toBe("");
      // L'opérateur corrige l'écran pour qu'il reproduise la carte.
      if (got !== (expected[k] ?? "")) await input.fill(expected[k] ?? "");
    }
    await page.getByRole("button", { name: /Enregistrer la mesure de la carte/ }).click();
  }
  await expect(page.getByTestId("cg-releve")).toHaveText(`Relevé : ${cards.length} cartes`);

  // Mémoire : après dix-sept lectures, aucun moteur de lecture ne reste en vie.
  expect(page.workers()).toHaveLength(0);

  // En mode relevé : aucun véhicule créé, aucune requête d'écriture.
  expect(requests.filter((r) => r.method() !== "GET").map((r) => r.url())).toEqual([]);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Télécharger le relevé (CSV)" }).click()]);
  mkdirSync("test-results", { recursive: true });
  await download.saveAs("test-results/releve-carte-grise.csv");
  const csv = readFileSync("test-results/releve-carte-grise.csv", "utf8");

  // Le relevé ne contient aucune valeur lue : ni plaque, ni VIN, ni marque, ni titulaire.
  for (const v of Object.values(truth.vehicles)) {
    for (const secret of [v.A, v.E, v["D.1"], v["D.2.1"], ...v.owner.flatMap((o) => o.split(" ").filter((w) => w.length > 3))]) expect(csv, secret).not.toContain(secret);
  }

  const report = buildReport([csv]);
  writeFileSync("test-results/rapport-precision-carte-grise.md", report.markdown);
  console.log(JSON.stringify({ cartes: report.cards, ...report.total, parRubrique: Object.fromEntries(Object.entries(report.perField).map(([k, t]) => [k, `${(t as { exact: number }).exact}/${(t as { presentes: number }).presentes}`])) }));

  // Critère bloquant : aucune valeur fausse présentée en « lecture nette ».
  expect(report.cards).toBe(cards.length);
  expect(report.total.fauxNette).toBe(0);
  // Cartes nettes, quelle que soit l'orientation : lues presque entièrement.
  const rows = csv.trim().split("\n").slice(1).map((l) => l.split(";"));
  cards.forEach(([file, meta], i) => {
    if (meta.variant !== "nominal" && !meta.variant.startsWith("rot")) return;
    const mine = rows.filter((r) => r[0] === String(i + 1) && r[2] !== "vide");
    expect(mine.filter((r) => r[2] === "exact").length / mine.length, file).toBeGreaterThanOrEqual(0.8);
  });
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
  // Le script du moteur de lecture porte la même politique : elle s'applique au worker.
  const worker = await page.request.get("/ocr/worker.min.js");
  expect(worker.headers()["content-security-policy"]).toContain("connect-src 'self'");
});
