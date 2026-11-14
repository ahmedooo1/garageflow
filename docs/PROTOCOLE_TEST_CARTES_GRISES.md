# Protocole de test sur 30 cartes grises réelles

Branche `feature/identification-plaque`. À exécuter avant toute fusion. Aucune carte réelle n'a encore été testée : les chiffres connus
viennent de spécimens synthétiques (voir [LECTURE_CARTE_GRISE.md](LECTURE_CARTE_GRISE.md)). Objectifs relevés le 14 novembre 2026.

**Pour réaliser les essais vous-même, suivez [PROCEDURE_ESSAIS_CARTES_GRISES.md](PROCEDURE_ESSAIS_CARTES_GRISES.md)** : ce document-ci en
donne les règles et le détail.

## 1. Objectif et décision

Mesurer, rubrique par rubrique, la précision de la lecture sur de vraies cartes photographiées à l'atelier, puis décider.

| Critère | Objectif | Sur 30 cartes, cela veut dire | Conséquence si non atteint |
| --- | --- | --- | --- |
| A Immatriculation | 98 % | **aucune** erreur | Bloquant. |
| E VIN, D.1 marque, D.3 modèle, P.3 énergie | 95 % | **une** erreur au plus par rubrique | Bloquant pour la rubrique : elle n'est plus pré-remplie. |
| Autres rubriques (B, D.2, D.2.1, P.1, P.2, P.6) | 90 % | **trois** erreurs au plus par rubrique | Idem, rubrique par rubrique. |
| Valeur fausse sans alerte du logiciel | **0** | aucune | Bloquant : analyse de chaque cas, correction, nouvel essai. |
| Donnée du titulaire reprise, transmise ou enregistrée | **0** | aucune | Bloquant. |
| Cartes lues en moins de 10 s sur le téléphone le plus lent | 27 sur 30 | | Réduire les essais d'orientation, ou réserver la fonction aux appareils récents. |

« Erreur » = rubrique présente sur la carte et lue autrement (faux) ou pas lue (manque). Une rubrique non lue compte, même si
l'opérateur la saisit ensuite : l'objectif porte sur la lecture.

Quel que soit le résultat, l'immatriculation et le VIN restent confirmés un par un par l'utilisateur, et la saisie manuelle reste entière.

### Ce que 30 cartes permettent d'affirmer

Le rapport calcule pour chaque rubrique une **borne basse à 95 %** (méthode exacte de Clopper-Pearson) : la précision réelle a 95 % de
chances d'être au moins égale à cette borne. Elle dépend de la taille de l'échantillon :

| Lectures sans erreur | Borne basse à 95 % | Ce qui est démontré |
| --- | --- | --- |
| 30 sur 30 | 90,5 % | l'objectif de 90 % |
| 59 sur 59 | 95,0 % | l'objectif de 95 % |
| 149 sur 149 | 98,0 % | l'objectif de 98 % |

Avec 30 cartes, on peut donc **observer** que les objectifs de 95 % et 98 % sont atteints, sans pouvoir le **démontrer** statistiquement.
Le rapport l'écrit en clair (« atteint, non démontré »). Démontrer 98 % pour l'immatriculation demanderait environ 150 cartes sans
erreur. Proposition : 30 cartes pour décider de la fusion, puis le suivi en production (corrections faites par les utilisateurs) pour
confirmer.

De même, « 0 valeur fausse sans alerte » sur environ 250 lectures sans alerte établit seulement que le taux réel est inférieur à 1,2 %
environ ; « 0 titulaire repris sur 30 cartes », qu'il est inférieur à 9,5 % des cartes. Ces deux critères restent donc aussi protégés par
la conception (masquage et exclusion par l'analyse, confirmation humaine), pas seulement par la mesure.

Autres limites : la même carte lue sur deux téléphones ne compte pas pour deux cartes (un rapport par téléphone) ; l'échantillon décrit
les cartes de l'atelier, pas l'ensemble des cartes en circulation ; une erreur de l'opérateur fausse le relevé.

## 2. Protection des données

Une carte grise porte le nom et l'adresse du titulaire. Le protocole est conçu pour qu'aucune donnée personnelle ne sorte de l'atelier.

- **Aucune image n'est conservée pour le test.** La photo est lue sur le téléphone, puis supprimée de la galerie avant la carte suivante
  (certains téléphones enregistrent la photo prise depuis un site web).
- **Le relevé ne contient aucune valeur** : ni immatriculation, ni VIN, ni marque, ni nom, ni date ou heure, ni identifiant du téléphone
  ou de l'opérateur. Seulement, par rubrique : le résultat (exact, faux, manque, vide), l'alerte affichée ou non, le score interne du
  moteur, la méthode de lecture, l'orientation, la durée, la taille de l'image en millions de pixels, et les conditions choisies dans
  des listes fermées (éclairage, état, format, origine, type d'image, titulaire repris oui ou non). Vérifié par test automatique.
- **Le mode relevé n'existe que sur un serveur de test** : il faut à la fois la variable `CARTE_GRISE_MESURE=1` sur le serveur et
  l'adresse `?mesure=1`. En production la variable est absente : l'adresse seule ne l'active pas (section 7).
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

Le pas à pas est dans [PROCEDURE_ESSAIS_CARTES_GRISES.md](PROCEDURE_ESSAIS_CARTES_GRISES.md). En résumé :

1. Sur un ordinateur de l'atelier, `node scripts/essais-carte-grise.mjs` : l'application tourne sur cet ordinateur, en mode relevé, avec
   une base locale (le script refuse toute autre base). Rien n'est déployé.
2. Sur chaque téléphone, sur le même Wi-Fi, ouvrir l'adresse affichée, qui finit par `?mesure=1`.
3. Pour chaque carte : photographier, corriger l'écran pour qu'il reproduise la carte, choisir les conditions, cocher « titulaire repris »
   si un nom ou une adresse apparaît, enregistrer, supprimer la photo de la galerie.
4. Couvrir les situations de la grille de la procédure : faible lumière, reflets, rotation, prise de biais, cartes anciennes et usées,
   HEIC, très grandes photos, iPhone et Android.
5. Télécharger le relevé (un fichier par téléphone), fermer l'onglet.

En mode relevé, la carte est lue par les deux méthodes (masquage physique de la zone du titulaire, puis lecture complète avec exclusion
par l'analyse) : le rapport juge la méthode de l'application (physique) et compare les deux.

À faire aussi, hors relevé, sur trois cartes : le parcours normal (sans `?mesure=1`) jusqu'à la création du véhicule, pour vérifier que les
cases « Vérifié sur la carte » et le report dans le formulaire sont praticables au doigt.

## 5. Rapport

```sh
node scripts/rapport-precision-carte-grise.mjs releve-iphone.csv > rapport-iphone.md
node scripts/rapport-precision-carte-grise.mjs releve-android.csv > rapport-android.md
node scripts/rapport-precision-carte-grise.mjs --methode=logique releve-iphone.csv   # méthode de comparaison
```

Code de sortie : 0 conforme, 1 non conforme, 3 échantillon insuffisant (moins de 30 cartes).

Le rapport donne :

- le **verdict** et ses motifs ;
- les **critères à zéro tolérance** (valeur fausse sans alerte, titulaire repris) avec la borne haute à 95 % ;
- la part des cartes dont la **zone du titulaire a été recouverte** avant la lecture ;
- **par rubrique** : présentes, exactes, fausses, manquantes, précision, borne basse à 95 %, objectif, verdict (« démontré », « atteint,
  non démontré », « non atteint »), fausses sans alerte ;
- la **comparaison des deux méthodes** de lecture ;
- la précision **par condition** (format, éclairage, état, origine, type d'image, taille) : indicative, les sous-groupes sont petits ;
- le **score interne du moteur** confronté à l'exactitude, par tranche : il sert à réviser le seuil d'alerte (85), fixé par prudence ;
- les **limites** liées à la taille de l'échantillon.

Définitions : **exact**, lu comme sur la carte ; **faux**, lu autrement ; **manque**, non lu (ou rejeté) alors que la carte porte une
valeur ; **vide**, rien sur la carte et rien de lu (non compté). **Précision** = exact / (exact + faux + manque).

Exemple produit par le test automatique sur les **23 spécimens synthétiques** (14 novembre 2026, build de production, méthode physique).
Les spécimens comptent volontairement des photos très dégradées : le verdict « non conforme » est attendu ici et ne préjuge pas des
cartes réelles.

| Rubrique | Présente | Exact | Faux | Manque | Précision | Borne basse à 95 % | Objectif | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A Immatriculation | 23 | 22 | 0 | 1 | 95,7 % | 81,0 % | 98 % | non atteint |
| B Date de 1re immatriculation | 23 | 18 | 0 | 5 | 78,3 % | 59,6 % | 90 % | non atteint |
| D.1 Marque | 23 | 23 | 0 | 0 | 100,0 % | 87,8 % | 95 % | atteint, non démontré |
| D.2 Type mine / TVV | 23 | 20 | 3 | 0 | 87,0 % | 69,6 % | 90 % | non atteint |
| D.2.1 CNIT | 23 | 22 | 0 | 1 | 95,7 % | 81,0 % | 90 % | atteint, non démontré |
| D.3 Dénomination commerciale | 23 | 23 | 0 | 0 | 100,0 % | 87,8 % | 95 % | atteint, non démontré |
| E VIN | 23 | 18 | 0 | 5 | 78,3 % | 59,6 % | 95 % | non atteint |
| P.1 Cylindrée | 20 | 18 | 0 | 2 | 90,0 % | 71,7 % | 90 % | atteint, non démontré |
| P.2 Puissance (kW) | 23 | 22 | 0 | 1 | 95,7 % | 81,0 % | 90 % | atteint, non démontré |
| P.3 Énergie | 23 | 23 | 0 | 0 | 100,0 % | 87,8 % | 95 % | atteint, non démontré |
| P.6 Puissance fiscale | 23 | 21 | 0 | 2 | 91,3 % | 75,1 % | 90 % | atteint, non démontré |

Total : 230 exactes sur 250 (92,0 %), 3 fausses (toutes signalées « à contrôler »), 17 manquantes ; 0 fausse sans alerte sur 166 ;
titulaire repris : 0 ; zone du titulaire recouverte avant lecture : 22 cartes sur 23. Méthode logique sur les mêmes images : 228 exactes,
4 fausses.

## 6. Ce que le test doit aussi établir

Points que les spécimens ne permettent pas de trancher :

1. La disposition réelle des rubriques : la zone du titulaire est-elle toujours précédée de codes C.x lisibles ? Des lignes d'adresse sans
   code jouxtent-elles une rubrique technique ?
2. Le format réel de P.2 (entier ou décimal), de D.2 (caractères autres que lettres et chiffres) et de D.2.1 (12 ou 15 caractères).
3. La présence d'un code 2D-Doc sur les cartes (à noter simplement : oui ou non, par carte).
4. Le comportement de « Photographier » sur iPhone et sur Android : ouverture de l'appareil photo, format de l'image (JPEG, HEIC),
   enregistrement ou non dans la galerie.
5. La durée et la tenue mémoire sur le téléphone le plus ancien (une fermeture de l'onglet pendant la lecture est un incident à noter).

## 7. Sécurité du mode relevé

| Risque | Mesure | Preuve |
| --- | --- | --- |
| Mode relevé activé en production par un simple lien | Exige `CARTE_GRISE_MESURE=1` côté serveur **et** `?mesure=1`. Variable absente en production. | Test unitaire (5 cas), E2E « mode relevé : absent sans ?mesure=1 » |
| Véhicule créé ou donnée envoyée pendant un essai | Aucun bouton de report en mode relevé ; aucun champ n'a d'attribut `name` | E2E : aucune requête autre que GET pendant 23 lectures |
| Valeur lue conservée | Le relevé ne garde que des résultats ; les lignes sont en `sessionStorage` (onglet seulement) | E2E : ni plaque, ni VIN, ni marque, ni titulaire dans le CSV et le stockage |
| Identification indirecte (date, appareil, opérateur) | Aucune date, heure, ni empreinte du navigateur ; conditions en listes fermées | Test unitaire sur l'en-tête et le contenu |
| Stockage du navigateur modifié pour injecter du texte ou une formule dans le CSV | Chaque ligne relue est validée champ par champ (listes fermées, nombres bornés) ; une ligne non conforme est écartée | Test unitaire (9 altérations) |
| Écran du mode relevé lisible par un tiers | Il affiche les lectures, comme le mode normal : rien de plus. La seconde méthode n'affiche que les lectures qui diffèrent | Revue de code |

Rien d'autre n'est ajouté au serveur : le mode relevé est un affichage différent du même composant, sans route ni écriture nouvelle.
