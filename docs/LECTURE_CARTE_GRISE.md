# Lecture de la carte grise sur l'appareil (phase 1)

Branche `feature/identification-plaque`, 5 novembre 2026, revue et durcie le 11 novembre (section 8). Rien n'a été fusionné, déployé ni acheté. La recherche payante par plaque reste
désactivée (`PLATE_LOOKUP_PROVIDER` vide).

## 1. Ce que fait la fonction

Dans « Nouveau véhicule » et « Modifier le véhicule », le bloc **Lire la carte grise** propose deux actions :

- **Photographier la carte grise** : appareil photo arrière du téléphone (`capture="environment"`) ;
- **Importer une image** : photo ou scan déjà enregistré.

La lecture se fait dans le navigateur. L'écran de vérification montre, rubrique par rubrique :

- la valeur lue, **modifiable** ;
- la netteté de la lecture : **Lecture nette** ou **Lecture incertaine**, avec un pourcentage et les réserves éventuelles (« O/0 ou I/1
  possibles », « trouvé hors de sa rubrique », « VIN et marque ne concordent pas »…) ;
- pour une lecture écartée par la validation : la lecture telle quelle et la raison du rejet. Le champ reste vide, à saisir.

L'écran précise que le pourcentage mesure la netteté, pas l'exactitude, et que seule la carte fait foi. Le bouton **Reporter dans le
formulaire** reste inactif tant que :

- l'immatriculation et le VIN ne sont pas cochés « Vérifié sur la carte », même lus nettement ;
- chaque lecture incertaine n'est pas cochée, corrigée ou vidée ;
- une valeur saisie est invalide.

Une valeur retapée par l'utilisateur vaut vérification. Après le report, tous les champs restent modifiables, l'enregistrement est l'action
habituelle « Créer le véhicule », et la fiche indique « Caractéristiques : Carte grise (lecture locale, vérifiée par l'utilisateur) ».
« Ignorer et saisir manuellement » et « Annuler la lecture » laissent la saisie manuelle entière.

| Rubrique | Contenu | Champ du véhicule |
| --- | --- | --- |
| A | Immatriculation | Immatriculation |
| B | Date de 1re immatriculation | Mise en circulation, année |
| D.1 | Marque | Marque |
| D.2 | Type mine / TVV | Type mine / TVV (nouveau) |
| D.2.1 | CNIT | CNIT (nouveau) |
| D.3 | Dénomination commerciale | Modèle |
| E | VIN | VIN |
| P.1 | Cylindrée | Cylindrée en cm³ (nouveau) |
| P.2 | Puissance nette maximale (kW) | Puissance (kW) |
| P.3 | Énergie | Carburant |
| P.6 | Puissance fiscale | Puissance fiscale (CV) |

D.2, D.2.1 et P.1 sont stockés parce qu'ils identifient la version exacte : ce sont les clés des catalogues de pièces et des référentiels
d'homologation, utiles à un enrichissement futur. Aucune autre rubrique n'est lue.

## 2. Confidentialité : garanties et preuves

| Garantie | Comment | Preuve |
| --- | --- | --- |
| L'image n'est jamais envoyée | Lecture en mémoire dans le navigateur. Les champs fichier n'ont pas d'attribut `name` et sont vidés après lecture : le formulaire ne peut pas les transmettre. | E2E : sur tout le parcours (lecture, enregistrement), aucune requête ne contient d'image (signatures PNG et JPEG, envoi de fichier), aucune ne dépasse 150 Ko, toutes vont vers l'application elle-même. |
| Aucun service externe | Moteur Tesseract.js (Apache 2.0) et modèle français (MIT), servis par GarageFlow sous `/ocr/` (copiés depuis `node_modules` à la construction). Aucun CDN, aucune API de reconnaissance. | E2E : un seul hôte contacté, `localhost` ; le modèle est chargé depuis `/ocr/lang/`. |
| Aucune image conservée | Pas de cache du modèle en IndexedDB (`cacheMethod: "none"`), canevas vidés et image libérée après lecture, rien côté serveur. | E2E : dossier de stockage inchangé, aucune photo en base, IndexedDB et Cache Storage vides, `localStorage` sans donnée de la carte. |
| Ni nom, ni adresse du titulaire | Liste blanche des onze rubriques. Les rubriques C.x et toutes les autres sont écartées, comme les mots qui ne suivent aucun code reconnu. La recherche de VIN ou de plaque hors rubrique ignore la zone C. Le texte brut n'est jamais conservé ni transmis. | Tests unitaires (zone C, code C mal lu, plaque écrite dans la zone C) ; intégration (moteur réel, trois titulaires fictifs) ; E2E (ni requête, ni base, ni navigateur ne contient le nom ou l'adresse). |
| Origine non falsifiable au-delà du garage | `technicalOrigin` n'accepte que `carte_grise` ou rien : toute autre valeur devient « Saisie manuelle ». C'est une déclaration de l'utilisateur, d'où le libellé « vérifiée par l'utilisateur ». | Test d'intégration. |
| Cloisonnement entre garages | Inchangé : toute lecture et modification passe par le garage de la session. | Test d'intégration : un autre garage ne lit ni ne modifie TVV et CNIT. |

## 3. Précision observée (spécimens synthétiques)

**Jeu de test** : 18 images générées par `scripts/generer-specimens-carte-grise.mjs` (`tests/fixtures/carte-grise`).

- Ce sont des données fictives marquées « SPÉCIMEN », sans emblème ni fond de sécurité officiel.
- Trois véhicules : diesel, essence, électrique.
- Chacun a un titulaire fictif dans la zone C.

**Mesure** : faite par le test E2E, dans le vrai navigateur, avec le parcours complet de l'application (build de production). Le rapport
est écrit dans `test-results/precision-carte-grise.json`.

| Image | Rubriques exactes | Fausses | Absentes | Durée |
| --- | --- | --- | --- | --- |
| Peugeot, nette | 11/11 | 0 | 0 | 1,6 s |
| Peugeot, tournée de 90° | 11/11 | 0 | 0 | 1,9 s |
| Peugeot, tournée de 180° | 11/11 | 0 | 0 | 1,4 s |
| Peugeot, tournée de 270° | 11/11 | 0 | 0 | 1,4 s |
| Peugeot, inclinée de 4° | 8/11 | 0 | 3 | 2,5 s |
| Peugeot, basse résolution (42 %) | 6/11 | 0 | 5 | 1,9 s |
| Peugeot, floue | 10/11 | 0 | 1 | 1,4 s |
| Peugeot, terne et bruitée | 9/11 | 0 | 2 | 1,4 s |
| Peugeot, JPEG qualité 30 | 11/11 | 0 | 0 | 0,9 s |
| Peugeot, reflet | 10/11 | 0 | 1 | 2,4 s |
| Peugeot, VIN et P.2 masqués | 9/11 | 0 | 2 (les masqués) | 1,4 s |
| Renault, nette | 10/11 | 1 (D.2) | 0 | 1,4 s |
| Renault, 180° | 10/11 | 1 (D.2) | 0 | 1,4 s |
| Renault, floue | 8/11 | 1 (D.2) | 2 | 1,4 s |
| Tesla, nette (P.1 vide sur la carte) | 9/10 | 0 | 1 (VIN) | 1,4 s |
| Tesla, 180° | 9/10 | 0 | 1 (VIN) | 1,9 s |
| Tesla, floue | 9/10 | 0 | 1 | 1,4 s |
| Aucune carte grise sur la photo | échec annoncé | | | 1,5 s |

Les lignes ci-dessus datent du 5 novembre. **Après la revue du 11 novembre** (aucune correction automatique, images trop petites
agrandies, codes de rubrique mieux distingués), la même mesure donne : **166 valeurs exactes sur 184 (90,2 %), 15 manquantes, 3 fausses,
0 fausse en « lecture nette » sur 121 lectures nettes**. Les trois fausses restent « BHOFB » lu au lieu de « BH0FB », toujours signalées
« Lecture incertaine · O/0 ou I/1 possibles ». Le détail par rubrique est dans
[PROTOCOLE_TEST_CARTES_GRISES.md](PROTOCOLE_TEST_CARTES_GRISES.md), section 5. Le test échoue si une valeur fausse est présentée en lecture
nette, et une rubrique masquée n'est jamais devinée.

Durées : médiane 1,2 s, maximum 2,4 s sur le serveur de test (Chromium sans écran). **Sur un téléphone d'entrée de gamme, elles seront
plus longues : non mesuré.** Le premier usage charge environ 4,6 Mo : moteur de 3,8 Mo, modèle de 0,7 Mo, script de 0,1 Mo.

## 4. Limites connues

- **Ce ne sont pas de vraies cartes grises.** La mise en page des spécimens reprend les codes de rubrique, pas la typographie, le fond
  guilloché ni les plis d'une carte réelle. La précision réelle reste **à mesurer** sur des cartes d'atelier photographiées avec l'accord
  des clients (lot A de la stratégie).
- **Inclinaison et basse résolution** : au-delà de quelques degrés d'inclinaison, ou sur une photo prise de loin, des rubriques ne sont
  plus lues. Elles restent vides, jamais fausses. Aucun redressement de perspective n'est fait (amélioration possible : détection des bords
  de la carte).
- **Confusions de caractères** dans les codes libres (D.2, D.2.1) : O/0 et I/1. Aucun contexte ne permet de trancher, d'où la réserve
  systématique et la case à cocher.
- **VIN mal segmenté** : sur la Tesla nette, le moteur lit 19 caractères au lieu de 17. Le VIN est alors laissé vide plutôt que deviné.
  Sur la Peugeot, le code « E » n'est pas lu, mais le VIN est retrouvé à sa forme (« trouvé hors rubrique », donc à vérifier).
- **Marque** : une marque absente de la liste interne (environ 70 marques) est proposée « à vérifier ».
- **Formats d'image** : JPEG et PNG vérifiés. WebP non testé ; HEIC (iPhone) dépend du navigateur : non vérifié. Le format le plus courant à la prise
  de vue directe dans le navigateur est JPEG.
- **Orientation** : quatre orientations essayées au plus, puis un dernier essai avec contraste renforcé. Une photo très dégradée peut
  donc demander jusqu'à cinq lectures.

## 5. Référentiels ADEME : évaluation, enrichissement non implémenté

Exigence : confirmer les colonnes exactes, la couverture et la licence **avant** d'implémenter l'enrichissement. Ce n'est pas possible
depuis l'environnement de travail : `data.ademe.fr`, `www.data.gouv.fr` et `static.data.gouv.fr` sont bloqués par la politique réseau.
Ni l'API Data Fair, ni les fichiers, ni les pages de description n'ont pu être lus. **Aucun enrichissement n'a donc été codé.**

| Jeu de données | Ce qui est établi (recherche web, à confirmer) | Non confirmé |
| --- | --- | --- |
| [ADEME : Car Labelling](https://data.ademe.fr/datasets/ademe-car-labelling) | Véhicules neufs vendus en France, environ 3 600 lignes, Licence Ouverte 2.0 (page data.gouv.fr), API Data Fair et CSV | Colonnes exactes (puissance fiscale et maximale citées), présence du CNIT ou du TVV, rythme de mise à jour (trimestriel ou semestriel selon la page) |
| [Émissions de CO2 et de polluants des véhicules commercialisés en France](https://www.data.gouv.fr/datasets/emissions-de-co2-et-de-polluants-des-vehicules-commercialises-en-france) | Données UTAC depuis 2001, avec CNIT et énergie | Colonnes, licence exacte, années couvertes |
| Score environnemental (bonus écologique), [leasing social 2026](https://data.ademe.fr/datasets/tvv-leasing-social-2026) | Listes de voitures électriques **éligibles**, indexées par TVV (rubrique D.2). Environ 1 240 versions annoncées pour la liste publiée au Journal officiel du 23 octobre 2026. | Colonnes, licence, et surtout la portée : **seules les versions éligibles** y figurent, ce qui rend ces listes inutiles pour identifier un véhicule en général |

À faire pour lever le blocage, au choix :

1. autoriser `data.ademe.fr` dans les domaines réseau de l'environnement, puis lire
   `https://data.ademe.fr/data-fair/api/v1/datasets/ademe-car-labelling` (schéma, licence, nombre de lignes) ;
2. ou me transmettre les fichiers CSV et la page « Description des champs ».

L'enrichissement ne sera construit qu'ensuite, avec un import manuel et la mention de la source.

## 6. 2D-Doc : non construit

La spécification 2D-Doc de l'ANTS prévoit les champs du certificat d'immatriculation. Mais aucune source consultée ne confirme qu'un code
2D-Doc est imprimé sur les cartes grises en circulation : il est attesté sur d'autres documents. Conformément à la consigne, aucun
décodeur n'a été écrit. À constater sur de vraies cartes (lot A) avant d'y consacrer du temps.

## 7. Lancer la démonstration et les tests

```sh
pnpm install
pnpm dev                                              # copie le moteur dans public/ocr puis démarre Next
# Ouvrir /app/vehicules/new, « Importer une image », choisir un fichier de tests/fixtures/carte-grise/

pnpm test                                             # unitaires et intégration (moteur réel sur les spécimens)
pnpm build && CI=1 pnpm exec playwright test          # E2E : parcours, confidentialité, mesure, téléphone
node scripts/generer-specimens-carte-grise.mjs        # régénère les spécimens synthétiques
```

| Fichier | Rôle |
| --- | --- |
| `src/lib/carte-grise.ts` | Analyse des mots lus : liste blanche, validation, niveau de confiance (fonction pure) |
| `src/lib/carte-grise-ocr.ts` | Lecture dans le navigateur : orientation EXIF, rotations, moteur local, libération de la mémoire |
| `src/components/carte-grise-scan.tsx` | Capture, vérification, confirmation |
| `scripts/copier-ocr.mjs` | Copie du moteur et du modèle dans `public/ocr` (non versionné) |
| `tests/unit/carte-grise.test.ts` | Analyse, validation, VIN, zone du titulaire : 25 tests |
| `tests/unit/carte-grise-mesure.test.ts` | Relevé sans valeur et rapport : 2 tests |
| `tests/integration/carte-grise-ocr.test.ts` | Moteur réel sur les spécimens : 6 tests |
| `tests/integration/vehicle-carte-grise.test.ts` | Enregistrement, origine, cloisonnement : 4 tests |
| `e2e/carte-grise.spec.ts` | Navigateur : parcours, confidentialité et journaux, validation, mesure, annulation, téléphone, CSP : 6 tests |
| `src/lib/vin.ts` | Validation du VIN, cohérence avec la marque |
| `src/lib/csp.ts` | Politique de sécurité du contenu |
| `src/lib/carte-grise-mesure.ts`, `scripts/rapport-precision-carte-grise.mjs` | Relevé du protocole et rapport par rubrique |

## 8. Revue avant fusion (11 novembre 2026)

Revue du code, de la sécurité, de la CSP et de la mémoire. La fonction reste sur la branche jusqu'à validation sur des cartes réelles.

### 8.1 Problèmes trouvés et corrigés

| # | Problème | Gravité | Correction | Preuve |
| --- | --- | --- | --- | --- |
| 1 | **Aucune Content-Security-Policy** dans l'application (seulement quelques en-têtes). Rien n'empêchait techniquement un script, par exemple une dépendance compromise, d'envoyer une donnée ailleurs. | Élevée | CSP calculée à l'exécution dans `src/proxy.ts` : `connect-src 'self'`, `default-src 'self'`, `worker-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `form-action` limité à l'application et à Stripe. Elle couvre aussi le script du moteur de lecture, donc le worker. | E2E : en-tête présent sur 11 pages et sur `/ocr/worker.min.js`, zéro violation, lecture comprise. |
| 2 | **Corrections automatiques incertaines** : O changé en 0, I en 1, Q en 0 dans un VIN ; S en 5 et B en 8 dans les nombres ; « CO » lu comme « GO » ; 0 changé en O dans une plaque. | Élevée | Supprimées. Seule la mise en forme est normalisée (casse, espaces, séparateurs de date). Une lecture qui ne passe pas la validation est rejetée, montrée telle quelle avec la raison, et le champ reste vide. | Tests unitaires « aucune correction automatique » ; E2E : un VIN avec des O est refusé à l'écran et par le serveur. |
| 3 | **Un modèle pris pour une rubrique du titulaire** : « D.3 C3 » (Citroën C3) ouvrait la rubrique C.3, et le modèle était perdu. Idem C1, C4, C5, X1, Z4, S1, et « CLASSE A ». | Moyenne | Un code sans point ou une lettre seule n'ouvre une rubrique qu'en début de ligne ou après un saut de colonne, jamais juste après un code. | Tests unitaires sur ces modèles. |
| 4 | **Zone C : protections insuffisantes** quand un code C est mal lu ou quand un mot du titulaire suit de près une rubrique technique. | Moyenne | Un code illisible ouvre une zone neutre ; toute la ligne d'une rubrique C lui reste rattachée ; une valeur contenant un mot de la zone C est écartée sans être montrée ; le texte libre rejeté n'est jamais affiché. | Tests unitaires « zone du titulaire » (6 cas). |
| 5 | **Fuite mémoire** : si le réglage du moteur échouait après son démarrage, le moteur (WebAssembly) n'était jamais arrêté. | Moyenne | Arrêt du moteur dans tous les cas, y compris quand l'arrêt est demandé pendant son démarrage. | E2E : aucun worker vivant après 17 lectures ni après une annulation. |
| 6 | **Aucun délai ni annulation** : une lecture bloquée laissait l'écran figé. | Moyenne | Délai de 60 s, bouton « Annuler la lecture », arrêt quand on quitte la page. | E2E d'annulation. |
| 7 | **Photo d'origine gardée en mémoire** pendant toute la lecture (jusqu'à 200 Mo décodés pour un capteur de 50 Mpx). | Moyenne | Copie réduite (2 200 px au plus) faite tout de suite, photo d'origine libérée aussitôt. | Revue de code ; non mesuré sur téléphone. |
| 8 | **Blocage après annulation** : un message d'avancement tardif du moteur réaffichait « Chargement… » et désactivait les boutons. Défaut introduit par la correction n° 6, trouvé par son test. | Moyenne | Les messages reçus après la fin d'une lecture sont ignorés. | E2E d'annulation. |
| 9 | **« Fiable » laissait croire à une garantie**, et une valeur « fiable » passait sans aucun geste. | Moyenne | Libellés « Lecture nette » et « Lecture incertaine », avertissement explicite, confirmation obligatoire de l'immatriculation et du VIN, et de toute lecture incertaine. | E2E : bouton inactif tant que rien n'est coché ; aucun mot « fiable » ou « garanti » à l'écran. |
| 10 | **Netteté calculée sur la moyenne** des mots : un mot mal lu était masqué par les autres. | Faible | Netteté = mot le moins bien lu. | Test unitaire. |
| 11 | **Texte de l'écran inexact** : « la photo n'est ni envoyée ni conservée » (le téléphone peut la garder dans sa galerie) et « le nom et l'adresse ne sont jamais lus » (le moteur lit tout en mémoire, c'est l'application qui écarte). | Faible | Texte corrigé, avec le conseil de supprimer la photo de la galerie. | Relecture. |
| 12 | **Validation côté serveur trop large** : un VIN de 17 caractères n'était contrôlé que sur son alphabet ; le type mine refusait « / » et « - ». | Faible | VIN de 17 caractères : contrôle complet, dont la clé de contrôle des VIN nord-américains. Type mine : lettres, chiffres et `/ - * .`. | Tests unitaires et E2E. |
| 13 | **Images trop petites mal lues** (6 rubriques sur 11 sur le spécimen basse résolution). | Faible | Agrandissement lissé jusqu'à 1 600 px. | Mesure : 10 rubriques exactes sur 11 au lieu de 6 sur ce spécimen, les autres spécimens inchangés (total 166 au lieu de 162). |

Ajouts de validation, sans correction : cohérence entre le préfixe du VIN et la marque (signalée sur les deux rubriques), valeurs
inhabituelles signalées (puissance au-delà de 600 kW, puissance fiscale au-delà de 60 CV, CNIT d'une longueur autre que 12 ou 15), code de
rubrique lu approximativement signalé, VIN ou plaque trouvés hors de leur rubrique signalés.

### 8.2 Zone C : vérifié

- **Transmission** : aucune requête du parcours ne contient le nom ou l'adresse du titulaire, ni d'image (E2E, toutes les requêtes).
- **Enregistrement** : rien en base (véhicule, journal d'audit du garage), aucun fichier écrit, rien dans le stockage du navigateur (E2E).
- **Journaux** : la console du navigateur ne contient ni le titulaire, ni le VIN, ni le CNIT (E2E). Le journal du serveur de production,
  relevé pendant le parcours complet, ne contient aucune de ces valeurs (contrôle manuel du 11 novembre, 23 lignes, 0 occurrence). Le code
  ne journalise que l'état et l'avancement du moteur, jamais le texte reconnu.
- **Relevé du protocole** : aucune valeur (test unitaire et E2E).

### 8.3 Limites qui restent

- **`'unsafe-inline'` dans `script-src`** : nécessaire aux scripts d'amorçage de Next sans nonce. Une CSP à nonce imposerait le rendu
  dynamique de toutes les pages. `connect-src 'self'` limite quand même où une donnée peut partir. À revoir si l'accueil peut devenir dynamique.
- **En-têtes du serveur web de production (nginx) non vus** : s'il ajoute sa propre CSP, la plus stricte des deux s'applique.
- **Cartes réelles** : la disposition exacte des rubriques et de la zone du titulaire n'a pas été observée. Les protections de la zone C
  sont testées sur des cas construits, pas sur de vraies cartes : c'est un critère bloquant du protocole.
- **Téléphones réels** : ouverture de l'appareil photo, format HEIC, durée, mémoire et confort des cases à cocher n'ont été vérifiés que
  dans un navigateur de test au gabarit d'un iPhone 13.
- **Mémoire** : vérifiée par l'absence de worker vivant, pas par une mesure de mémoire sur appareil.
- **Fichiers du moteur** : revalidés à chaque lecture (réponse 304), sans mise en cache longue.
- **Erreur d'un seul caractère** dans un VIN européen ou un CNIT, lue nettement : indétectable par le logiciel (pas de clé de contrôle
  obligatoire en Europe). D'où la confirmation obligatoire, qui reste un contrôle humain.
