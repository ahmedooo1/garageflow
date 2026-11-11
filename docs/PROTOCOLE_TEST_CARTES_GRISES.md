# Protocole de test sur 30 cartes grises réelles

Branche `feature/identification-plaque`. À exécuter avant toute fusion. Aucune carte réelle n'a encore été testée : les chiffres connus
viennent de spécimens synthétiques (voir [LECTURE_CARTE_GRISE.md](LECTURE_CARTE_GRISE.md)).

## 1. Objectif et décision

Mesurer, rubrique par rubrique, la précision de la lecture sur de vraies cartes photographiées à l'atelier, puis décider.

| Critère | Seuil | Conséquence si non atteint |
| --- | --- | --- |
| Valeurs fausses présentées en « lecture nette » | **0** sur les 30 cartes | Bloquant : pas de fusion. Analyse de chaque cas, correction, nouveau test. |
| Nom ou adresse du titulaire repris dans une rubrique | **0** | Bloquant. |
| Précision des rubriques A, D.1, D.3, P.3 | 90 % ou plus | La rubrique n'est plus pré-remplie, seulement proposée à la saisie. |
| Précision des autres rubriques | 80 % ou plus | Idem, rubrique par rubrique. |
| Cartes lues en moins de 10 s sur le téléphone le plus lent | 27 sur 30 | Réduire le nombre d'essais d'orientation, ou réserver la fonction aux appareils récents. |

Ces seuils sont une proposition : ils se discutent avant le test, pas après.

## 2. Protection des données

Une carte grise porte le nom et l'adresse du titulaire. Le protocole est conçu pour qu'aucune donnée personnelle ne sorte de l'atelier.

- **Aucune image n'est conservée pour le test.** La photo est lue sur le téléphone, puis supprimée de la galerie avant la carte suivante
  (certains téléphones enregistrent la photo prise depuis un site web).
- **Le relevé ne contient aucune valeur** : ni immatriculation, ni VIN, ni marque, ni nom. Seulement, par rubrique, le résultat (exact,
  faux, manque, vide), la netteté affichée, la confiance, l'orientation, la durée et la taille de l'image. Vérifié par test automatique.
- **Aucun véhicule n'est créé** en mode relevé, et aucune requête d'écriture ne part vers le serveur (vérifié par test).
- **Rien n'est noté sur papier** qui identifie un véhicule ou une personne : la fiche de séance ne porte qu'un numéro d'ordre de 1 à 30.
- Le relevé reste dans l'onglet du navigateur jusqu'à son téléchargement, puis s'efface à la fermeture de l'onglet.
- Si une valeur du titulaire apparaît à l'écran dans une rubrique, on le note comme incident (numéro de carte et rubrique), sans recopier
  la valeur.

Base légale et information : à valider par vous. Le test porte sur des cartes de clients du garage, présentées pour une intervention, avec
leur accord exprès (formulaire ci-dessous). Un refus n'a aucune conséquence sur la prise en charge du véhicule.

### Formulaire d'accord (à imprimer, un par client)

> **Test d'un outil de lecture de carte grise**
>
> Le garage ………………………… teste un outil qui lit les caractéristiques techniques d'un véhicule sur sa carte grise (marque, modèle, numéro de
> série, puissance, énergie).
>
> - Votre carte grise est photographiée une fois, sur le téléphone du garage. La photo est lue sur ce téléphone, puis supprimée
>   immédiatement. Elle n'est envoyée à personne et n'est pas conservée.
> - Votre nom et votre adresse ne sont ni relevés ni enregistrés.
> - Le test ne garde que des résultats techniques anonymes (rubrique bien lue ou non), sans aucune information sur vous ni sur votre véhicule.
> - Vous pouvez refuser, sans aucune conséquence sur l'intervention.
>
> ☐ J'accepte que ma carte grise soit utilisée pour ce test.
>
> Date : …… / …… / ………… Signature :

Le formulaire signé reste au garage. Il n'est ni numérisé, ni rattaché au relevé.

## 3. Échantillon

30 cartes, choisies pour couvrir les cas réels plutôt qu'au hasard des arrivées :

| Critère | Répartition visée |
| --- | --- |
| Format | Au moins 20 cartes au format actuel (depuis 2009), au moins 5 plus anciennes |
| État | Au moins 8 cartes pliées, usées ou plastifiées |
| Énergie | Diesel, essence, au moins 3 électriques ou hybrides |
| Marques | Au moins 8 marques, dont 2 hors de la liste interne si possible |
| Titulaire | Au moins 3 véhicules en location (titulaire : société de financement) |
| Modèles à risque | Si possible un modèle dont le nom ressemble à un code de rubrique : Citroën C1, C3, C4, C5, BMW X1 ou Z4, Audi S1 |

Deux téléphones : un récent et le plus ancien encore utilisé à l'atelier. Chaque carte est lue sur les deux, soit 60 lectures.

## 4. Déroulement

Préparation, une fois :

1. Déployer la branche sur un poste de test (pas la production), ou la lancer en local : `pnpm install && pnpm build && pnpm start`.
2. Sur chaque téléphone, ouvrir `/app/vehicules/new?mesure=1` avec un compte de test. Le bloc « Lire la carte grise » passe en mode relevé.
3. Préparer une fiche de séance : téléphone (modèle), navigateur, éclairage (jour, néon, lampe), opérateur.

Pour chaque carte, après accord signé :

1. Poser la carte à plat sur un fond uni, sans reflet. « Photographier la carte grise ».
2. Attendre l'écran de vérification. Si la lecture échoue, l'écran s'affiche quand même, vide.
3. **Corriger chaque rubrique pour qu'elle reproduise exactement la carte.** Laisser vide une rubrique vide sur la carte. Ne pas toucher
   une valeur déjà exacte.
4. « Enregistrer la mesure de la carte n° … ». Le compteur du relevé augmente.
5. Supprimer la photo de la galerie du téléphone. Rendre la carte.
6. Sur la fiche de séance, noter seulement le numéro et l'état de la carte (neuve, pliée, usée, plastifiée) et tout incident.

À la fin de la séance : « Télécharger le relevé (CSV) », un fichier par téléphone. Le renommer `releve-<telephone>.csv`. Fermer l'onglet.

À faire aussi, hors relevé, sur trois cartes : le parcours normal (sans `?mesure=1`) jusqu'à la création du véhicule, pour vérifier que les
cases « Vérifié sur la carte » et le report dans le formulaire sont praticables au doigt.

## 5. Rapport

```sh
node scripts/rapport-precision-carte-grise.mjs releve-telephone-a.csv releve-telephone-b.csv > rapport.md
```

Le script produit, pour l'ensemble et par rubrique : présentes, exactes, fausses, manquantes, précision, **faux en lecture nette**, cartes
lues sans correction, durée médiane et maximale. Son code de sortie est 1 si une valeur fausse a été présentée en lecture nette.

Définitions :

- **exact** : lu comme sur la carte ;
- **faux** : lu autrement que sur la carte ;
- **manque** : non lu (ou lecture rejetée) alors que la carte porte une valeur ;
- **vide** : rien sur la carte, rien de lu (non compté) ;
- **précision** = exact / (exact + faux + manque).

Modèle du rapport, tel que produit sur les 17 spécimens synthétiques (11 novembre 2026, build de production) :

| Rubrique | Présente | Exact | Faux | Manque | Précision | Faux en lecture nette |
| --- | --- | --- | --- | --- | --- | --- |
| A Immatriculation | 17 | 16 | 0 | 1 | 94,1 % | 0 |
| B Date de 1re immatriculation | 17 | 13 | 0 | 4 | 76,5 % | 0 |
| D.1 Marque | 17 | 16 | 0 | 1 | 94,1 % | 0 |
| D.2 Type mine / TVV | 17 | 14 | 3 | 0 | 82,4 % | 0 |
| D.2.1 CNIT | 17 | 16 | 0 | 1 | 94,1 % | 0 |
| D.3 Dénomination commerciale | 17 | 17 | 0 | 0 | 100,0 % | 0 |
| E VIN | 17 | 13 | 0 | 4 | 76,5 % | 0 |
| P.1 Cylindrée | 14 | 13 | 0 | 1 | 92,9 % | 0 |
| P.2 Puissance (kW) | 17 | 16 | 0 | 1 | 94,1 % | 0 |
| P.3 Énergie | 17 | 16 | 0 | 1 | 94,1 % | 0 |
| P.6 Puissance fiscale | 17 | 16 | 0 | 1 | 94,1 % | 0 |

Total : 166 exactes sur 184 (90,2 %), 3 fausses, 15 manquantes, 0 fausse en lecture nette sur 121 lectures nettes.

## 6. Ce que le test doit aussi établir

Points que les spécimens ne permettent pas de trancher :

1. La disposition réelle des rubriques : la zone du titulaire est-elle toujours précédée de codes C.x lisibles ? Des lignes d'adresse sans
   code jouxtent-elles une rubrique technique ?
2. Le format réel de P.2 (entier ou décimal), de D.2 (caractères autres que lettres et chiffres) et de D.2.1 (12 ou 15 caractères).
3. La présence d'un code 2D-Doc sur les cartes (à noter simplement : oui ou non, par carte).
4. Le comportement de « Photographier » sur iPhone et sur Android : ouverture de l'appareil photo, format de l'image (JPEG, HEIC),
   enregistrement ou non dans la galerie.
5. La durée et la tenue mémoire sur le téléphone le plus ancien (une fermeture de l'onglet pendant la lecture est un incident à noter).
