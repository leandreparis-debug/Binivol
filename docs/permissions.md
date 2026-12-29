<!-- Fichier généré par `pnpm docs:permissions` depuis src/server/policy/matrix.ts. Ne pas modifier à la main. -->

# Droits d'accès

## La règle

**Tout responsable qui a un compte actif voit tout et peut tout modifier.** Cela comprend les fiches archivées, les données sensibles, le résultat du B3, les comptes, les journaux, les exports et la purge.

- Sans compte, ou avec un compte désactivé, rien n'est permis.
- Une action sur une personne est refusée si la personne n'est pas précisée ou n'existe pas.
- Chaque consultation de données sensibles reste enregistrée avec son auteur dans `access_logs`.
- Les règles métier restent les mêmes pour tous : délai de 7 jours pour annuler une intégration, âge, motifs obligatoires, confirmations.

Les droits sont décidés par `can()` (`src/server/policy/can.ts`), fonction pure, à partir de la matrice `src/server/policy/matrix.ts`. Les listes appliquent la même règle en SQL (`src/server/policy/visibility.ts`).

## L'exception : les tâches privées

Une tâche est privée quand elle n'est dans aucun projet et n'est confiée à personne d'autre que son auteur. Seul son auteur la voit et la modifie. Pour les autres, elle est introuvable (404).

Une tâche confiée à quelqu'un ou rangée dans un projet est visible et modifiable par tous, commentaires compris. Une assignation retirée ne compte plus.

## Ce que fait une fonction

Une fonction ne donne aucun droit. Elle sert à répartir les alertes et les rappels. Un compte peut avoir plusieurs fonctions, ou aucune.

- **TOPAZE** : TOPAZE · DLUS
- **ACTION** : ACTION · Missions de secours
- **LASER** : LASER · Urgence
- **FORMAT** : FORMAT · Formation interne
- **FORMAT_GP** : FORMAT GP · Formation grand public
- **DIAMANT** : DIAMANT · Animation des équipes

## Matrice

| Action | Porte sur | Qui |
| --- | --- | --- |
| Consulter l'annuaire (nom, NIVOL, statut, e-mail, téléphone) (`person.directory.read`) | une personne | Tout compte actif : oui |
| Consulter la fiche complète (hors données sensibles) (`person.full.read`) | une personne | Tout compte actif : oui |
| Consulter les données sensibles (naissance, adresse, personnes à prévenir, B3, autorisation parentale) (`person.sensitive.read`) | une personne | Tout compte actif : oui |
| Modifier l'identité et les coordonnées (`person.update`) | une personne | Tout compte actif : oui |
| Changer le statut d'une personne (`person.status.change`) | une personne | Tout compte actif : oui |
| Enregistrer le retour d'un ancien bénévole (`person.return`) | une personne | Tout compte actif : oui |
| Enregistrer la vérification du B3 et en voir l'issue (`b3.manage`) | une personne | Tout compte actif : oui |
| Corriger le NIVOL (motif obligatoire) (`person.nivol.correct`) | une personne | Tout compte actif : oui |
| Consulter les formations suivies et les demandes (`training.read`) | une personne | Tout compte actif : oui |
| Saisir et modifier les formations suivies (`training.write`) | une personne | Tout compte actif : oui |
| Gérer les dates de formation (`trainingSession.manage`) | — | Tout compte actif : oui |
| Gérer les demandes de formation (`trainingWish.manage`) | une personne | Tout compte actif : oui |
| Gérer les missions et les présences (`mission.manage`) | — | Tout compte actif : oui |
| Consulter les nominations (`appointment.read`) | une personne | Tout compte actif : oui |
| Nommer à une fonction ou annuler une nomination (`appointment.write`) | une personne et une nomination | Tout compte actif : oui |
| Gérer les candidatures (`candidacy.manage`) | une personne | Tout compte actif : oui |
| Créer un candidat ou réengager une personne (`candidacy.create`) | — | Tout compte actif : oui |
| Annuler une intégration finalisée par erreur (7 jours) (`candidacy.finalize.undo`) | une personne | Tout compte actif : oui |
| Gérer les dossiers en ligne (`dossier.manage`) | une personne | Tout compte actif : oui |
| Gérer les parrainages (`mentorship.manage`) | une personne | Tout compte actif : oui |
| Gérer les points de suivi (`followUp.manage`) | une personne | Tout compte actif : oui |
| Écrire dans le journal (`journal.write`) | une personne | Tout compte actif : oui |
| Suivre un stagiaire jusqu'au PSE (`trainee.manage`) | une personne | Tout compte actif : oui |
| Consulter les documents (`document.read`) | une personne | Tout compte actif : oui |
| Déposer et archiver des documents (`document.upload`) | une personne | Tout compte actif : oui |
| Consulter les documents archivés (`document.archived.read`) | une personne | Tout compte actif : oui |
| Gérer les comptes et leurs fonctions (`user.manage`) | — | Tout compte actif : oui |
| Gérer le référentiel des formations et fonctions (`reference.manage`) | — | Tout compte actif : oui |
| Gérer les paramètres (`setting.manage`) | — | Tout compte actif : oui |
| Gérer les règles de rappel (`reminderRule.manage`) | — | Tout compte actif : oui |
| Consulter le journal d'audit (`audit.read`) | — | Tout compte actif : oui |
| Consulter le journal des consultations sensibles (`accessLog.read`) | — | Tout compte actif : oui |
| Exporter les données des personnes (`person.export`) | — | Tout compte actif : oui |
| Importer l'ancien classeur (`import.run`) | — | Tout compte actif : oui |
| Consulter les e-mails du pilote de démonstration (`mail.log.read`) | — | Tout compte actif : oui |
| Consulter ses notifications (`notification.readOwn`) | — | Tout compte actif : oui |
| Voir les alertes formations et nominations d'une personne (`alert.training.read`) | une personne | Tout compte actif : oui |
| Voir les alertes d'intégration et de suivi d'une personne (relances, points, pauses, fiche) (`alert.integration.read`) | une personne | Tout compte actif : oui |
| Voir les alertes administratives (B3, purge, NIVOL, référentiel) (`alert.admin.read`) | une personne | Tout compte actif : oui |
| Exporter la matrice des compétences (`training.matrix.export`) | — | Tout compte actif : oui |
| Purger les fiches arrivées au terme de leur conservation (RGPD) (`person.purge`) | — | Tout compte actif : oui |
| Exporter toutes les données d'une personne (droit d'accès, RGPD) (`person.gdprExport`) | une personne | Tout compte actif : oui |
| Voir une tâche ou un projet « À faire » (`todo.read`) | une tâche, un projet ou sa propre liste | Tout compte actif : oui, sauf la tâche privée d'un autre responsable |
| Ajouter, cocher, commenter une tâche, ou se retirer d'une tâche (`todo.write`) | une tâche, un projet ou sa propre liste | Tout compte actif : oui, sauf la tâche privée d'un autre responsable |
| Modifier, réattribuer ou archiver une tâche (`todo.manage`) | une tâche | Tout compte actif : oui, sauf la tâche privée d'un autre responsable |
| Gérer un projet : membres, rôles, nom, archivage (`todo.project.manage`) | un projet | Tout compte actif : oui |
| Voir le tableau de bord DLUS (effectifs, inscriptions, arrivées) (`dashboard.dlus.read`) | — | Tout compte actif : oui |

## Lexique

- **Relève de la fonction** : dit quelles personnes une fonction suit. Une personne archivée ne relève d'aucune fonction. Elle relève d'ACTION, LASER ou FORMAT GP quand elle n'est pas candidate et que son périmètre contient celui de la fonction : formations validées et non expirées, nominations actives et case « Formateur » (FORMAT GP), selon `reference_items.perimeters`. Elle relève de DIAMANT quand elle est dans le périmètre DIAMANT. TOPAZE et FORMAT suivent tout le monde, sans périmètre.
- **Périmètre DIAMANT** : statut Candidat, ou une candidature ouverte, ou une date d'entrée de moins de `NEW_VOLUNTEER_MONTHS` mois (paramètre, 12 par défaut), ou un parrainage en cours comme filleul, commencé depuis moins que ce délai.
- **Données sensibles** : naissance, adresse, personnes à prévenir, B3, autorisation parentale et documents. Elles ne se lisent que par `src/server/sensitive.ts`, qui journalise chaque consultation dans `access_logs`.
