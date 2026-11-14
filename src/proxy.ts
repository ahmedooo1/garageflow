import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, cspKind } from "@/lib/csp";

const SESSION_COOKIE = "gf_session";

/**
 * Vérification optimiste : redirige vers /login si aucun cookie de session.
 * La vérification réelle (session en base, rôle) est faite dans les layouts,
 * pages et actions serveur.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hasCookie = Boolean(request.cookies.get(SESSION_COOKIE)?.value);

  // /admin : sans cookie, rien n'est rendu. Le rôle plateforme est vérifié dans chaque page.
  if ((pathname.startsWith("/app") || pathname === "/admin" || pathname.startsWith("/admin/")) && !hasCookie) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname !== "/app" ? `?next=${encodeURIComponent(pathname)}` : "";
    return NextResponse.redirect(url);
  }

  const kind = cspKind(pathname);
  let response: NextResponse;
  let policy: string;
  if (kind === "stricte") {
    // Un nonce par requête : Next le lit dans l'en-tête de la requête et le pose sur ses propres scripts.
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))));
    policy = contentSecurityPolicy(process.env, { kind, nonce });
    const headers = new Headers(request.headers);
    headers.set("x-nonce", nonce);
    headers.set("Content-Security-Policy", policy);
    response = NextResponse.next({ request: { headers } });
  } else {
    policy = contentSecurityPolicy(process.env, { kind });
    response = NextResponse.next();
  }
  response.headers.set("Content-Security-Policy", policy);
  // Aucune autre fenêtre, même ouverte par l'application, ne garde de référence vers celle-ci.
  response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  if (kind === "moteur") response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(self), geolocation=(), microphone=()");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|manifest.webmanifest|sw.js).*)"],
};
