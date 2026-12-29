# Refonte de Binivole

Document à valider avant tout développement. Rédigé le 29 décembre 2026.

- Maquettes : <https://claude.ai/artifact/Xtqqs3eJ5zvrQNe84kVQgy>, copie dans `docs/maquettes/`
- Application actuelle : dépôt `Binivol-sigcode`, aucune ligne modifiée à ce jour

Les sections 1 à 6 décrivent ce qui change. Les sections 7 à 11 servent au développement.

## 1. Pourquoi

Binivole fait déjà beaucoup, mais l'information est dispersée : tâches, rappels et alertes sont sur
trois écrans, le menu change selon le profil, et rien ne montre l'activité réelle des bénévoles.

La refonte vise trois choses :

1. voir tout de suite ce qu'il y a à faire ;
2. suivre une personne du premier contact jusqu'au PSE ;
3. savoir qui fait quoi à l'unité locale (UL) : postes, réseaux, urgences.

**Réussi si** un responsable trouve sa prochaine action dès l'ouverture, si la fiche dit en un
écran ce qu'une personne peut faire et ce qui lui manque, et si le nombre de missions de chacun se
lit sans calcul.

**Hors du projet** : comptes pour les bénévoles, gestion des sessions de formation et de leurs
places, connexion automatique à Gaia ou Pegass, application à installer, thème sombre.

**À éviter** : des écrans chargés, des couleurs hors charte, une perte de données.

## 2. Règles communes

### Aspect

Style « Version claire » : fond blanc, bandeau vert pâle, cartes arrondies à icône nichée dans
l'angle, menu flottant.

| Usage                                    | Couleur               |
| ---------------------------------------- | --------------------- |
| Action principale, élément choisi        | `#78d2aa`, texte noir |
| Bandeau, cartes, boutons secondaires     | `#d6f2e5`             |
| En retard, expiré, message d'erreur      | `#f8cbc0`             |
| Bientôt, aujourd'hui                     | `#fff787`             |
| Repères d'icône                          | `#e9e5ff`, `#bee8f9`  |
| Point du logo, bord d'un champ en erreur | `#e30613`             |
| Texte                                    | `#000000`             |

Police : Plus Jakarta Sans. Un état ne se lit jamais par la seule couleur : il a toujours un mot.

### Nom et logo

L'application s'appelle **Binivole**, avec un « e » : logo « binivole. », titres des pages, e-mails,
aide. L'icône « b. » ne change pas de forme. Les noms techniques invisibles (dépôt, base,
`binivol_share`, adresse du site, cookies) restent tels quels.

### Ton

**Tutoiement partout** : écrans, messages d'erreur, aide, e-mails, dossier du candidat, page de
confidentialité. Phrases courtes, sans jargon. Les documents officiels de la Croix-Rouge (PDF) ne
sont pas réécrits.

### Menu, le même pour tous

| Rubrique    | Onglets                                |
| ----------- | -------------------------------------- |
| Aujourd'hui | Ma liste, Confiées, Projets            |
| Bénévoles   | Annuaire, Suivi, Compétences, Missions |
| Parcours    | Candidats, Stagiaires                  |
| Formations  | Inscriptions, À inscrire, Référentiel  |
| Chiffres    | Effectifs, Activité                    |

En haut : recherche, cloche, compte. L'administration et l'aide sont dans le compte.

### Droits : tout le monde peut tout faire

Chaque responsable connecté voit tout et peut tout modifier : fiches, candidats, formations,
missions, données sensibles, documents, résultat du B3 et administration, comptes compris.

Ce qui protège les données ne dépend plus du profil :

- il faut un compte actif de responsable ;
- les consultations sensibles et les modifications sont enregistrées, avec leur auteur ;
- un geste définitif demande une confirmation ;
- le dernier compte actif ne peut pas être désactivé.

Les profils (TOPAZE, ACTION, LASER, FORMAT, FORMAT GP, DIAMANT) deviennent des **fonctions** : elles
servent à remplir « Ma liste » et n'interdisent rien. Une tâche notée pour soi seul reste visible
de son auteur uniquement.

## 3. Ce que fait chaque rubrique

### Aujourd'hui

Remplace l'accueil, « À faire », les rappels et les alertes.

- **Ma liste** : une seule liste, en retard, aujourd'hui, cette semaine. Chaque ligne porte
  l'action à faire (Appeler, Relancer, Valider…). Elle ne contient que ce qui revient à la personne
  connectée, d'après ses tâches et sa fonction. Tout le reste est accessible dans les autres
  rubriques.
- Quatre compteurs filtrent la liste : En retard, Aujourd'hui, Semaine, À corriger.
- **Confiées** : ce que j'ai demandé à d'autres. **Projets** : les tâches d'équipe.

### Bénévoles

- **Annuaire** : recherche par nom ou NIVOL, raccourcis (À recycler, Secouristes, Stagiaires, Fiche
  à corriger), filtres « avec » et « sans ». Exemple : PSE sans ECG. Pour « avec » : toutes, ou
  l'une ou l'autre. Pour « sans » : sans l'une ou l'autre, ou sans aucune.
- **Suivi** : points à faire et personnes à relancer.
- **Compétences** : par compétence, ou en tableau. Pas de vue « Équipe ».
- **Missions** : poste, réseau, urgence, autre. On note le nom, la date, la durée et qui était là.
  Une mission à venir a des inscrits, qu'on confirme ensuite comme présents.

### Fiche

Quatre onglets : **Aperçu** (à traiter, peut faire, tronc commun, activité, prochain suivi),
**Formations**, **Activité**, **Dossier** (journal, coordonnées, documents, historique).

- Une formation prévue a un bouton **Valider** : obtenue (avec la date), pas obtenue, absence, ou
  changer la date.
- Sur ordinateur, Téléphone et E-mail affichent le numéro ou l'adresse en grand, avec un bouton pour
  copier. Sur téléphone, ils appellent ou écrivent.

### Parcours

**Candidats** : premier contact, rencontre, engagement, dossier, création Gaia. La candidature se
termine quand le NIVOL est ajouté : la personne devient stagiaire.

**Stagiaires** : deux parcours en parallèle, puis le PSE.

| Parcours     | Étapes                                                         |
| ------------ | -------------------------------------------------------------- |
| Tronc commun | CRB, GQS, TCAU, TCAS, dans l'ordre qu'on veut                  |
| Terrain      | découverte du matériel, puis stagiaire sur un poste de secours |

**Inscription au PSE** : possible quand le terrain est terminé et que chaque module du tronc commun
est fait ou a une date. Sinon le bouton est absent et l'écran dit ce qui manque. La règle
vaut pour les stagiaires, depuis tous les écrans. Pour les autres bénévoles, un prérequis manquant
affiche seulement un avertissement, comme aujourd'hui.

Chaque personne a un **journal** : commentaires avec auteur et date. Il reste sur la fiche après le
PSE.

### Formations

L'UL ne gère pas les sessions et ne connaît pas les places. Binivole note seulement **qui est inscrit
à quelle date**. Aucun écran ne parle de places.

- **Inscriptions** : les dates connues, les inscrits, les résultats à saisir. Une date peut être
  ajoutée librement. « Cette date est annulée » remet les inscrits dans « À inscrire ».
- **À inscrire** : qui attend quelle formation. La liste réunit les demandes enregistrées, les
  modules du tronc commun qui manquent aux stagiaires, le PSE des stagiaires prêts et les formations
  expirées ou à recycler. Une personne inscrite à une date en sort.
- **Référentiel** : durée de validité et prérequis.

### Chiffres

- **Effectifs** : secouristes, formateurs, bénurs, arrivées, évolution sur 12 mois,
  puis fidélisation et durée d'intégration. Les anciens blocs par profil disparaissent : leurs listes
  sont dans l'annuaire, Compétences et Formations.
- **Activité** : postes, réseaux, urgences, autres, heures, missions par mois, classement par
  bénévole, personnes sans mission depuis 6 mois.

### Dossier du candidat, sur téléphone

Quatre étapes au lieu de neuf : Ton identité, Te joindre, Personne à prévenir, Ton profil. Une
cinquième pour les moins de 18 ans : Ton parent ou tuteur.

- Enregistrement continu et reprise avec le même lien.
- Une réponse manquante est signalée sans bloquer. Tout doit être complet à l'envoi.
- Une seule signature pour les trois documents, au doigt ou en écrivant son nom. Pour un mineur, le
  parent signe ensuite sur le même téléphone.
- Avant 16 ans, l'autorisation parentale est obligatoire.
- Choix d'activités : Secourisme, Urgence et crises, Formation du public, Logistique, Communication.
- « Déjà bénévole », NIVOL et e-mail Croix-Rouge sont dans Ton profil, facultatifs. L'autorisation
  parentale est dans l'étape du parent, la demande d'adhésion dans Ton profil.
- Langues et compétences en texte libre, sans niveau ; diplômes sans année ni organisme.

## 4. Effacement de l'adresse et de la naissance

Ces deux informations ne servent qu'à créer le compte Gaia.

| Personne | À l'ajout du NIVOL                                                    |
| -------- | --------------------------------------------------------------------- |
| Majeure  | adresse et naissance (date et lieu) effacées                          |
| Mineure  | adresse effacée ; date de naissance gardée, puis effacée à ses 18 ans |

L'écran prévient que c'est définitif et demande de vérifier le NIVOL.

L'étude du code montre quatre conséquences :

1. **Annuler une intégration.** Aujourd'hui, TOPAZE peut l'annuler pendant 7 jours. Tous les
   responsables le pourront, mais l'adresse et la naissance devront être ressaisies avant de recommencer.
2. **E-mails d'anniversaire.** Ils s'arrêtent, faute de date. Les e-mails pour l'anniversaire
   d'engagement continuent.
3. **Attestation d'aptitude.** Elle contient la naissance et est refaite avec le NIVOL. Elle doit
   donc être rangée avant l'effacement. Si le rangement échoue, l'effacement attend et une
   alerte apparaît dans « Ma liste ».
4. **Copies.** Les réponses du dossier en ligne et les PDF signés contiennent aussi ces
   informations. Voir la décision 1 ci-dessous.

Les sauvegardes chiffrées gardent les anciennes valeurs jusqu'à leur propre expiration.

## 5. Décisions à confirmer

Valider ce document vaut accord sur ces choix. Chacun peut être changé.

| N°  | Sujet                                  | Proposition                                                                                                                                                                                                                                    |
| --- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Copies de l'adresse et de la naissance | Effacer aussi les réponses du dossier en ligne. **Garder les PDF signés**, qui servent de preuve, chaque consultation étant enregistrée.                                                                                                       |
| 2   | Bénévoles qui ont déjà un NIVOL        | À l'import du classeur, ne pas reprendre leur adresse ni leur naissance (sauf la naissance des mineurs). Si de vraies fiches existent déjà, les effacer en une fois, après une sauvegarde et un accord donné ce jour-là sur leur nombre exact. |
| 3   | Qui est stagiaire                      | Toute personne qui termine son intégration sans PSE. Un bouton « Ne vise pas le PSE » la sort du parcours. Pour les bénévoles actuels, aucun ajout automatique : on les ajoute à la main.                                                      |
| 4   | Missions passées                       | Saisie à la main à partir de la mise en service. Pas de reprise de l'historique : les chiffres sur 12 mois se remplissent peu à peu et l'écran indique depuis quand ils comptent.                                                              |
| 5   | « À relancer »                         | Aucune mission ni point de suivi depuis 3 mois. Réglable.                                                                                                                                                                                      |
| 6   | Parrainages                            | Retirés des écrans. Les données existantes restent en base, sans être montrées.                                                                                                                                                                |
| 7   | Fonctions (TOPAZE, FORMAT…)            | Gardées pour répartir les alertes dans « Ma liste ». Elles ne donnent et ne retirent aucun droit.                                                                                                                                              |
| 8   | GQS manquant                           | Signalé pour les stagiaires seulement, pour ne pas mettre en alerte tous les bénévoles expérimentés.                                                                                                                                           |

La règle d'effacement, l'ouverture de tous les droits (données sensibles et B3 compris) et le journal changent le traitement des
données. Ils doivent être présentés au délégué à la protection des données de la Croix-Rouge avant
d'utiliser de vraies données, avec les autres points de `docs/mise-en-service.md`.

## 6. Approches étudiées

| Approche                                             | Avantage                                                                                | Inconvénient                                                                                   |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **A. Remplacer rubrique par rubrique** (recommandée) | On voit et corrige au fur et à mesure. Règles, sécurité et tests existants sont gardés. | Pendant quelques lots, d'anciens écrans côtoient les nouveaux.                                 |
| B. Tout refaire à côté, puis basculer                | Aucun mélange de styles.                                                                | Rien d'utilisable avant la fin, deux versions à entretenir, bascule risquée.                   |
| C. Repartir de zéro                                  | Liberté totale.                                                                         | On perd la signature, le journal des consultations, la purge et leurs tests, qui fonctionnent. |

**Choix proposé : A.** Le premier lot change l'aspect et le menu de toute l'application, ce qui
réduit fortement le mélange.

## 7. Ordre de développement

Chaque lot est testé, montré en ligne avec des données fictives, puis validé avant le suivant.

| Lot | Contenu                                                                              | Dépend de  |
| --- | ------------------------------------------------------------------------------------ | ---------- |
| 1   | Nom et logo, couleurs, police, composants, menu, tutoiement dans toute l'application |            |
| 2   | Mêmes droits pour tous                                                               | 1          |
| 3   | Formations : dates libres, validation, annulation, À inscrire, Référentiel           | 1          |
| 4   | Missions et présences                                                                | 1          |
| 5   | Fiche et journal, sans l'effacement                                                  | 2, 3, 4    |
| 6   | Parcours : candidats et stagiaires                                                   | 3, 4, 5    |
| 7   | Annuaire, Suivi, Compétences                                                         | 2, 4       |
| 8   | Aujourd'hui                                                                          | 3, 4, 6, 7 |
| 9   | Chiffres                                                                             | 4          |
| 10  | Dossier du candidat                                                                  | 1          |
| 11  | Effacement de l'adresse et de la naissance                                           | 5, 10      |
| 12  | Retrait des anciens écrans, guides et documentation à jour                           | tous       |

L'effacement vient tard exprès : c'est la seule partie irréversible.

## 8. Changements techniques

### Pages

Les anciennes adresses redirigent vers les nouvelles, car des e-mails y mènent.

| Aujourd'hui                                                 | Demain                            |
| ----------------------------------------------------------- | --------------------------------- |
| `/`, `/a-faire`, `/rappels`, `/alertes`                     | `/`                               |
| `/a-faire/confiees`, `/a-faire/projets`                     | `/confiees`, `/projets`           |
| `/benevoles`, `/formations/trouver`                         | `/benevoles`                      |
| `/candidats/suivi`                                          | `/benevoles/suivi`                |
| `/formations/matrice`                                       | `/benevoles/competences`          |
| (nouveau)                                                   | `/benevoles/missions`             |
| `/candidats`                                                | `/parcours/candidats`             |
| (nouveau)                                                   | `/parcours/stagiaires`            |
| `/formations`, `/formations/sessions`, `/formations/saisie` | `/formations`                     |
| `/formations/attente`                                       | `/formations/a-inscrire`          |
| `/formations/referentiel`                                   | inchangé                          |
| tableau de bord DLUS de l'accueil                           | `/chiffres`, `/chiffres/activite` |
| `/moi`, `/aide`, `/admin/*`, `/dossier*`                    | inchangés, nouvel aspect          |

### Données

Uniquement des ajouts. Aucune table ni colonne supprimée dans ce projet.

- **Mission** : type (poste, réseau, urgence, autre), nom, date, heure de début facultative, durée,
  lieu facultatif, annulation tracée.
- **Présence à une mission** : personne, état (inscrit, présent, absent), rôle (dont « stagiaire »),
  heures si elles diffèrent de la durée de la mission. Une personne une seule fois par mission.
- **Commentaire** : personne, auteur, texte, date, archivage. Tout responsable peut le retirer, avec trace.
- **Parcours de stagiaire** : personne, début, date prévue et date faite de la découverte du
  matériel, fin et motif (PSE obtenu, ne vise pas le PSE, départ). Un seul ouvert par personne.
- **Naissance et adresse** : date d'effacement dans `PersonSensitive`, pour distinguer « effacée »
  de « jamais renseignée ».

L'étape « stagiaire sur un poste » est faite dès qu'une présence confirmée porte le rôle stagiaire
sur une mission de type poste. Elle n'est pas enregistrée une seconde fois.

### Formations

Le modèle actuel convient.

- Une date libre crée une `TrainingSession`, ou réutilise celle de la même formation le même jour.
  `capacity` n'est plus lu ni écrit. Le statut de souhait `WAITLISTED` s'affiche comme « en attente ».
- « À inscrire » est calculé à l'affichage (souhaits ouverts et besoins), sans créer de souhait.
- Obtenue : `PASSED` avec la date d'obtention, échéance calculée comme aujourd'hui.
- Pas obtenue ou absence : `FAILED` ou `ABSENT`, et la personne revient dans « À inscrire ».
- Date annulée : session et inscriptions annulées avec trace, souhaits rouverts.
- `CORE_TRAINING_CODES` devient CRB, GQS, TCAU, TCAS ; `CORE_INCOMPLETE` ne compte le GQS que pour un
  parcours de stagiaire ouvert. Le libellé affiché du TCAS est « Module du
  tronc commun ».

### Droits

`src/server/policy/matrix.ts` reste la seule source, et `authorize()` reste appelé partout : une
restriction pourra être remise sans réécrire les écrans.

- Toutes les actions sont accordées à tous les profils, sans condition de périmètre. Un compte actif
  sans profil a les mêmes droits. Seule exception : les tâches privées de leur auteur.
- Nouvelles actions : `mission.manage`, `journal.write`, `trainee.manage`.
- `visibility.ts` (filtres SQL), exports, recherche, cloche et e-mails suivent la même règle. Les
  personnes archivées sont accessibles à tous par un filtre.
- `LAST_TOPAZE` devient « dernier compte actif ».
- Le périmètre et le profil ne servent plus qu'à répartir les alertes de « Ma liste ». Une alerte
  sans fonction correspondante va à tout le monde.
- Le journal des consultations sensibles et la connexion sont inchangés. Tout responsable peut
  contresigner un dossier, sous son propre nom.

### Effacement

- Même transaction que l'ajout du NIVOL, une fois l'attestation rangée. Une tâche quotidienne efface
  la naissance des personnes devenues majeures et reprend les effacements en attente.
- Champs vidés : rue, complément, code postal, ville, pays, date, ville, département et pays de
  naissance ; et les mêmes champs dans `DossierSubmission.data`. L'autorisation parentale et le B3
  restent.
- Après une clôture annulée, la ressaisie remplit la fiche **et** la naissance dans
  `DossierSubmission.data`, que lit l'attestation. La clôture suivante la réclame, puis efface de
  nouveau.
- L'audit note l'effacement, jamais les valeurs.
- La règle d'alerte « fiche incomplète » ne réclame plus la naissance quand un NIVOL existe. Une
  naissance effacée signifie « personne majeure ».
- L'import du classeur ne réécrit ni adresse ni naissance d'une personne qui a un NIVOL, sauf la
  naissance d'un mineur.

### Dossier du candidat

- Les règles d'envoi, le lien sécurisé, les pièces et la signature existants sont gardés. Seuls
  l'ordre, la présentation et les textes changent, sauf les champs simplifiés de la section 3.
- « Déjà bénévole », NIVOL et e-mail Croix-Rouge ne sont plus obligatoires à l'envoi. Sans réponse,
  les cases correspondantes du PDF restent vides.
- Les brouillons commencés avant le changement restent lisibles (nouvelle version du format).
- Dans les PDF, les cases de niveau de langue et de compétence restent vides.
- Le mode « sur place » suit le même parcours et garde la vérification d'identité par le
  responsable.

### Ce qui ne doit pas casser

- `binivol_share`, lu par Binitenue : aucune colonne retirée ni renommée.
- Export et effacement RGPD : ils incluent missions, commentaires et parcours de stagiaire.
- Journal des consultations sensibles, exports, sauvegardes.

## 9. Qualité

- Tests existants gardés ou adaptés, jamais supprimés sans remplacement. Tests d'abord pour les
  règles : inscription au PSE, validation, droits, effacement. Les tests de refus par profil sont remplacés par
  des tests d'égalité des droits, et par des tests de refus sans compte ou avec un compte désactivé.
- L'effacement est testé pour une personne majeure, mineure, devenue majeure, et en cas d'échec du
  rangement.
- Accessibilité AA : cibles de 44 px, focus visible, clavier, animations réduites. Le vert
  `#78d2aa` sur blanc contraste trop peu pour délimiter un champ : les champs auront un bord noir
  fin. C'est le seul écart avec les maquettes, montré au lot 1.
- Vérification sur téléphone et sur ordinateur à chaque lot.
- Uniquement des données fictives dans le dépôt, les tests et les captures.
- Un test cherche les restes de vouvoiement dans les textes de l'application.

## 10. Point de départ

D'après `docs/mise-en-service.md`, l'application en ligne ne contient que des données fictives. À
revérifier avant le lot 1 : si de vraies données existent, sauvegarde et retour arrière testé avant
chaque lot qui modifie la base. Le travail part de la branche `feat/signature-sans-code`, en avance
d'un commit sur `main`.

## 11. Laissé au développement

- Noms exacts des tables et composants, découpage des commits, requêtes, animations.
- Écrans non dessinés, à faire dans le même style : formulaires du menu « Plus d'actions »,
  modification d'une date, ajout d'une formation au référentiel, saisie du B3, administration,
  connexion, relecture et contresignature du dossier.
- Filtres d'annuaire supplémentaires, repliés : suspendus, partis, archivés.
- `CLAUDE.md`, `docs/design-system.md`, `docs/permissions.md` et `docs/rgpd.md` sont mis à jour avec
  le lot qui les concerne.
