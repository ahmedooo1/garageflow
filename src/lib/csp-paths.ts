/**
 * « stricte » : pages rendues à chaque requête, soit tout le site (application, console, connexion, accueil,
 * validation client). Les scripts ne s'exécutent que s'ils portent le nonce de la requête : un script injecté
 * dans la page (XSS) ne s'exécute pas.
 * « statique » : les seules pages rendues à l'avance (mentions légales). Elles ne peuvent pas porter de nonce ;
 * les scripts d'amorçage de Next y imposent `'unsafe-inline'`. Elles n'affichent aucune donnée de garage.
 * « moteur » : fichiers du moteur de lecture de carte grise (/ocr/). La politique d'un worker est celle de son
 * script : rien d'autre que le moteur lui-même, aucun script en ligne.
 */
export type CspKind = "stricte" | "statique" | "moteur";

/** Pages rendues à l'avance (voir la sortie de `next build`) : à tenir à jour si une page devient statique. */
export const STATIC_PAGES: readonly string[] = ["/cgu", "/confidentialite"];

export function cspKind(pathname: string): CspKind {
  if (pathname.startsWith("/ocr/")) return "moteur";
  return STATIC_PAGES.includes(pathname.replace(/\/+$/, "") || "/") ? "statique" : "stricte";
}

/** Vrai si le document chargé à cette adresse porte la politique stricte (sert à recharger la page après une navigation interne). */
export const isStrictPath = (pathname: string) => cspKind(pathname) === "stricte";
