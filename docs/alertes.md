# Alertes et rappels

Deux mécanismes complémentaires, à ne pas confondre :

- les **alertes** sont des contrôles de qualité **calculés** sur les données du moment : rien
  n'est stocké, une alerte disparaît dès que la donnée est corrigée (`src/server/alerts/`) ;
- les **rappels** sont des notifications **datées**, produites chaque matin par des règles
  réglables (`ReminderRule` → `Notification`, la cloche ; `src/server/reminders/`).

Les rappels et le récapitulatif par e-mail viennent de la tâche quotidienne (`docs/taches.md`). Tant
qu'elle n'est pas branchée sur le serveur, il n'y a **aucun rappel** ; les e-mails demandent en plus un
serveur d'envoi (`docs/mail.md`). `/admin/reglages`, « Tâche quotidienne », montre les dernières
exécutions. Les alertes, elles, fonctionnent toujours.

## Règles d'alerte

Elles ne portent que sur les **présents** (candidat, actif, en pause, suspendu), sauf la purge
(parti dont la date de purge est passée). Chacune se désactive dans `/admin/reglages`
(`ALERT_RULES_DISABLED`).

| Priorité | Code                       | Règle                                                                                         | Sujet       |
| -------- | -------------------------- | --------------------------------------------------------------------------------------------- | ----------- |
| Haute    | `TRAINING_EXPIRED`         | Formation expirée (dernière réussite échue)                                                   | formations  |
| Haute    | `MINOR_FORBIDDEN_FUNCTION` | Mineur nommé à une fonction interdite aux mineurs                                             | formations  |
| Haute    | `NIVOL_INVALID`            | Bénévole sans NIVOL ou NIVOL invalide                                                         | TOPAZE      |
| Haute    | `INACTIVE_REFERENCE`       | Nomination en cours ou inscription à venir sur une entrée inactive                            | formations  |
| Haute    | `ERASURE_PENDING`          | Adresse, naissance ou personnes à prévenir à effacer, seulement si `SENSITIVE_ERASURE` est ON | intégration |
| Moyenne  | `TRAINING_EXPIRING`        | Formation qui expire dans `ALERT_DAYS_BEFORE_EXPIRY` (60 j)                                   | formations  |
| Moyenne  | `PREREQUISITE_MISSING`     | Compétence valide sans prérequis à jour                                                       | formations  |
| Moyenne  | `MINOR_NO_PARENTAL_AUTH`   | Mineur sans autorisation parentale enregistrée                                                | intégration |
| Moyenne  | `B3_DUE`                   | B3 non vérifié cette année (encadrant régulier de mineurs)                                    | TOPAZE      |
| Moyenne  | `CORE_INCOMPLETE`          | Tronc commun incomplet (`CORE_TRAINING_CODES`), avec la date d'inscription                    | formations  |
| Moyenne  | `COMPANION_MISSING`        | Tronc commun PSE incomplet (`REQUIRED_COMPANIONS`, PSE → OPR, ECG)                            | formations  |
| Moyenne  | `COURSE_WITHOUT_BASE`      | FCPSE ou FCFPSE sans PSE, FCCI sans Formation chef d'intervention                             | formations  |
| Moyenne  | `COURSE_DUE`               | FCCI à faire cette année (Formation chef d'intervention)                                      | formations  |
| Moyenne  | `PURGE_DUE`                | Fiche à purger (`purgeEligibleAt` passé)                                                      | TOPAZE      |
| Moyenne  | `CANDIDACY_FOLLOW_UP_LATE` | Relance de candidat échue                                                                     | intégration |
| Moyenne  | `FOLLOW_UP_OVERDUE`        | Point de suivi en retard                                                                      | intégration |
| Moyenne  | `PAUSE_RETURN_PASSED`      | Reprise de pause dépassée                                                                     | intégration |
| Basse    | `RESULT_PENDING`           | Date passée, encore « Inscrit(e) »                                                            | formations  |
| Basse    | `PROFILE_INCOMPLETE`       | Fiche incomplète (e-mail, date de naissance sans NIVOL seulement)                             | intégration |
| Info     | `REFERENCE_NO_VALIDITY`    | Formation sans durée de validité ni règle du 31/12                                            | référentiel |

**Formation programmée** : une inscription datée, aujourd'hui ou plus tard, retire les alertes et le rappel
`TRAINING_EXPIRING` de cette formation (ADR-103).

**Tronc commun** : `CORE_TRAINING_CODES` vaut CRB, GQS, TCAU, TCAS. Les quatre sont demandés à
tous les bénévoles actifs ou en pause (ADR-095). « À inscrire » ajoute les modules qui manquent aux stagiaires seulement ; pour
les autres bénévoles, un tronc commun incomplet n'y ajoute personne : l'alerte suffit.

**Tronc commun PSE** : OPR et ECG, pour qui a le PSE valide, actif ou en pause. « À inscrire » liste toutes
les personnes à qui il en manque. L'alerte est dans « À corriger », jamais en retard. Sur la fiche, la carte
« Tronc commun PSE » le dit, et « À traiter » ne le répète pas dans « Aperçu ».

**FCPSE et FCFPSE** : `TRAINING_EXPIRED` et `TRAINING_EXPIRING` suivent la formation qui décide, FCPSE ou
FCFPSE, une seule fois. Sans PSE réussi, aucune des deux : `COURSE_WITHOUT_BASE` à la place, une seule ligne,
jamais en retard (`docs/formations.md`, « Formations continues »).

**FCCI** : `COURSE_DUE` remplace `TRAINING_EXPIRED`, pour les actifs et les personnes en pause. Une seule
ligne, jamais en retard dans « Aujourd'hui », et rien si une date est prise (ADR-099).

Un NIVOL **en double** est impossible : l'index unique de `persons.nivol` le refuse à
l'écriture (étape 2), il n'y a donc pas de règle pour lui. « Code inconnu » du référentiel est
de même impossible (clé étrangère) ; reste le code **inactif**.

## Qui voit quoi

Tout compte actif peut voir **toutes** les alertes (ADR-074). Les fonctions décident seulement
lesquelles sont **pour lui**. La correspondance est dans `src/server/policy/concern.ts`
(`TOPIC_FUNCTIONS`), avec son miroir SQL testé : elle ne donne ni ne retire aucun droit.

| Sujet       | Droit de lecture         | Fonctions concernées (« Pour moi »)                                                    |
| ----------- | ------------------------ | -------------------------------------------------------------------------------------- |
| formations  | `alert.training.read`    | TOPAZE ; FORMAT (hors candidats) ; ACTION, LASER, FORMAT GP pour les personnes suivies |
| intégration | `alert.integration.read` | TOPAZE ; DIAMANT pour les personnes suivies                                            |
| TOPAZE      | `alert.admin.read`       | TOPAZE                                                                                 |
| référentiel | `reference.manage`       | TOPAZE, FORMAT                                                                         |

- **Pour moi** : ce que suit une des fonctions du compte, et les alertes d'intégration des candidats
  dont il est responsable (candidature ouverte), quelle que soit sa fonction. C'est le contenu du
  récapitulatif par e-mail. Sur **Aujourd'hui**, une alerte déjà dite par une de mes lignes n'est pas
  répétée dans « À corriger ».
- **Toutes** : la même liste pour tout le monde. C'est aussi le compte affiché dans l'annuaire et en
  tête d'une fiche.
- **Rien ne se perd** : une alerte qu'aucun compte actif ne suit par ses fonctions est « pour moi »
  chez tout le monde. **Comptes** signale les fonctions que personne n'a.
- Un compte sans fonction n'a rien « Pour moi » (« Rien à corriger pour toi »), sauf dans ces deux cas.

## Affichage

- **Aujourd'hui**, partie « À corriger », puis `/?voir=corriger` : choix « Pour moi » ou « Toutes »
  (`&pour=tous`), une rangée par personne, regroupées par ce qu'il faut corriger, la priorité la plus haute
  en premier. Filtres priorité, règle, responsable (« Mes candidats » : responsable de la candidature
  ouverte, sinon de la dernière). `&fiche=P-00012` limite à une personne. Une règle ou une personne,
  sans `pour`, ouvre « Toutes ».
- **« Pour moi » ne répète pas** ce qu'une de mes lignes dit déjà ; « Toutes » montre tout.
- **Un stagiaire a une seule rangée** : sa prochaine étape, et ce qui manque à son tronc commun. Elle dit
  aussi un module expiré, et prend la priorité la plus haute de ce qu'elle remplace.
- `ERASURE_PENDING` n'est ni affichée ni proposée dans le filtre tant que `SENSITIVE_ERASURE` est OFF. Son
  bouton « Voir l'arrivée » mène à la raison et à ce qu'il faut faire. Comme les autres, elle est dans le
  récapitulatif par e-mail, sans adresse ni date de naissance.
- `/alertes?…` redirige ici avec ses filtres.
- Le **nombre d'alertes** s'affiche dans l'annuaire (pastille près du nom) et en tête de la fiche.
- Calcul à la demande en sept requêtes groupées, sans N+1 ; testé à 500 personnes sous une
  seconde (`automation.db.test.ts`).
- Les faits sensibles nécessaires (âge, date du dernier B3, autorisation parentale) sortent
  de `sensitive.ts` sous forme dérivée, jamais la date de naissance (ADR-058).

## Règles de rappel

Réglables dans `/admin/reglages` : active, délai, fonctions destinataires. Un rappel va
(`reminderReceivers`) :

1. aux comptes actifs dont une fonction est destinataire de la règle **et** suit la personne ; un
   rappel de formation ne va à ACTION, LASER ou FORMAT GP que si la formation est de leur périmètre ;
2. sinon à tous les comptes qui ont une fonction destinataire. C'est le cas d'une reprise de pause
   ou d'un point de suivi pour une personne que DIAMANT ne suit plus ;
3. sinon, si personne n'a ces fonctions, à tous les comptes actifs.

**En plus**, le responsable d'une candidature ouverte reçoit les rappels d'intégration de son
candidat, quelle que soit sa fonction, et jamais deux fois. Il ne remplace personne. Si son compte est
désactivé, il ne reçoit rien et les trois règles ci-dessus suffisent.

| Règle               | Par défaut                                                             | Destinataires         |
| ------------------- | ---------------------------------------------------------------------- | --------------------- |
| `CANDIDACY_IDLE`    | Candidature sans action depuis 7 j                                     | DIAMANT               |
| `DOSSIER_UNSIGNED`  | Dossier envoyé, non signé après 5 j (+ relance du candidat par e-mail) | DIAMANT               |
| `TRAINING_EXPIRING` | Formation à échéance dans 60 j                                         | FORMAT, ACTION, LASER |
| `FOLLOWUP_DUE`      | Point de suivi arrivé                                                  | DIAMANT               |
| `PERSON_INACTIVE`   | Sans activité depuis 6 mois                                            | TOPAZE                |
| `B3_ANNUAL`         | En janvier, B3 à vérifier                                              | TOPAZE                |
| `PAUSE_RETURN`      | Reprise de pause arrivée                                               | DIAMANT               |
| `GREETINGS_REVIEW`  | Le 31/12, relire les textes d'anniversaire                             | TOPAZE                |

**Activité** (règle « sans activité ») : une formation (date de la ligne ou de sa
date commune), une nomination (début) ou un point de suivi fait. Une personne entrée depuis moins
de 6 mois n'est pas concernée.

**Dédoublonnage** : `dedupeKey` = règle + objet + échéance (ex.
`TRAINING_EXPIRING:<personne>:<formation>:2026-12-31`), unique par destinataire en base :
jamais deux fois la même notification, même si la tâche est rejouée.

**Cloche** : nombre de non lus, panneau des derniers rappels, avec les plus anciens à la demande,
« Tout marquer comme lu ». Il n'y a plus de page à part.
