# Suivi des bénévoles (étape 11)

Points de suivi, parrainages, attestation B3 (bulletin n° 3 du casier judiciaire), pauses, départs et retours. Les règles pures sont
dans `src/server/statusRules.ts` (testées par `src/server/__tests__/statusRules.test.ts`), les
services dans `src/server/services/followUps.ts`, `personWrites.ts` (`changePersonStatus`) et
`src/server/sensitive.ts` (B3).

## Points de suivi

- Le **point à 3 mois** est planifié à la clôture Gaia (étape 9).
- **Compléter un point** (onglet Activité de la fiche, `followUp.manage`) : date,
  mené par (la personne connectée), compte rendu court (2 000 caractères au plus) et prochaine
  date, par défaut **l'anniversaire de la date d'entrée** qui suit le point (`nextAnniversary`,
  29/02 → 28/02). Si aucun autre point n'est prévu, un **point annuel** est créé à cette date.
  Un point déjà complété ne peut pas l'être deux fois (écriture conditionnelle).
- Le compte rendu n'est **pas sensible** mais n'apparaît **dans aucune liste** (ADR-055). Il reste avec
  son point. Le journal de la fiche est un autre texte (ci-dessous).
- **Page « Suivi »** : `/benevoles/suivi`, onglet de la rubrique « Bénévoles ». `/candidats/suivi` y mène, avec `?responsable=moi`.
- **Trois cartes** filtrent la page (`?voir=retard`, `mois`, `relancer`) : « En retard », « Ce mois »
  (dans les 31 jours, `MONTH_DAYS`) et « À relancer ». Un second clic montre à nouveau tout.
  « Seulement avec moi » (`?responsable=moi`) garde les points dont la personne connectée est
  responsable (dernière candidature). Il n'existe pas sur « À relancer », où personne n'est désigné.
- **« Faire »** : appeler ou écrire, noter ce qui s'est dit, choisir le prochain point (3 mois,
  6 mois ou un an), ou « Reporter d'une semaine ».
- **Un seul point ouvert par personne** (`planFollowUp`) : planifier déplace le point ouvert, ou en
  crée un. Un point déplacé donne un nouveau rappel, à sa nouvelle date.
- La liste est filtrée en SQL par `visibleSql()`. Seules les personnes actives ou en pause y figurent.

## À relancer

Les personnes que personne n'a vues depuis longtemps (`peopleToCallBack`, ADR-080). Le délai est le
paramètre `CALL_BACK_MONTHS` : 3 mois par défaut, de 1 à 24.

- Y figure une personne active ou en pause, non archivée, dont la dernière mission, le dernier point
  fait et l'arrivée datent **tous** de plus de 3 mois. Une date inconnue ne la protège pas.
- N'y figure pas une personne qui a un point en retard ou prévu dans les 31 jours, ni une pause dont le
  retour est prévu dans plus de 31 jours.
- **Départ du calcul** : personne n'apparaît avant 3 mois de missions notées dans Binivole
  (`countingSince`). Avant, l'absence de mission ne veut rien dire. L'écran donne la date.
- « Planifier » demande la date, puis la personne quitte la liste. Les 20 premières s'affichent,
  « Voir tout » montre les autres.

## Journal

Onglet Dossier de la fiche (`journal.write`, ADR-079, `src/server/services/journal.ts`).

- Commentaire de 1 à 2 000 caractères, signé et daté par le serveur, sur toute personne, candidate ou
  archivée comprise. Les 20 derniers s'affichent ; « Voir plus » montre les autres.
- C'est le même journal sur la page d'un stagiaire (`docs/integration.md`, « Stagiaires »).
- Il ne se modifie pas : « Retirer », puis un nouveau commentaire. Tout responsable peut retirer.
- Ni information de santé, ni casier judiciaire, ni nom d'une autre personne : l'écran le rappelle.
- Le texte est masqué dans l'audit. Il reste dans l'export RGPD, même retiré, et part avec la purge
  (`docs/rgpd.md`).

## Parrainages

Ni la fiche (ADR-079) ni la page « Suivi » ne les montrent plus. Les données restent.

- Un parrain ne peut pas être son propre filleul et doit être actif et majeur (`assignMentor`,
  `src/server/services/candidacies.ts`).
- Aucun écran ne termine un parrainage. Un départ clôt ceux qui sont en cours.
- Un parrainage en cours place le filleul dans le périmètre DIAMANT pendant `NEW_VOLUNTEER_MONTHS`
  mois (12 par défaut) après son début, pas au-delà.

## Attestation B3 (encadrants réguliers de mineurs)

- **Aucune copie du casier** (ADR-054) : date, issue (`CLEAR` / `FLAGGED`), vérificateur, dans
  `PersonSensitive`. Dépôt d'un document `B3_ATTESTATION` refusé.
- Saisie par tout compte actif (`b3.manage`), une par année civile (`b3Due`).
- L'issue, `FLAGGED` compris (« Mention signalée »), est lisible par tout compte actif, à la demande
  (ADR-074). Chaque
  lecture passe par `readPersonSensitive` (journalisée dans `access_logs`).
- L'audit (`field = "b3Check"`) ne retient que la date ; la frise affiche « B3 vérifié » sans
  l'issue.
- Liste « B3 à vérifier » : dans **Aujourd'hui**, « À corriger » (`/?voir=corriger&regle=B3_DUE`), et non plus
  dans Suivi. Des dates, jamais l'issue. Elle suit la règle d'alerte `B3_DUE` : désactivée, la liste disparaît.

## Pauses, départs et retours

Le changement de statut de l'étape 5 est réutilisé (« Changer le statut » de la fiche) ; ses
transitions sont décidées par `decideStatusChange` :

| Transition          | Exigences                                                                                                                                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| → `PAUSED`          | début (par défaut aujourd'hui), reprise prévue et motif facultatifs                                                                                                                            |
| `PAUSED` → `PAUSED` | une autre reprise prévue, à partir de demain ; le début et le motif de la pause restent                                                                                                        |
| `PAUSED` → `ACTIVE` | reprise : dates de pause effacées, tracée                                                                                                                                                      |
| → `LEFT`            | date et motif ; nominations terminées à cette date (case cochée par défaut) et parrainages clos, dans la même transaction ; `purgeEligibleAt` = départ + `RETENTION_YEARS_AFTER_LEAVE` ans (5) |
| `LEFT` → `ACTIVE`   | « Retour d'un ancien », motif obligatoire ; `purgeEligibleAt` effacé. Changement de statut, ou bouton « Retour d'un ancien » (`person.return`)                                                 |

Un départ ferme le parcours de stagiaire, un retour le reprend (`docs/integration.md`).

Une personne candidate ne change de statut que par son intégration ; un retour au statut
candidat est refusé. La reprise prévue d'une pause est une ligne d'**Aujourd'hui** la semaine où elle
tombe, une alerte une fois dépassée, et un rappel quand la tâche quotidienne tourne (`docs/alertes.md`).

## Frise chronologique

Points de suivi, « B3 vérifié » (sans l'issue), pauses, « Pause prolongée » ou « Pause raccourcie » (avec la
nouvelle date, même sans motif), départ et « Retour d'un ancien bénévole » apparaissent dans « Historique complet », en bas de l'onglet Dossier.

## Seed de démonstration

Points en retard et à venir, un parrainage de 13 mois, un encadrant de mineurs sans B3 cette
année, une personne en pause dont la reprise est passée, une personne partie depuis 6 ans
(éligible à la purge), un retour d'ancien.
