"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { isStrictPath } from "@/lib/csp-paths";

/**
 * La politique de sécurité du contenu est celle du document chargé, pas de la
 * page affichée. Après une navigation interne depuis une page rendue à
 * l'avance (mentions légales), le site tournerait encore sous la politique de
 * cette page, sans nonce. Dans ce cas, la page est rechargée une fois, pour
 * que le reste du site ne s'exécute que sous sa politique stricte.
 */
export function StrictDocument() {
  const pathname = usePathname();
  useEffect(() => {
    const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (!entry) return;
    let loadedAt: string;
    try {
      loadedAt = new URL(entry.name).pathname;
    } catch {
      return;
    }
    if (!isStrictPath(loadedAt) && isStrictPath(window.location.pathname)) window.location.replace(window.location.href);
  }, [pathname]);
  return null;
}
