"use client";

import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui";
import {
  CARTE_GRISE_FIELDS,
  CARTE_GRISE_LABELS,
  CRITICAL_FIELDS,
  FLAG_LABELS,
  carteGriseToForm,
  readingLevel,
  validateRubrique,
  type CarteGriseField,
  type ExtractedField,
  type RejectedReading,
} from "@/lib/carte-grise";
import {
  CONTEXT_CHOICES,
  CONTEXT_LABELS,
  imageKind,
  loadMeasures,
  measureCsv,
  measureRows,
  saveMeasures,
  type MeasureContext,
  type MeasureRow,
} from "@/lib/carte-grise-mesure";

type Flags = Record<CarteGriseField, boolean>;
type Review = {
  values: Record<CarteGriseField, string>;
  meta: Partial<Record<CarteGriseField, ExtractedField>>;
  rejected: Partial<Record<CarteGriseField, RejectedReading>>;
  /** Rubriques cochées « vérifié sur la carte ». */
  checked: Flags;
  /** Rubriques retapées par l'utilisateur : sa saisie vaut vérification. */
  edited: Flags;
  orientation: number;
  read: number;
  /** Mode relevé seulement : mesures des deux méthodes de lecture et conditions de la prise de vue. */
  measure?: {
    megapixels: number;
    source: MeasureContext["source"];
    type: MeasureContext["type"];
    main: Method;
    other?: Method;
  };
};
type Method = {
  name: MeasureRow["methode"];
  meta: Partial<Record<CarteGriseField, ExtractedField>>;
  rejected: Partial<Record<CarteGriseField, RejectedReading>>;
  orientation: number;
  durationMs: number;
  ownerZone: MeasureRow["zone_titulaire"];
};
type Conditions = Pick<MeasureContext, "eclairage" | "etat" | "format">;

const ERRORS: Record<string, string> = {
  type: "Ce fichier n'est pas une image. Prenez une photo de la carte grise ou choisissez une image.",
  taille: "Image trop lourde (30 Mo au plus). Reprenez la photo avec le réglage normal de l'appareil photo.",
  pixels: "Photo trop grande pour être lue sur un téléphone (64 millions de pixels au plus). Reprenez-la avec le réglage normal de l'appareil photo.",
  heic: "Cette photo est au format HEIC, que ce navigateur ne sait pas ouvrir. Utilisez le bouton « Photographier la carte grise », ou réglez l'appareil photo sur le format « Le plus compatible » (JPEG).",
  image: "Cette image ne peut pas être ouverte sur cet appareil. Essayez une photo au format JPEG ou PNG.",
  moteur: "Le module de lecture n'a pas pu démarrer sur cet appareil. Saisissez les informations manuellement.",
  delai: "La lecture prend trop de temps sur cet appareil. Reprenez une photo plus nette, ou saisissez les informations manuellement.",
};

const none = () => Object.fromEntries(CARTE_GRISE_FIELDS.map((k) => [k, false])) as Flags;
const isCritical = (k: CarteGriseField) => CRITICAL_FIELDS.includes(k);

/**
 * Lecture de la carte grise sur l'appareil. Les champs de saisie de cet écran
 * n'ont pas d'attribut `name` : rien n'est envoyé avec le formulaire avant
 * « Reporter dans le formulaire », et l'image n'est jamais envoyée.
 *
 * L'écran ne montre aucun pourcentage : le logiciel signale seulement les
 * lectures où il a relevé une anomalie. L'absence d'alerte n'est pas une
 * garantie, et l'immatriculation et le VIN sont toujours confirmés un par un.
 *
 * `measure` : mode relevé du protocole de test, accordé par le serveur
 * (variable CARTE_GRISE_MESURE=1 et adresse « ?mesure=1 »). Rien n'est alors
 * reporté dans le formulaire ni envoyé au serveur.
 */
export function CarteGriseScan({ measure = false }: { measure?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [applied, setApplied] = useState(false);
  const [origin, setOrigin] = useState("");
  const [measures, setMeasures] = useState<MeasureRow[] | null>(null);
  const [conditions, setConditions] = useState<Conditions>({ eclairage: "jour", etat: "bon", format: "actuel" });
  const [owner, setOwner] = useState({ main: false, other: false });

  // Page quittée pendant une lecture : le moteur est arrêté, sa mémoire libérée.
  useEffect(() => () => abort.current?.abort(), []);

  async function onFile(input: HTMLInputElement, source: MeasureContext["source"]) {
    const file = input.files?.[0];
    // Le fichier n'est gardé que le temps de la lecture.
    input.value = "";
    if (!file) return;
    setError(null);
    setReview(null);
    setApplied(false);
    setBusy("Préparation…");
    const controller = new AbortController();
    abort.current = controller;
    try {
      const { scanCarteGrise } = await import("@/lib/carte-grise-ocr");
      const res = await scanCarteGrise(file, {
        signal: controller.signal,
        // Mode relevé : les deux méthodes de lecture sont mesurées sur la même photo.
        ...(measure ? { compare: true, timeoutMs: 180_000 } : {}),
        onProgress: (step, ratio) => setBusy(step === "chargement" ? `Chargement du module de lecture… ${Math.round(ratio * 100)} %` : `Lecture de la carte grise… ${Math.round(ratio * 100)} %`),
      });
      const { fields, rejected } = res.extraction;
      // En mode relevé, une lecture ratée s'enregistre aussi : l'opérateur saisit ce que porte la carte.
      if (res.extraction.score < 2 && !measure) {
        setError("La carte grise n'a pas pu être lue. Reprenez la photo à plat, bien éclairée et sans reflet, ou saisissez les informations manuellement.");
        return;
      }
      const values = Object.fromEntries(CARTE_GRISE_FIELDS.map((k) => [k, fields[k]?.value ?? ""])) as Record<CarteGriseField, string>;
      const method = (r: typeof res | NonNullable<typeof res.comparison>): Method => ({ name: r.method, meta: r.extraction.fields, rejected: r.extraction.rejected, orientation: r.orientation, durationMs: r.durationMs, ownerZone: r.ownerZone });
      setReview({
        values,
        meta: fields,
        rejected,
        checked: none(),
        edited: none(),
        orientation: res.orientation,
        read: res.extraction.score,
        measure: measure ? { megapixels: res.megapixels, source, type: imageKind(file.type), main: method(res), other: res.comparison && method(res.comparison) } : undefined,
      });
      if (measure) {
        setOwner({ main: false, other: false });
        setMeasures(loadMeasures());
      }
    } catch (e) {
      const code = e instanceof Error && e.name === "ScanError" ? e.message : "moteur";
      if (code !== "annule") setError(ERRORS[code] ?? ERRORS.moteur);
    } finally {
      abort.current = null;
      setBusy(null);
    }
  }

  // --- État de l'écran de vérification -------------------------------------
  const problems: Partial<Record<CarteGriseField, string>> = {};
  const toConfirm: CarteGriseField[] = [];
  let filled = 0;
  if (review) {
    for (const k of CARTE_GRISE_FIELDS) {
      const v = review.values[k].trim();
      if (!v) continue;
      filled++;
      const check = validateRubrique(k, v);
      if (!check.ok) problems[k] = check.error;
      else if (!review.edited[k] && !review.checked[k] && (isCritical(k) || readingLevel(review.meta[k]) !== "sans_alerte")) toConfirm.push(k);
    }
  }
  const invalid = Object.keys(problems) as CarteGriseField[];
  const canApply = review !== null && filled > 0 && invalid.length === 0 && toConfirm.length === 0;

  function apply() {
    if (!review || !canApply) return;
    const form = root.current?.closest("form");
    if (!form) return;
    const values: Partial<Record<CarteGriseField, string>> = {};
    for (const k of CARTE_GRISE_FIELDS) {
      const check = review.values[k].trim() ? validateRubrique(k, review.values[k]) : null;
      if (check?.ok) values[k] = check.value;
    }
    for (const [name, value] of Object.entries(carteGriseToForm(values))) {
      const el = form.elements.namedItem(name);
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) el.value = value;
    }
    setOrigin("carte_grise");
    setApplied(true);
    setReview(null);
  }

  // --- Relevé du protocole de test : résultats seulement, aucune valeur -----
  function record() {
    const m = review?.measure;
    if (!review || !measures || !m) return;
    const carte = new Set(measures.map((r) => r.carte)).size + 1;
    const rowsOf = (x: Method, seen: boolean) =>
      measureRows(carte, x.name, x.meta, x.rejected, review.values, { orientation: x.orientation, durationMs: x.durationMs, megapixels: m.megapixels, ownerZone: x.ownerZone }, { ...conditions, source: m.source, type: m.type, titulaire_repris: seen ? "oui" : "non" });
    const next = [...measures, ...rowsOf(m.main, owner.main), ...(m.other ? rowsOf(m.other, owner.other) : [])];
    saveMeasures(next);
    setMeasures(next);
    setReview(null);
  }

  function download() {
    if (!measures) return;
    const url = URL.createObjectURL(new Blob([measureCsv(measures)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "releve-carte-grise.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const recorded = measures ? new Set(measures.map((r) => r.carte)).size : 0;

  return (
    <div ref={root} className="space-y-3 rounded-[10px] border border-line p-4">
      <input type="hidden" name="technicalOrigin" value={origin} readOnly />
      <div>
        <p className="font-bold text-ink">Lire la carte grise</p>
        <p className="text-sm text-muted">
          Carte à plat, bien éclairée, sans reflet. La lecture se fait sur cet appareil : GarageFlow n&apos;envoie pas la photo et ne la
          conserve pas. Le nom et l&apos;adresse du titulaire ne sont ni repris ni conservés. Si votre téléphone garde la photo dans sa
          galerie, pensez à l&apos;y supprimer.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className={`btn btn-secondary w-full sm:w-auto ${busy ? "pointer-events-none opacity-60" : ""}`}>
          Photographier la carte grise
          <input type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Photographier la carte grise" disabled={!!busy} onChange={(e) => onFile(e.currentTarget, "photo")} />
        </label>
        <label className={`btn btn-ghost w-full sm:w-auto ${busy ? "pointer-events-none opacity-60" : ""}`}>
          Importer une image
          <input type="file" accept="image/*" className="sr-only" aria-label="Importer une image de carte grise" disabled={!!busy} onChange={(e) => onFile(e.currentTarget, "import")} />
        </label>
      </div>

      {busy && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm font-medium text-ink" role="status">
            {busy}
          </p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => abort.current?.abort()}>
            Annuler la lecture
          </button>
        </div>
      )}
      {error && <Alert tone="warn">{error}</Alert>}
      {applied && <Alert tone="ok">Valeurs reportées dans le formulaire. Elles restent modifiables : relisez-les avant d&apos;enregistrer.</Alert>}

      {review && (
        <div role="region" aria-label="Lecture de la carte grise" className="space-y-3">
          <Alert tone="info">
            {review.read} rubrique{review.read > 1 ? "s" : ""} lue{review.read > 1 ? "s" : ""} sur {CARTE_GRISE_FIELDS.length}
            {review.orientation ? `, photo retournée de ${review.orientation}°` : ""}. Une lecture automatique peut se tromper, y compris
            quand le logiciel ne signale rien : l&apos;absence d&apos;alerte n&apos;est pas une garantie. Seule la carte grise fait foi.
            Comparez chaque valeur avec la carte et corrigez-la si besoin.
          </Alert>
          <div className="divide-y divide-line rounded-[10px] border border-line">
            {CARTE_GRISE_FIELDS.map((k) => {
              const m = review.meta[k];
              const rej = review.rejected[k];
              const value = review.values[k];
              const lv = readingLevel(m);
              const needsCheck = value.trim() !== "" && !problems[k] && !review.edited[k] && (isCritical(k) || lv !== "sans_alerte");
              return (
                <div key={k} className="grid grid-cols-[3.2rem_1fr] items-start gap-x-3 gap-y-1 p-2 sm:grid-cols-[3.2rem_11rem_1fr]">
                  <span className="pt-2 font-mono text-sm font-bold text-ink">{k}</span>
                  <label htmlFor={`cg-${k}`} className="pt-2 text-sm text-muted">
                    {CARTE_GRISE_LABELS[k]}
                  </label>
                  <div className="col-span-2 space-y-1 sm:col-span-1">
                    <input
                      id={`cg-${k}`}
                      aria-label={`${k} ${CARTE_GRISE_LABELS[k]}`}
                      aria-invalid={problems[k] ? true : undefined}
                      className="input w-full font-mono"
                      value={value}
                      autoCapitalize="characters"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      inputMode={k === "P.1" || k === "P.2" || k === "P.6" ? "numeric" : undefined}
                      placeholder={m ? "" : "À saisir d'après la carte, si besoin"}
                      onChange={(e) => setReview({ ...review, values: { ...review.values, [k]: e.target.value }, edited: { ...review.edited, [k]: true } })}
                    />
                    <p className="text-xs" data-testid={`cg-niveau-${k}`}>
                      {review.edited[k] ? (
                        <span className="font-semibold text-muted">Saisi par vous</span>
                      ) : m ? (
                        lv === "sans_alerte" ? (
                          <span className="font-semibold text-muted">Lu par le logiciel, à comparer avec la carte</span>
                        ) : (
                          <span className="inline-block rounded-full bg-warn-soft px-2 py-0.5 font-semibold text-warn">
                            À contrôler : {m.flags.length ? m.flags.map((f) => FLAG_LABELS[f]).join(" · ") : "lecture hésitante"}
                          </span>
                        )
                      ) : rej ? (
                        <span className="font-semibold text-warn">
                          Lecture rejetée{rej.raw ? ` : « ${rej.raw} »` : ""} ({rej.reason}). À saisir d&apos;après la carte.
                        </span>
                      ) : (
                        <span className="font-semibold text-muted">Non lu</span>
                      )}
                    </p>
                    {problems[k] && (
                      <p className="text-xs font-semibold text-danger" role="alert">
                        Valeur non valide : {problems[k]}. Corrigez-la ou videz le champ.
                      </p>
                    )}
                    {needsCheck && (
                      <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-ink">
                        <input
                          type="checkbox"
                          className="h-5 w-5 accent-accent"
                          checked={review.checked[k]}
                          onChange={(e) => setReview({ ...review, checked: { ...review.checked, [k]: e.target.checked } })}
                          aria-label={`${k} vérifié sur la carte`}
                        />
                        Vérifié sur la carte{isCritical(k) ? " (obligatoire)" : ""}
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {measures && review.measure ? (
            <div className="space-y-3">
              <p className="text-sm text-muted">
                Mode relevé : corrigez chaque rubrique pour qu&apos;elle reproduise la carte (vide si la carte ne porte rien), indiquez les
                conditions, puis enregistrez. Seul le résultat par rubrique est gardé : aucune valeur, aucune image, aucun véhicule créé.
              </p>
              <div className="grid gap-2 sm:grid-cols-3">
                {(["eclairage", "etat", "format"] as const).map((c) => (
                  <label key={c} className="text-sm text-ink">
                    <span className="mb-1 block font-medium">{c === "eclairage" ? "Éclairage" : c === "etat" ? "État de la carte" : "Format de la carte"}</span>
                    <select className="input w-full" value={conditions[c]} aria-label={c === "eclairage" ? "Éclairage" : c === "etat" ? "État de la carte" : "Format de la carte"} onChange={(e) => setConditions({ ...conditions, [c]: e.target.value })}>
                      {CONTEXT_CHOICES[c].map((v) => (
                        <option key={v} value={v}>
                          {CONTEXT_LABELS[v]}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-ink">
                <input type="checkbox" className="h-5 w-5 accent-accent" checked={owner.main} onChange={(e) => setOwner({ ...owner, main: e.target.checked })} />
                Un nom, un prénom ou une adresse du titulaire apparaît dans les lectures ci-dessus
              </label>
              {review.measure.other && (
                <OtherMethod other={review.measure.other} main={review.measure.main} checked={owner.other} onChange={(v) => setOwner({ ...owner, other: v })} />
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={record}>
                Enregistrer la mesure de la carte n° {recorded + 1}
              </button>
            </div>
          ) : (
            <>
              {!canApply && (
                <p className="text-sm font-medium text-warn" role="status" data-testid="cg-reste">
                  {invalid.length > 0
                    ? `À corriger : ${invalid.join(", ")}.`
                    : toConfirm.length > 0
                      ? `Reste à vérifier sur la carte : ${toConfirm.join(", ")}.`
                      : "Aucune valeur à reporter."}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-primary btn-sm" onClick={apply} disabled={!canApply}>
                  Reporter dans le formulaire
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReview(null)}>
                  Ignorer et saisir manuellement
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {measures && recorded > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <p className="text-sm font-medium text-ink" data-testid="cg-releve">
            Relevé : {recorded} carte{recorded > 1 ? "s" : ""}
          </p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={download}>
            Télécharger le relevé (CSV)
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              saveMeasures([]);
              setMeasures([]);
            }}
          >
            Effacer le relevé
          </button>
        </div>
      )}
    </div>
  );
}

/** Mode relevé : lectures de la seconde méthode qui diffèrent de la première, pour y contrôler aussi l'absence du titulaire. */
function OtherMethod({ other, main, checked, onChange }: { other: Method; main: Method; checked: boolean; onChange: (v: boolean) => void }) {
  const shown = CARTE_GRISE_FIELDS.flatMap((k) => {
    const value = other.meta[k]?.value ?? (other.rejected[k]?.raw ? `rejeté : ${other.rejected[k]?.raw}` : "");
    const first = main.meta[k]?.value ?? (main.rejected[k]?.raw ? `rejeté : ${main.rejected[k]?.raw}` : "");
    return value && value !== first ? [`${k} : ${value}`] : [];
  });
  return (
    <div className="space-y-1 rounded-[10px] border border-line p-2 text-sm" data-testid="cg-autre-methode">
      <p className="font-medium text-ink">Seconde méthode de lecture ({other.name}) : {shown.length ? "lectures différentes" : "aucune lecture différente"}</p>
      {shown.length > 0 && <p className="font-mono text-xs text-muted">{shown.join(" | ")}</p>}
      <label className="flex min-h-11 cursor-pointer items-center gap-2 font-medium text-ink">
        <input type="checkbox" className="h-5 w-5 accent-accent" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        Un nom, un prénom ou une adresse du titulaire apparaît dans ces lectures
      </label>
    </div>
  );
}
