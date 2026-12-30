# Formations, compétences et nominations

**Pegass fait foi** pour les diplômes et l'aptitude : Binivole reflète ce qui y figure, il ne
délivre rien. Le code est dans `src/server/qualification.ts` (états), `src/server/warnings.ts`
(avertissements), `src/server/services/trainings.ts` (écritures et lectures) et les écrans
`/formations` et l'onglet Formations de la fiche, fonctions comprises.

## État unique par compétence

Une seule fonction pure (`trainingState`, `functionState`) donne, pour une personne et une entrée
du référentiel, un état repris de l'ancien outil (ADR-052). Pastille et libellé (`StatusDot`,
`qual-*` dans `src/lib/status.ts`), jamais la couleur seule.

| État              | Libellé                      | Règle                                                                                |
| ----------------- | ---------------------------- | ------------------------------------------------------------------------------------ |
| `VALID`           | Valide                       | réussite la plus récente, datée, non expirée                                         |
| `VALID_UNDATED`   | Valide (date inconnue)       | réussite sans date d'obtention, sans échéance connue dépassée                        |
| `EXPIRING`        | Expire bientôt               | valide, échéance dans le délai d'alerte (`ALERT_DAYS_BEFORE_EXPIRY`, 60 j)           |
| `EXPIRED`         | Expirée                      | échéance passée                                                                      |
| `REGISTERED`      | Inscrit(e)                   | inscription, sans réussite valide                                                    |
| `TO_CONFIRM`      | À confirmer                  | résultat « À confirmer »                                                             |
| `FUNCTION_ACTIVE` | Fonction en cours            | nomination qui couvre le jour                                                        |
| `FUNCTION_ENDED`  | Fonction terminée            | seulement des nominations terminées                                                  |
| `WITHOUT_BASE`    | Formation de base à vérifier | formation continue réussie, sans la formation qu'elle garde en vie : aucune échéance |
| `DUE`             | À faire                      | FCCI à faire cette année, jamais faite ou échue                                      |
| `NONE`            | Aucune                       | rien                                                                                 |

- Les lignes **annulées** sont ignorées ; la **réussite la plus récente** compte (une
  réussite datée passe avant une non datée).
- Une inscription à une date **passée**, toujours « Inscrit », est un **résultat à saisir**
  (`pendingResult`).
- Échéance : `computeExpiresAt` (`src/server/reference.ts`) : validité en mois et/ou 31/12. Dans le
  référentiel, FCPSE et FCCI expirent au 31/12 de l'année d'obtention, FCFPSE au 31/12 de l'année
  suivante (12 mois, puis le 31/12) ; le moteur gère les deux règles. Modifier la validité d'une entrée recalcule les lignes en cours.
- Le SQL des échéances de l'annuaire (`deadlineSql`) est testé contre l'état pur sur le seed.

## Formations continues (ADR-094, ADR-095, ADR-099)

Trois règles, écrites une fois dans `src/server/qualification.ts` (`heldState`) et une fois en SQL
(`src/server/skillSql.ts`), testées l'une contre l'autre.

**Une FCFPSE vaut une FCPSE** jusqu'à sa propre échéance. FCPSE 2026 (31/12/2026) et FCFPSE 2026
donnent une FCPSE valide jusqu'au 31/12/2027 : la meilleure des deux dates compte.

- Une FCPSE ne vaut jamais une FCFPSE.
- Une FCFPSE pas obtenue, annulée, à confirmer ou seulement prévue ne vaut rien. Prévue à un jour connu,
  elle retire quand même le recyclage FCPSE de « À inscrire ».
- Une FCFPSE sans date compte seulement si aucune des deux n'a de date.
- La fiche dit pourquoi : « Par la FCFPSE du 12/05/2026 ». Le recyclage n'est dit qu'une fois, pour la
  formation qui décide.

**Une FCPSE ou une FCFPSE garde un PSE en vie.** Sans PSE réussi (PSE, PSE1 ou PSE2, avec ou sans date,
même expiré), elle n'a aucune échéance : ni « expire bientôt », ni « expirée », ni « À recycler », ni « À
inscrire », ni rappel, ni « expire sous 60 jours ». Un PSE prévu, à confirmer, pas obtenu ou annulé ne
suffit pas.

- La ligne reste sur la fiche, « Faite en mai 2026 », avec « PSE à vérifier » qui ouvre l'ajout du PSE.
- « À corriger » a une ligne « FCPSE sans PSE », jamais en retard.
- L'annuaire répond **non** à « avec FCPSE » : seule, elle ne permet rien. La personne est dans « sans
  FCPSE ».
- Saisir une FCPSE ou une FCFPSE sans PSE valide donne l'avertissement « prérequis manquant », même si le
  référentiel ne le demande pas.

**La FCCI est à faire chaque année par qui a la Formation chef d'intervention.** Une seule table,
`KEEPS_ALIVE`, dit quelle formation continue garde quelle formation en vie, et si elle est réclamée.

| Formation continue | Garde en vie                  | Réclamée à qui ne l'a jamais faite |
| ------------------ | ----------------------------- | ---------------------------------- |
| FCPSE, FCFPSE      | PSE (PSE1, PSE2)              | non                                |
| FCCI               | Formation chef d'intervention | oui, chaque année                  |

- L'année de la Formation chef d'intervention, rien à faire. À partir du 1er janvier suivant, il faut une FCCI
  valide. Une Formation chef d'intervention sans date demande une FCCI tout de suite.
- « FCCI à faire » est sur la fiche, dans « À inscrire » (« À faire chaque année »), dans « À corriger » et
  dans « À recycler ». Une seule ligne par personne, jamais en retard, même si une ancienne FCCI est échue.
- Une date prise retire la personne de « À inscrire » et de « À corriger ». Candidats, suspendus et partis ne
  sont pas relancés.
- Rien n'est perdu ni bloqué : la Formation chef d'intervention et la fonction CI restent.
- Si la FCCI est désactivée dans le référentiel, elle n'est réclamée nulle part.
- Une FCCI sans Formation chef d'intervention n'a pas d'échéance, comme une FCPSE sans PSE.

## Tronc commun et tronc commun PSE (ADR-095)

- **Tronc commun** (`CORE_TRAINING_CODES`) : CRB, GQS, TCAU, TCAS, pour tous les bénévoles.
- **Tronc commun PSE** (`REQUIRED_COMPANIONS`, PSE : OPR, ECG) : pour qui a le PSE valide. Sa carte est sur
  la fiche, avec « Inscrire » sous chaque module à faire. « À inscrire » liste qui n'a pas OPR ou ECG.

Les deux listes se règlent dans **Administration**, « Paramètres de l'unité locale ».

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

### Le seul refus : le PSE (ADR-082)

Un stagiaire s'inscrit au PSE quand chaque module est fait ou daté, le matériel fait et le poste fait. Sinon, le
serveur refuse, sans « Enregistrer quand même », et dit ce qui manque. Un candidat sans NIVOL est refusé
aussi. La vérification (`pseGate`) se fait après les verrous, sur chaque chemin : page d'une date, « À inscrire », fiche,
page du stagiaire, « Changer la date », tableau des compétences. Un résultat, une demande, un diplôme déclaré,
l'import et le changement de jour d'une date entière restent acceptés.

Annuler ensuite un module ne retire pas l'inscription au PSE : le message dit combien d'inscriptions sont à
vérifier.

Une date n'a **pas de nombre de places** : elle n'est jamais complète (ADR-075).

`pnpm audit:clean-warnings` remplace d'anciens textes par des codes (`docs/mise-en-service.md`,
« Passage au lot 3 »).

Pour une saisie de groupe, les avertissements sont calculés **pour tout le groupe en une fois**.
Le client renvoie la clé des avertissements acceptés : si la situation a changé entre-temps, de
nouveaux avertissements s'affichent au lieu d'enregistrer.

## `/formations`

Les pages sont des onglets de la rubrique **Formations**. « Compétences » est un onglet de la
rubrique **Bénévoles**. Chaque page vérifie son action :

| Page         | Adresse                     | Qui                      | Contenu                                                                                    |
| ------------ | --------------------------- | ------------------------ | ------------------------------------------------------------------------------------------ |
| Inscriptions | `/formations`               | `trainingSession.manage` | trois compteurs, les dates, et les personnes de la date choisie ; « Ajouter une date »     |
| Une date     | `/formations/sessions/<id>` | idem                     | inscrits, « Valider », résultats en lot, inscription, « Modifier », « Annuler cette date » |
| À inscrire   | `/formations/a-inscrire`    | idem                     | par formation, qui attend et pourquoi ; cocher, choisir une date, « Inscrire »             |
| Compétences  | `/benevoles/competences`    | `training.read`          | par compétence ou en tableau (voir « Compétences »)                                        |
| Référentiel  | `/formations/referentiel`   | `reference.manage`       | ajout, libellé, catégorie, validité, 31/12, mineurs, prérequis, `managedBy`, actif         |

`/formations/sessions` et `/formations/saisie` mènent à `/formations`, `/formations/attente` à
`/formations/a-inscrire`. `/formations/trouver` mène à l'annuaire avec les mêmes compétences,
`/formations/matrice` au tableau des compétences avec la même catégorie. L'accès est vérifié avant de
rediriger.

### Inscriptions

![Inscriptions](captures/formations-1440.png)

- **Trois compteurs** : « Résultats » et « À venir » montrent leurs dates seules (`?voir=resultats`,
  `?voir=a-venir`), « À inscrire » compte les personnes, une fois chacune, et ouvre leur page.
- **La liste** : d'abord ce qui attend (résultats à saisir, dates annulées qui gardent des inscrits), puis
  les dates à venir. Les dates passées ou annulées sont repliées.
- **La date choisie est dans l'adresse** (`?date=<id>`, ou `<formation>_<jour>` pour un jour importé sans
  page). Sur un ordinateur, elle est à côté de la liste ; sans choix, c'est la première. Sur un téléphone, elle
  s'ouvre dans une fenêtre. Les adresses s'écrivent dans `src/lib/trainingAddresses.ts` seulement.
- **Dans une date** : avant le jour, « Retirer » à côté de chaque nom ; dès le jour, « Valider ». Les résultats
  saisis sont repliés. Puis « Copier les e-mails », « Inscrire une personne » (qui attend cette formation, ou une
  recherche par nom) et « Cette date est annulée ». Ce sont les fenêtres et les règles de la page de la date.
- **Fiches archivées** : elles ne sont pas dans la liste des inscrits, une phrase les nomme. Annuler la date annule
  aussi leur inscription, et la fenêtre les compte.
- **Un seul nom** par personne : le nom d'usage, partout. La recherche la trouve aussi par son nom de naissance.
- « Ouvrir cette date » mène à cette page, pour changer le jour ou saisir plusieurs résultats.
- **Après un enregistrement**, la date reste affichée avec un message, même quand elle quitte la liste. Changer de
  compteur retire la date de l'adresse.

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
| Module du tronc commun  | stagiaire à qui il manque                                               |
| Tronc commun PSE        | PSE valide, et OPR ou ECG manque ; personne active ou en pause          |
| Parcours terminé        | stagiaire prêt pour le PSE, pas encore inscrit                          |

Une inscription à une date en cours, ou un résultat plus récent, retire la personne de la liste.
Une demande est saisie exprès : elle n'est jamais cachée. Si la formation est encore valide, au-delà
du délai d'alerte, la liste le dit (« formation encore valide »). Elle se retire (« Retirer la
demande ») dans la liste ou sur la fiche, onglet Formations.
Un résultat « À confirmer » la retire seulement tant qu'il est dans « Résultats à saisir »
(`awaitsConfirmation`). Le tableau de cas de `trainingNeeds.test.ts` fait foi.

- **Demandes** : s'inscrire passe la demande à `SCHEDULED`, réussir à `DONE`. Une date annulée ou un
  échec la rouvre.
- **Verrous** : la formation (verrou consultatif), les dates, les personnes, les lignes, puis les
  demandes, toujours dans cet ordre. La purge verrouille d'abord la personne : une écriture en même
  temps attend, puis la trouve effacée.
- **Référentiel** : jamais de suppression, une entrée se désactive. `seed:base` ne réécrit
  plus le référentiel ni ses prérequis à chaque déploiement.

## Détenir une compétence

Une seule règle, `heldSql` (`src/server/skillSql.ts`), miroir de `trainingState` et de `functionState` et
testée contre eux (ADR-080). Elle sert à « Avec », à « Sans », aux totaux de « Compétences » et aux
indicateurs de « Chiffres ». La fiche lit la même réussite (`qualificationsOf`).

- **Détenue** : la réussite la plus récente n'est pas expirée (dernier jour compris), ou une fonction
  est en cours. Une réussite datée passe avant une réussite sans date. Un recyclage prévu ne retire
  rien.
- **Non détenue** : expirée, prévue seulement, à confirmer, pas obtenue, annulée ; fonction terminée
  ou à venir. Un code inconnu ne correspond à personne.
- **« Sans » est la négation exacte de « Avec »**.
- **Équivalences** (`SKILL_HELD_BY`) : PSE1 et PSE2 valent PSE, PSE2 vaut PSE1, FCFPSE vaut FCPSE. Rien
  d'autre : PSC et GQS ne se déduisent pas de PSE.
- **FCPSE et FCFPSE** : détenues seulement avec un PSE réussi (voir « Formations continues »). De même, la
  FCCI demande la Formation chef d'intervention.

## « Peut faire » (ADR-099)

Ce que la personne peut faire sur le terrain, pas les formations suivies. Une seule fonction, `canDo`
(`src/server/personGlance.ts`), pour la fiche et pour la colonne de l'annuaire.

- **Montré** : PSE, PSE1, PSE2, OPR ; « PSE en réseau » pour qui a l'ECG et un PSE ; le droit d'enseigner
  (FPSE, FPSC, I_GQS, I_IPS, I_IPSEN, ASSIST_FORM) ; toutes les fonctions en cours.
- **Pas montré** : les autres formations (FCPSE, FCFPSE, FCCI, Formation chef d'intervention, Formation
  chauffeur, TCEO, PSC, tronc commun). Elles restent dans l'onglet **Formations** et les cartes de tronc commun.
- Un code ajouté plus tard : une fonction est montrée, une formation ne l'est pas.
- Filtres, « avec », « sans », Compétences et exports gardent tous les codes, sous leur nom.

## Trouver une équipe

Dans l'annuaire (`/benevoles`), bouton « Filtres ».

- `avec=PSE,OPR` : toutes ces compétences, ou au moins une avec `avecMode=une`. `sans=ECG,OPR` : il en
  manque au moins une, ou aucune n'est détenue avec `sansMode=aucune`. Les deux se combinent (« PSE
  sans ECG »). L'ancien `qualification=PSE` est lu comme `avec=PSE`.
- **Raccourcis** (`raccourci=`) : « À recycler » (une formation expirée ou proche de l'échéance, une FCCI à faire),
  « Secouristes » (l'indicateur de Chiffres), « Fiche à corriger », « Stagiaires » (la liste de **Parcours**, `docs/integration.md`).
- **Par défaut, les personnes actives et en pause.** Suspendus, inactifs, partis et archivés sont
  dans « Autres filtres ».
- `tri=mission` : d'abord qui n'a fait aucune mission, puis la plus ancienne dernière mission.
- « Copier les e-mails » (séparés par `;`) et l'export prennent toute la liste filtrée, ou les
  personnes cochées.
- Tout est filtré **en SQL avant de compter** (`directoryConditions`, visibilité comprise).

## Compétences

`/benevoles/competences`, deux vues :

- **Par compétence** : combien de personnes peuvent le faire, combien sont à recycler ou expirées.
  `?competence=PSE` montre ces personnes, avec appel, e-mail et « Voir dans l'annuaire ». Le total de
  ceux qui peuvent le faire est celui de l'annuaire (testé).
- **En tableau** (`?vue=tableau&categorie=SECOURS`) : le tableau ci-dessous.

### Tableau

- Lignes : bénévoles présents (`training.read`), suspendus compris et signalés ; colonnes :
  formations actives.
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
  (avertissements), « Valider » et « Annuler » une ligne (motif). « Ajouter une demande » est dans la carte
  « Demandes de formation », même vide.
- **Fonctions** : « Nommer » (fonction, début, autorisé par, référence de décision,
  commentaire), « Terminer » (date de fin), « Annuler » (motif). Toutes les fonctions
  actives sont proposées à tous. « Nommée par » (`managedBy`, dans le référentiel) est un repère, plus
  un droit (ADR-074).
- Une nomination importée qui viole la règle des mineurs reste (le seed en montre une) : l'alerte
  `MINOR_FORBIDDEN_FUNCTION` la signale.

## Captures

`docs/captures/formations-1440.png`, `formations-a-inscrire-1440.png`, `formations-date-1440.png`,
`competences-1440.png`, `competences-tableau-1440.png`, `annuaire-filtres-1440.png`, `fiche-formations-1440.png`.
