# Suivi des bénévoles

Points de suivi, journal, attestation B3 (bulletin n° 3 du casier judiciaire), pauses, départs et retours. Les règles pures sont
dans `src/server/statusRules.ts` (testées par `src/server/__tests__/statusRules.test.ts`), les
services dans `src/server/services/followUps.ts`, `personWrites.ts` (`changePersonStatus`) et
`src/server/sensitive.ts` (B3).

## Points de suivi

![Suivi](captures/suivi-liste-1440.png)

- Le **point à 3 mois** est planifié quand le NIVOL est ajouté.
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

Conservés, sans écran (ADR-079) : on n'en attribue plus, on n'en termine plus. Les données restent
dans l'export RGPD et partent avec la purge (`mentorshipKept.db.test.ts`).

- Un départ clôt ceux qui sont en cours.
- Un parrainage en cours place le filleul dans le périmètre DIAMANT pendant `NEW_VOLUNTEER_MONTHS`
  mois (12 par défaut) après son début, pas au-delà.

## Vérifications de l'année (ADR-092)

Carte « Vérifications de l'année » de l'onglet Aperçu. Trois cases, enregistrées dès qu'on les touche :

- **« Encadre des mineurs »** (`regularMinorSupervisor`, droit `person.update`), venue du classeur ou cochée
  ici. C'est la seule façon de la changer dans Binivole.
- **« B3 vu en 2026 »**, dessous et **seulement si la première est cochée**. Le serveur refuse le B3 de
  quelqu'un qui n'encadre pas de mineurs, même depuis un écran resté ouvert.
- **« Autorisation de conduite 2026 »**, pour tout le monde. Aucune alerte, et aucun effet sur les
  nominations de chauffeur.

Les deux dernières (droit `b3.manage`, tout compte actif) valent une année civile : le 1er janvier, elles
sont à recocher. Table `yearly_checks`, une ligne par année, qui garde les années passées. Décocher
corrige une erreur : la ligne est annulée, avec le jour et l'auteur, jamais supprimée.

- **Ni copie, ni résultat du B3.** Aucun écran ne prend de fichier de B3 : le type est refusé, et aussi un
  fichier dont le nom le dit. La colonne `b3_status` est toujours vide, une fonction de la base y veille.
- Décocher « Encadre des mineurs » retire le B3 de la carte et de « À corriger ». Ce qui était coché reste
  dans « Historique complet » et dans l'export RGPD, et revient si la case est recochée la même année.
- `person_sensitive.b3_checked_at` reste le dernier B3 connu : l'import l'écrit seul. Une date de l'année
  sans ligne compte comme cochée (« Noté le … »).
- « B3 à vérifier » : dans **Aujourd'hui**, « À corriger » (`/?voir=corriger&regle=B3_DUE`). Un bouton
  « B3 vu », sans fenêtre, avec « Annuler » pendant 5 secondes. La liste suit la règle d'alerte `B3_DUE`.

## Pauses, départs et retours

« Changer le statut », dans « Toutes les actions » de la fiche. Les transitions sont décidées par
`decideStatusChange` :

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

Points de suivi, « B3 vu », « Autorisation de conduite 2026 », pauses, « Pause prolongée » ou « Pause raccourcie » (avec la
nouvelle date, même sans motif), départ et « Retour d'un ancien bénévole » apparaissent dans « Historique complet », en bas de l'onglet Dossier.

## Seed de démonstration

Points en retard et à venir, un parrainage de 13 mois, un encadrant de mineurs sans B3 cette
année, une personne en pause dont la reprise est passée, une personne partie depuis 6 ans
(éligible à la purge), un retour d'ancien.
