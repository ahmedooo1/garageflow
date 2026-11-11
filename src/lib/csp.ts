/** Origine des photos quand elles sont servies par un stockage S3 (URL signées), sinon rien. */
function storageOrigin(env: NodeJS.ProcessEnv): string {
  if (env.STORAGE_DRIVER !== "s3") return "";
  try {
    return env.S3_ENDPOINT ? new URL(env.S3_ENDPOINT).origin : "https://*.amazonaws.com";
  } catch {
    return "";
  }
}

/**
 * Politique de sécurité du contenu, calculée à l'exécution (le stockage dépend
 * de l'environnement). Elle s'applique aussi au script du moteur de lecture
 * de carte grise (/ocr/worker.min.js), donc au worker lui-même :
 *
 * - `connect-src 'self'` : aucun script, pas même une dépendance compromise,
 *   ne peut envoyer une donnée (ou la photo d'une carte grise) vers un autre
 *   serveur que GarageFlow ;
 * - `'wasm-unsafe-eval'` : compilation du moteur WebAssembly, sans autoriser `eval` ;
 * - `'unsafe-inline'` : scripts d'amorçage de Next. Une politique à nonce
 *   imposerait le rendu dynamique de toutes les pages, y compris l'accueil.
 */
export function contentSecurityPolicy(env: NodeJS.ProcessEnv = process.env): string {
  const dev = env.NODE_ENV === "development";
  const storage = storageOrigin(env);
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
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
