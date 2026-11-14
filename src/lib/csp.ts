/** Origine des photos quand elles sont servies par un stockage S3 (URL signées), sinon rien. */
function storageOrigin(env: NodeJS.ProcessEnv): string {
  if (env.STORAGE_DRIVER !== "s3") return "";
  try {
    return env.S3_ENDPOINT ? new URL(env.S3_ENDPOINT).origin : "https://*.amazonaws.com";
  } catch {
    return "";
  }
}

import { type CspKind } from "./csp-paths";

export { cspKind, isStrictPath, STATIC_PAGES, type CspKind } from "./csp-paths";

/**
 * Politique de sécurité du contenu, calculée à l'exécution (le stockage dépend de l'environnement).
 *
 * - `connect-src 'self'` : aucun script, pas même une dépendance compromise, ne peut envoyer une donnée (ou la
 *   photo d'une carte grise) vers un autre serveur que GarageFlow ;
 * - `'wasm-unsafe-eval'` : compilation du moteur WebAssembly, dans le worker seulement, sans autoriser `eval` ;
 * - `style-src 'unsafe-inline'` : quelques attributs `style` de l'application. Une feuille de style injectée ne
 *   peut rien charger hors de GarageFlow (`img-src`, `font-src`), ce qui lui retire son canal de sortie.
 */
export function contentSecurityPolicy(env: NodeJS.ProcessEnv = process.env, options: { kind?: CspKind; nonce?: string } = {}): string {
  const dev = env.NODE_ENV === "development";
  const kind = options.kind ?? "statique";
  if (kind === "moteur") {
    return ["default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join("; ");
  }
  if (kind === "stricte" && !options.nonce) throw new Error("politique stricte : nonce manquant");
  const storage = storageOrigin(env);
  const scripts =
    kind === "stricte"
      ? // 'strict-dynamic' : les modules que charge un script autorisé le sont aussi ; 'self' ne sert qu'aux navigateurs qui l'ignorent.
        `script-src 'self' 'nonce-${options.nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`
      : `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`;
  return [
    "default-src 'self'",
    scripts,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${storage ? ` ${storage}` : ""}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    "media-src 'self' blob:",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    // Paiement : redirection vers Stripe après l'envoi d'un formulaire.
    "form-action 'self' https://checkout.stripe.com https://billing.stripe.com",
  ].join("; ");
}
