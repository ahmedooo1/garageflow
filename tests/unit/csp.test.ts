import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, cspKind, isStrictPath } from "@/lib/csp";

const prod = { NODE_ENV: "production" } as NodeJS.ProcessEnv;
const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

describe("politique de sécurité du contenu", () => {
  it("chaque famille de pages reçoit sa politique", () => {
    expect(["/", "/login", "/register", "/app", "/app/vehicules/new", "/admin", "/validation/abc", "/api/export", "/page-inconnue", "/cgu/autre"].map(cspKind)).toEqual(Array(10).fill("stricte"));
    expect(["/cgu", "/confidentialite", "/cgu/"].map(cspKind)).toEqual(Array(3).fill("statique"));
    expect(["/ocr/worker.min.js", "/ocr/core/tesseract-core.wasm.js", "/ocr/lang/fra.traineddata.gz"].map(cspKind)).toEqual(Array(3).fill("moteur"));
    expect(isStrictPath("/app/atelier")).toBe(true);
    expect(isStrictPath("/cgu")).toBe(false);
  });

  it("pages rendues à chaque requête : scripts autorisés par nonce seulement, ni 'unsafe-inline' ni 'unsafe-eval'", () => {
    const csp = contentSecurityPolicy(prod, { kind: "stricte", nonce: "abc123" });
    expect(directive(csp, "script-src")).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(directive(csp, "script-src")).not.toMatch(/unsafe-inline|unsafe-eval|wasm/);
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(() => contentSecurityPolicy(prod, { kind: "stricte" })).toThrow(/nonce manquant/);
    // En développement seulement : React a besoin d'eval pour ses outils.
    expect(contentSecurityPolicy({ NODE_ENV: "development" } as NodeJS.ProcessEnv, { kind: "stricte", nonce: "x" })).toContain("'unsafe-eval'");
  });

  it("mentions légales, rendues à l'avance : 'unsafe-inline' reste nécessaire, jamais 'unsafe-eval' en production", () => {
    const csp = contentSecurityPolicy(prod);
    expect(directive(csp, "script-src")).toBe("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain("wasm");
    expect(csp).not.toMatch(/https?:\/\/(?!checkout\.stripe\.com|billing\.stripe\.com)/);
  });

  it("moteur de lecture : rien d'autre que lui-même, aucun script en ligne, aucune sortie", () => {
    const csp = contentSecurityPolicy(prod, { kind: "moteur" });
    expect(csp).toBe("default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    expect(csp).not.toMatch(/unsafe-inline|'unsafe-eval'|https?:/);
  });

  it("aucune politique n'autorise une connexion hors de l'application", () => {
    for (const csp of [contentSecurityPolicy(prod), contentSecurityPolicy(prod, { kind: "stricte", nonce: "n" }), contentSecurityPolicy(prod, { kind: "moteur" })]) {
      expect(directive(csp, "connect-src")).toBe("connect-src 'self'");
    }
  });

  it("ajoute l'origine du stockage S3 aux seules images", () => {
    const env = { NODE_ENV: "production", STORAGE_DRIVER: "s3", S3_ENDPOINT: "https://s3.example.test:9000/chemin" } as unknown as NodeJS.ProcessEnv;
    for (const csp of [contentSecurityPolicy(env), contentSecurityPolicy(env, { kind: "stricte", nonce: "n" })]) {
      expect(directive(csp, "img-src")).toBe("img-src 'self' data: blob: https://s3.example.test:9000");
      expect(directive(csp, "connect-src")).toBe("connect-src 'self'");
    }
    expect(contentSecurityPolicy(env, { kind: "moteur" })).not.toContain("s3.example.test");
  });
});
