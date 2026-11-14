/**
 * Lance GarageFlow sur cet ordinateur pour les essais de lecture de carte
 * grise sur de vrais téléphones, en mode relevé. Rien n'est déployé : le
 * téléphone se connecte à cet ordinateur par le Wi-Fi du garage.
 *
 *   node scripts/essais-carte-grise.mjs
 *
 * Le script :
 *  - refuse de démarrer si la base de données n'est pas sur cet ordinateur ;
 *  - applique les migrations à cette base locale ;
 *  - démarre l'application avec le mode relevé accordé (CARTE_GRISE_MESURE=1) ;
 *  - affiche l'adresse à ouvrir sur le téléphone.
 *
 * Mode développement, volontairement : en mode production le cookie de
 * session exige HTTPS, que cet ordinateur n'offre pas sur le réseau local.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";

const port = process.env.PORT ?? "3000";
const shell = process.platform === "win32";

function stop(message) {
  console.error(`\nArrêt : ${message}\n`);
  process.exit(1);
}

/** Valeur d'une variable : l'environnement d'abord, puis le fichier .env. */
function setting(name) {
  if (process.env[name]) return process.env[name];
  if (!existsSync(".env")) return undefined;
  const line = readFileSync(".env", "utf8").split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, "");
}

const database = setting("DATABASE_URL");
if (!database) stop("DATABASE_URL introuvable. Copiez .env.example en .env et renseignez une base PostgreSQL locale.");
let host;
try {
  host = new URL(database).hostname;
} catch {
  stop("DATABASE_URL illisible.");
}
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
  stop(`la base de données est sur « ${host} ». Par sécurité, les essais ne se lancent que sur une base locale (localhost) : jamais sur la production.`);
}

const addresses = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i && i.family === "IPv4" && !i.internal)
  .map((i) => i.address);
if (!addresses.length) stop("aucune adresse de réseau local. Connectez cet ordinateur au Wi-Fi du garage.");

console.log("\nMise à jour de la base locale…");
const migrate = spawnSync("pnpm", ["exec", "prisma", "migrate", "deploy"], { stdio: "inherit", shell });
if (migrate.status !== 0) stop("les migrations n'ont pas pu être appliquées à la base locale.");
const copy = spawnSync("node", ["scripts/copier-ocr.mjs"], { stdio: "inherit", shell });
if (copy.status !== 0) stop("le moteur de lecture n'a pas pu être copié.");

console.log("\n────────────────────────────────────────────────────────────");
console.log("Essais de lecture de carte grise : mode relevé");
console.log("Téléphone et ordinateur sur le même Wi-Fi. Sur le téléphone, ouvrir :\n");
for (const a of addresses) console.log(`    http://${a}:${port}/app/vehicules/new?mesure=1`);
console.log("\nPremière fois : créer un compte de test sur  /register  (même adresse, sans la fin).");
console.log("Arrêt : Ctrl + C. Aucune photo ni aucune valeur lue ne quitte le téléphone.");
console.log("────────────────────────────────────────────────────────────\n");

const dev = spawn("pnpm", ["exec", "next", "dev", "-H", "0.0.0.0", "-p", port], {
  stdio: "inherit",
  shell,
  env: { ...process.env, CARTE_GRISE_MESURE: "1", ESSAIS_ORIGINES: addresses.join(",") },
});
dev.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => dev.kill(signal));
