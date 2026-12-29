# Formations, compétences et nominations (étape 10)

**Pegass fait foi** pour les diplômes et l'aptitude : Binivol reflète ce qui y figure, il ne
délivre rien. Le code est dans `src/server/qualification.ts` (états), `src/server/warnings.ts`
(avertissements), `src/server/services/trainings.ts` (écritures et lectures) et les écrans
`/formations` et onglets Formations et Fonctions de la fiche.

## État unique par compétence

Une seule fonction pure (`trainingState`, `functionState`) donne, pour une personne et une entrée
du référentiel, un état repris de l'ancien outil (ADR-052). Pastille et libellé (`StatusDot`,
`qual-*` dans `src/lib/status.ts`), jamais la couleur seule.

| État              | Libellé                | Règle                                                                      |
| ----------------- | ---------------------- | -------------------------------------------------------------------------- |
| `VALID`           | Valide                 | réussite la plus récente, datée, non expirée                               |
| `VALID_UNDATED`   | Valide (date inconnue) | réussite sans date d'obtention                                             |
| `EXPIRING`        | Expire bientôt         | valide, échéance dans le délai d'alerte (`ALERT_DAYS_BEFORE_EXPIRY`, 60 j) |
| `EXPIRED`         | Expirée                | échéance passée                                                            |
| `REGISTERED`      | Inscrit(e)             | inscription, sans réussite valide                                          |
| `TO_CONFIRM`      | À confirmer            | résultat « À confirmer »                                                   |
| `FUNCTION_ACTIVE` | Fonction en cours      | nomination qui couvre le jour                                              |
| `FUNCTION_ENDED`  | Fonction terminée      | seulement des nominations terminées                                        |
| `NONE`            | Aucune                 | rien                                                                       |

- Les lignes **annulées** sont ignorées ; la **réussite la plus récente** compte (une
  réussite datée passe avant une non datée).
- Une inscription à une date **passée**, toujours « Inscrit », est un **résultat à saisir**
  (`pendingResult`).
- Échéance : `computeExpiresAt` (`src/server/reference.ts`) : validité en mois et/ou 31/12. Dans le
  référentiel réel, seules FCPSE et FCCI expirent au 31/12 de l'année d'obtention ; le moteur
  gère les deux règles. Modifier la validité d'une entrée recalcule les lignes en cours.
- Le SQL des échéances de l'annuaire (`deadlineSql`) est testé contre l'état pur sur le seed.

## Avertir sans bloquer (ADR-053)

On ne bloque pas le terrain. Seules les vraies erreurs bloquent : champ obligatoire, format,
date de fin avant le début, personne introuvable, **mineur et fonction interdite aux
mineurs**. Le reste est un **avertissement** affiché avant l'enregistrement, avec « Enregistrer
quand même ». L'audit garde une entrée `acceptedWarnings` par ligne écrite : l'identifiant de
la personne et les codes des avertissements acceptés, jamais un nom. Un effacement la retrouve
par l'identifiant de la ligne :

- date de réussite dans le futur ;
- prérequis manquant (non valide à la date de la formation) ;
- doublon (même personne, même formation, même date) ;
- nomination sans « autorisé par » ;
- personne non présente (candidat, parti, inactif, suspendu) ;
- personne déjà inscrite à une autre date de la même formation.

Une date n'a **pas de nombre de places** : elle n'est jamais complète (ADR-075).

`pnpm audit:clean-warnings` remplace d'anciens textes par des codes (`docs/mise-en-service.md`,
« Passage au lot 3 »).

Pour une saisie de groupe, les avertissements sont calculés **pour tout le groupe en une fois**.
Le client renvoie la clé des avertissements acceptés : si la situation a changé entre-temps, de
nouveaux avertissements s'affichent au lieu d'enregistrer.

## `/formations`

Les pages sont des onglets de la rubrique **Formations**. « Trouver » et la matrice (onglet
« Compétences ») sont dans la rubrique **Bénévoles**. Chaque page vérifie son action :

| Page         | Adresse                     | Qui                      | Contenu                                                                                        |
| ------------ | --------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------- |
| Inscriptions | `/formations`               | `trainingSession.manage` | résultats à saisir, dates à venir, dates passées ou annulées ; « Ajouter une date »            |
| Une date     | `/formations/sessions/<id>` | idem                     | inscrits, « Valider », résultats en lot, inscription, « Modifier », « Cette date est annulée » |
| À inscrire   | `/formations/a-inscrire`    | idem                     | par formation, qui attend et pourquoi ; cocher, choisir une date, « Inscrire »                 |
| Trouver      | `/formations/trouver`       | `training.read`          | jusqu'à 3 compétences valides (ET), une compétence absente (« Sans ») et un nom                |
| Compétences  | `/formations/matrice`       | `training.read`          | personnes × formations ; une case s'édite avec `training.write` (voir « Matrice »)             |
| Référentiel  | `/formations/referentiel`   | `reference.manage`       | ajout, libellé, catégorie, validité, 31/12, mineurs, prérequis, `managedBy`, actif             |

`/formations/sessions` et `/formations/saisie` mènent à `/formations`, `/formations/attente` à
`/formations/a-inscrire`. L'accès est vérifié avant de rediriger.

### Dates

- **Une date** (`training_sessions`) : une formation, un jour, au besoin une fin, un lieu et un lien
  Pegass. Une seule date en cours par formation et par jour : en ajouter une deuxième ouvre la première.
- Une ligne importée peut avoir un jour sans date commune. Elle est affichée avec les autres ;
  « Ouvrir cette date » crée la page.
- **Résultat** : « Obtenue » (`PASSED`, avec le jour d'obtention, l'échéance est recalculée), « Pas
  obtenue » (`FAILED`), « Absence » (`ABSENT`). Pas d'échec ni d'absence avant le premier jour. Un
  jour inconnu est demandé, **jamais inventé**.
- **Changer le jour** : les inscrits suivent. Impossible dès qu'un résultat est saisi. Déplacer une
  inscription n'envoie pas de nouvel e-mail au pôle Urgence.
- **Annuler** : motif obligatoire. Les inscriptions sont annulées au même instant que la date
  (`cancelled_at` identique), c'est ce qui les distingue d'une ligne annulée à part. Impossible avec un
  résultat saisi ou à confirmer.
- **Page plus à jour** : chaque écriture envoie ce que l'écran montrait (jour, résultat). Si
  quelqu'un l'a changé, rien n'est enregistré et « Recharger » garde la saisie.

### À inscrire

La liste est **calculée à l'affichage** (`src/server/trainingNeeds.ts`), rien n'est écrit. Une ligne
par personne (candidate, active ou en pause) et par formation, avec toutes ses raisons :

| Raison                  | Règle                                                                   |
| ----------------------- | ----------------------------------------------------------------------- |
| Demande                 | demande ouverte (`training_wishes`), par priorité puis ancienneté       |
| Pas obtenue, absence    | dernier résultat, de moins de 12 mois, ou sans date connue              |
| Date annulée            | la personne y était inscrite, jour de moins de 12 mois (`RETRY_MONTHS`) |
| Expirée, expire bientôt | échéance passée, ou dans `ALERT_DAYS_BEFORE_EXPIRY` jours               |
| Inscription sans date   | inscrite, sans aucun jour connu                                         |

Une inscription à une date en cours, ou un résultat plus récent, retire la personne de la liste.
Un résultat « À confirmer » la retire seulement tant qu'il est dans « Résultats à saisir »
(`awaitsConfirmation`). Le tableau de cas de `trainingNeeds.test.ts` fait foi.

- **Demandes** : s'inscrire passe la demande à `SCHEDULED`, réussir à `DONE`. Une date annulée ou un
  échec la rouvre.
- **Verrous** : la formation (verrou consultatif), les dates, les personnes, les lignes, puis les
  demandes, toujours dans cet ordre. La purge verrouille d'abord la personne : une écriture en même
  temps attend, puis la trouve effacée.
- **Référentiel** : jamais de suppression, une entrée se désactive. `seed:base` ne réécrit
  plus le référentiel ni ses prérequis à chaque déploiement.

## Trouver

- Seulement les présents (`ACTIVE`, `PAUSED`), **jamais les suspendus**, non archivés.
- Filtré **en SQL avant de compter** par la visibilité de l'annuaire (`visibleSql`,
  `person.directory.read`). Dès qu'une compétence est demandée (avec ou sans), la liste se
  limite en plus aux personnes dont le compte peut lire les formations (`training.read`,
  ADR-071).
- « Sans la compétence » : la personne n'en a pas d'état valide (négation exacte de « avec »),
  combinable avec les compétences demandées (« PSC mais pas PSE »).
- Une compétence est détenue quand son état est valide : réussite non expirée (datée ou non)
  ou nomination en cours.
- Cartes : nom, compétences demandées avec leur état, téléphone (`tel:`) et e-mail (`mailto:`)
  cliquables, « Copier les e-mails » (séparés par `;`). Téléphone et e-mail sont des champs de
  l'annuaire (`persons`), pas des données de `PersonSensitive`.

## Matrice

- Lignes : bénévoles présents (`training.read`) ; colonnes : formations actives.
- Avec `training.write` sur la personne (tout compte actif), chaque case est un
  bouton : il ouvre les lignes non annulées de cette formation pour elle, chargées à la
  demande (`matrixCellAction`). On peut **ajouter** une formation suivie (résultat, date,
  lieu ; avertissements puis « Enregistrer quand même »), **modifier** une ligne (résultat,
  date ; échéance recalculée) ou la **supprimer** : annulation avec motif, la ligne reste dans
  l'historique (jamais de suppression physique). Tout passe par `withAudit`.
- Sans `training.write`, la case reste en lecture seule. Sur téléphone, les cartes ne
  s'éditent pas : le nom ouvre l'onglet Formations de la fiche.

## Fiche

- **Formations** : lignes par catégorie avec l'état, l'échéance ; « Ajouter une formation »
  (avertissements), « Valider » et « Annuler » une ligne (motif), « Ajouter une demande ».
- **Fonctions** : « Nommer » (fonction, début, autorisé par, référence de décision,
  commentaire), « Terminer » (date de fin), « Annuler » (motif). Toutes les fonctions
  actives sont proposées à tous. « Nommée par » (`managedBy`, dans le référentiel) est un repère, plus
  un droit (ADR-074).
- Une nomination importée qui viole la règle des mineurs reste (le seed en montre une) ;
  l'étape 12 la signalera.

## Captures

`docs/captures/formations-1440.png`, `formations-a-inscrire-1440.png`, `formations-date-1440.png`,
`formations-trouver-1440.png`, `fiche-formations-1440.png`, et les mêmes en 834 et 390.
