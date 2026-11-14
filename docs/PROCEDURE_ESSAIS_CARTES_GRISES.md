# Essais sur cartes grises réelles : procédure simple

Pour qui : la personne qui réalise elle-même les essais, à l'atelier, avec un ou deux téléphones.
Durée : une demi-heure de préparation, puis environ 3 minutes par carte.
Le détail (échantillon, statistiques, protection des données) est dans [PROTOCOLE_TEST_CARTES_GRISES.md](PROTOCOLE_TEST_CARTES_GRISES.md).

Rien n'est déployé pour ces essais et aucun service payant n'est utilisé : l'application tourne sur votre ordinateur, le téléphone s'y
connecte par le Wi-Fi.

## Ce qu'il vous faut

- Un ordinateur avec le projet (branche `feature/identification-plaque`), Node 22, pnpm et PostgreSQL, sur le Wi-Fi du garage.
- Un iPhone et un téléphone Android si possible, sur le même Wi-Fi. À défaut, un seul téléphone.
- 30 cartes grises de clients qui ont signé l'accord (formulaire dans le protocole, section 2). Viser au moins 5 cartes anciennes, 8
  cartes pliées, usées ou plastifiées.
- Un cache en carton d'environ 9 cm sur 4 cm (facultatif, voir l'étape 6).

## Étape 1. Démarrer l'application de test (une fois)

Sur l'ordinateur, dans le dossier du projet :

```sh
git checkout feature/identification-plaque
pnpm install
node scripts/essais-carte-grise.mjs
```

Le script refuse de démarrer si la base de données n'est pas sur l'ordinateur lui-même : il ne peut pas toucher la production.
Il affiche une adresse de ce type :

```
http://192.168.1.23:3000/app/vehicules/new?mesure=1
```

Laissez la fenêtre ouverte pendant toute la séance.

## Étape 2. Préparer le téléphone (une fois par téléphone)

1. Ouvrir l'adresse affichée, **sans la fin** : `http://192.168.1.23:3000/register`. Créer un garage de test (nom et courriel fictifs).
2. Créer un client fictif (menu Clients), par exemple « Test Essai ».
3. Ouvrir l'adresse complète affichée par le script, celle qui finit par `?mesure=1`.
4. Vérifier que le bloc « Lire la carte grise » est présent. Après la première lecture, le bouton s'appelle « Enregistrer la mesure de la
   carte n° 1 » : c'est le mode relevé. S'il s'appelle « Reporter dans le formulaire », l'adresse ne finit pas par `?mesure=1`.

iPhone : ouvrir avec Safari. Android : ouvrir avec Chrome.

## Étape 3. Pour chaque carte

1. Faire signer l'accord au client.
2. Poser la carte à plat, sur un fond uni.
3. Toucher **« Photographier la carte grise »**, cadrer toute la carte, prendre la photo.
4. Attendre l'écran de vérification (quelques secondes).
5. **Comparer chaque ligne avec la carte et corriger** jusqu'à ce que l'écran reproduise exactement la carte.
   - Valeur déjà exacte : ne pas y toucher.
   - Valeur fausse ou manquante : la retaper.
   - Rubrique absente de la carte : laisser vide.
6. Choisir l'éclairage, l'état de la carte et son format dans les trois listes.
7. Si un nom, un prénom ou une adresse du titulaire apparaît dans une ligne, cocher la case prévue. **Ne pas le recopier ailleurs.**
8. Toucher **« Enregistrer la mesure de la carte n° … »**.
9. Supprimer la photo de la galerie du téléphone si elle y a été enregistrée. Rendre la carte.

Ne fermez pas l'onglet entre deux cartes : le relevé y est gardé. S'il est fermé par erreur, les cartes déjà relevées sont perdues et il
faut les refaire.

## Étape 4. Les cas à provoquer

Sur l'ensemble des 30 cartes, faites en sorte de couvrir ces situations. Cochez-les au fur et à mesure.

| Situation | Comment | iPhone | Android |
| --- | --- | --- | --- |
| Conditions normales | Lumière du jour ou bon éclairage, carte à plat | ☐ 10 cartes | ☐ 10 cartes |
| Faible lumière | Coin sombre de l'atelier, sans flash. Choisir « Faible lumière » dans la liste | ☐ 3 cartes | ☐ 3 cartes |
| Reflet | Carte plastifiée ou sous un néon, reflet visible sur la photo | ☐ 3 cartes | ☐ 3 cartes |
| Photo tournée | Téléphone tenu en travers, puis carte à l'envers | ☐ 2 cartes | ☐ 2 cartes |
| Photo de biais | Téléphone incliné, pas à la verticale de la carte | ☐ 2 cartes | ☐ 2 cartes |
| Carte ancienne | Immatriculation du type 1234 AB 76. Choisir « Ancien format » | ☐ toutes | ☐ toutes |
| Carte pliée ou usée | Choisir l'état dans la liste | ☐ toutes | ☐ toutes |
| Image importée | Prendre la photo avec l'appareil photo du téléphone, puis « Importer une image » | ☐ 3 cartes | ☐ 3 cartes |
| Photo HEIC (iPhone) | Réglages, Appareil photo, Formats : « Haute efficacité ». Puis « Importer une image » | ☐ 2 cartes | sans objet |
| Très grande photo | Appareil photo réglé sur sa définition maximale (48 ou 50 Mpx), puis « Importer une image » | ☐ 1 carte | ☐ 1 carte |

Pour une image importée, supprimez la photo de la galerie juste après la lecture.

## Étape 5. Trois points à observer et à noter sur papier

Sans jamais noter de valeur lue sur une carte :

1. « Photographier la carte grise » ouvre-t-il directement l'appareil photo ? (iPhone : oui ou non. Android : oui ou non.)
2. La photo prise depuis le site est-elle enregistrée dans la galerie ? (oui ou non, par téléphone)
3. Une photo HEIC importée est-elle lue, ou le message « Cette photo est au format HEIC… » s'affiche-t-il ?

Notez aussi tout incident : onglet qui se ferme pendant une lecture, lecture de plus de 20 secondes, message d'erreur inattendu.

## Étape 6. Essai du cache (5 cartes, facultatif)

Posez le cache en carton sur le nom et l'adresse du titulaire avant de photographier. La lecture des rubriques techniques doit rester la
même. C'est la protection la plus sûre : ce qui est caché n'est pas photographié.

## Étape 7. Récupérer le relevé

À la fin de la séance, sur chaque téléphone :

1. Toucher **« Télécharger le relevé (CSV) »**.
2. Envoyer le fichier sur l'ordinateur (câble, AirDrop, partage). Le renommer `releve-iphone.csv` ou `releve-android.csv`.
3. Fermer l'onglet : le relevé s'efface du téléphone.

Le fichier ne contient ni immatriculation, ni VIN, ni nom, ni date, ni identifiant du téléphone : seulement, par rubrique, « exact »,
« faux », « manque » ou « vide », et les conditions que vous avez choisies. Vous pouvez l'ouvrir pour le vérifier.

## Étape 8. Obtenir le verdict

Sur l'ordinateur, un rapport par téléphone :

```sh
node scripts/rapport-precision-carte-grise.mjs releve-iphone.csv > rapport-iphone.md
node scripts/rapport-precision-carte-grise.mjs releve-android.csv > rapport-android.md
```

La première ligne de chaque rapport donne le verdict :

| Verdict | Ce que cela veut dire |
| --- | --- |
| CONFORME sur cet échantillon | Tous les objectifs sont atteints sur vos 30 cartes. |
| NON CONFORME | Au moins un objectif manqué : le rapport dit lequel. Pas de fusion. |
| ÉCHANTILLON INSUFFISANT | Moins de 30 cartes : continuer les essais. |

Objectifs vérifiés par le rapport :

- immatriculation exacte sur 98 % des cartes, soit **aucune erreur sur 30** ;
- VIN, marque, modèle, énergie : 95 %, soit **une erreur au plus** sur 30 ;
- autres rubriques : 90 %, soit **trois erreurs au plus** sur 30 ;
- **aucune** valeur fausse que le logiciel n'aurait pas signalée ;
- **aucune** donnée du titulaire reprise.

Une rubrique non lue compte comme une erreur de lecture, même si vous l'avez saisie à la main.

Envoyez-moi les deux rapports (ou les deux fichiers CSV) : ils ne contiennent aucune donnée personnelle.

## En cas de difficulté

| Problème | Que faire |
| --- | --- |
| Le téléphone n'ouvre pas l'adresse | Vérifier que téléphone et ordinateur sont sur le même Wi-Fi, et que le pare-feu de l'ordinateur autorise le port 3000. |
| « Arrêt : la base de données est sur… » | Le fichier `.env` pointe vers un serveur distant. Les essais exigent une base locale. |
| La lecture échoue sur une carte | C'est un résultat : saisir toutes les rubriques à la main et enregistrer la mesure. |
| L'écran se vide après un rechargement | Le relevé est gardé tant que l'onglet reste ouvert : rouvrir l'adresse dans le même onglet. |
| La première lecture est lente | Normal : le module de lecture (environ 13 Mo) se charge une fois. |
