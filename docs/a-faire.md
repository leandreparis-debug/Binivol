# « À faire » : listes, tâches confiées, projets (étape 16)

Chaque responsable connecté a sa propre liste de travail. Il peut aussi mettre une tâche dans la
liste d'un autre, la partager à plusieurs, ou monter un projet commun. Guide utilisateur :
`docs/guides/a-faire.md` (affiché sur `/aide` pour tout le monde). Décisions : ADR-067, ADR-074 et ADR-083.

## Modèle

Tables `todo_projects`, `todo_project_members`, `todos`, `todo_assignees`, `todo_comments`
(`docs/data-model.md`, migration `20261113090000_todos`). Rien n'est supprimé : `archived_at`
(tâche, projet, commentaire), `removed_at` (assignation, adhésion). Une tâche sans assigné
explicite est assignée à son auteur ; plusieurs assignés = tâche partagée, faite dès que l'un
la coche (`completed_by_id`). `position` est propre à chaque assigné (l'ordre de SA liste).

## Droits (`src/server/policy/`)

Une tâche est **privée** quand elle n'est dans aucun projet et n'est confiée à personne d'autre que
son auteur (`isPrivateTodo`). Toute autre tâche est ouverte à tous les comptes actifs.

| Action                | Tâche privée    | Autre tâche, ou projet                                                    |
| --------------------- | --------------- | ------------------------------------------------------------------------- |
| `todo.read`           | son auteur seul | tout compte actif, commentaires compris                                   |
| `todo.write`          | son auteur seul | tout compte actif : cocher, commenter, ajouter dans un projet, se retirer |
| `todo.manage`         | son auteur seul | tout compte actif : modifier, réattribuer, archiver                       |
| `todo.project.manage` | sans objet      | tout compte actif : membres, rôles, nom, archivage (≥ 1 OWNER)            |

- La règle est la même avec toutes les fonctions, ou sans aucune. Pour les autres, une tâche privée
  est **introuvable** : même réponse qu'une tâche qui n'existe pas.
- `todoVisibleSql(userId)` (`visibility.ts`) est le miroir SQL de `todo.read`, testé contre
  `can()` sur le seed, compte par compte (`todos.db.test.ts`).
- Une assignation retirée ne compte plus. Retirer le dernier assigné d'une tâche sans projet la rend
  privée à son auteur : le panneau prévient avant l'enregistrement.
- Confier ou partager : uniquement à des responsables actifs ; dans un projet, à ses membres.
- Supprimer la tâche d'un autre, archiver un projet et retirer un membre demandent une
  confirmation.
- Rattacher une personne exige `person.directory.read` sur elle, que tout compte actif a. Si la
  fiche n'est plus lisible, « Personne non accessible » la remplace.
- Retirer un membre retire aussi ses assignations sur les tâches ouvertes du projet.
- « Ce n'est pas pour moi » : l'auteur ne peut pas quitter sa tâche s'il est le dernier à l'avoir.
- Le panneau n'envoie que les champs modifiés : un panneau resté ouvert n'efface pas la note d'un
  collègue et ne sort pas la tâche de son projet.

## Changements au même moment

Un seul ordre de verrous pour toutes les écritures (`lockInOrder`, `todos.ts`) : les comptes qui
peuvent recevoir une tâche, puis les projets, puis les tâches, chacun par id. Ensuite tout est relu
avant de décider : membres, assignés, droits. Une tâche devenue privée entre-temps répond « Tâche
introuvable. » ; une tâche qui vient de changer de projet demande de recommencer. Tests :
`todosLocks.db.test.ts`.

La purge RGPD d'une personne verrouille d'abord cette personne, puis ses tâches, par id. Une écriture
qui tient une tâche n'attend une personne que pour lui rattacher cette tâche : la tâche n'est pas
encore dans la liste de la purge, les deux ne se bloquent donc pas. Les missions ne touchent à aucune
tâche : la mission, puis les personnes par id, puis les lignes de présence (`missions.ts`).

## Journal d'audit

Toutes les écritures passent par `withAudit`. `Todo.title`, `Todo.note`,
`TodoComment.body` et `TodoProject.description` sont masqués (`SENSITIVE_FIELDS`) : le journal
garde l'id, le champ modifié et la date, jamais le texte. Le nom d'un projet n'est pas masqué. Les
lignes d'une tâche privée y restent aussi : on voit qu'elle existe, son auteur, son échéance et la
personne liée.

## Notifications (cloche, pas d'e-mail en V1)

| Événement                                       | Destinataire         | `dedupeKey`                       |
| ----------------------------------------------- | -------------------- | --------------------------------- |
| On me confie ou me partage une tâche            | l'assigné            | `todo:assigned:<assignation>`     |
| On m'ajoute à un projet                         | le membre            | `todo:project-member:<adhésion>`  |
| Commentaire sur une tâche où je suis            | auteur et assignés   | `todo:comment:<commentaire>`      |
| Une tâche que j'ai créée est faite              | l'auteur             | `todo:done:<tâche>:<instant>`     |
| « Ce n'est pas pour moi »                       | l'auteur             | `todo:declined:<assignation>`     |
| Ma tâche est supprimée par un autre             | l'auteur             | `todo:archived:<tâche>:<instant>` |
| Le matin, tâche due aujourd'hui (tâche du jour) | chaque assigné actif | `todo:due:<tâche>:<jour>`         |

Jamais à soi-même. `(user_id, dedupe_key)` est unique : rejouer ne duplique rien. La notification du
matin dépend de la tâche quotidienne : elle n'arrive que si celle-ci est branchée (`docs/taches.md`).

## Cycle de vie

- **Désactivation d'un compte** (`setActive`) : ses assignations sont retirées ; une tâche qui
  n'a plus personne revient à son auteur, qui est prévenu (à celui qui désactive si l'auteur est
  inactif) ; une tâche faite ou supprimée revient à son auteur sans notification, jamais à un
  autre ; les tâches qu'il avait confiées restent visibles de
  leurs assignés ; s'il était le dernier OWNER d'un projet, le membre actif le plus ancien
  devient OWNER (à ancienneté égale, le premier par id ; tracé dans l'audit).
- **RGPD** : l'export d'une personne inclut `taches_liees` (titre, dates), sans les tâches
  privées des autres responsables ; il le dit toujours, qu'il y en ait ou non,
  et rappelle que personne ne voit celles d'un compte désactivé. La purge détache
  ses tâches (`person_id` à nul) sans les supprimer.
- **Restauration** : une tâche ou un projet archivé se restaure pendant 30 jours.

## « Aujourd'hui » (ADR-083)

`/` montre, pour le compte connecté, tout ce qui est à faire d'ici dimanche : ses tâches, et ce que ses
fonctions suivent. Règles pures dans `src/server/today.ts` (les cas de `today.test.ts` font foi), base de
données dans `src/server/services/today.ts`, écran dans `src/app/(app)/(aujourdhui)`. Rien n'est stocké.

- **Trois groupes**, par jour de Paris (`todoGroup`) : En retard, Aujourd'hui, Cette semaine (de demain à
  dimanche, vide le dimanche).
- **À moi** : une tâche de ma liste, ce qu'une de mes fonctions suit (`concern.ts`), ou ce dont je suis
  personnellement responsable. Ce que personne ne suit va à tout le monde.
- **Un fait, une ligne, un bouton.** La ligne part quand le fait est réglé, par n'importe qui et sur
  n'importe quel écran. Rien ne se masque.

| Ligne                   | Jour                             | Bouton                                           |
| ----------------------- | -------------------------------- | ------------------------------------------------ |
| Tâche                   | échéance                         | « Terminer », avec « Annuler » pendant 5 s       |
| Point de suivi          | date prévue                      | « Noter »                                        |
| Arrivée d'un candidat   | relance, ou signature du dossier | « Appeler », « Relancer », ou la page du dossier |
| Résultat de formation   | dernier jour de la date          | « Saisir », ou « Valider » pour une personne     |
| Présences d'une mission | jour de la mission               | « Confirmer »                                    |
| Retour de pause         | reprise prévue                   | « Changer le statut »                            |
| Matériel d'un stagiaire | date prévue                      | « Valider »                                      |

- **Qui confirme les présences** : ACTION (poste, réseau), LASER (urgence), TOPAZE (tout), et la personne
  qui a créé la mission.
- **À corriger** (`/?voir=corriger`) : les alertes que mes lignes ne disent pas déjà (`docs/alertes.md`).
  Elles n'ont pas de jour et ne sont jamais en retard.
- **À venir** : au plus cinq missions et formations des 14 prochains jours, sans nom, en lecture seule.
- **Compteurs** : En retard, Aujourd'hui, Semaine et À corriger, calculés sans aucun filtre.
- **Pastille du menu = compteur « En retard »**, par le même calcul (`todayForRequest`, une fois par
  requête). Après une navigation douce, Next garde le menu déjà affiché : la page lui donne son compte
  (`TodayBadge`). Si le calcul échoue, la pastille disparaît et la page reste.
- **Mise à jour** : toute action qui change une de ces sources appelle `refreshToday()`.
  `refreshToday.test.ts` liste les actions qui n'en ont pas besoin ; une nouvelle action y échoue par défaut.
- **Écran périmé** : le serveur compare ce que l'écran montrait (étape, date, prochaine étape) et refuse
  s'il a changé. « Recharger » garde ce qui était tapé.
- **Coût** : 24 requêtes au plus pour les lignes, 60 pour la page, quel que soit le nombre de personnes
  (`today.db.test.ts`, `page.db.test.ts`).

## Écrans

- `/` (Ma liste), `/confiees`, `/projets`, `/projets/[id]` ; panneau d'une tâche par `?tache=<id>` (côté
  droit sur ordinateur, plein écran sur téléphone). `?voir=` choisit un compteur : `retard`,
  `aujourdhui`, `semaine`, `corriger`.
- `/a-faire/*`, `/alertes` et `/rappels` redirigent vers ces pages avec leurs paramètres. Les
  notifications et les e-mails gardent les anciennes adresses.
- « Plus tard et sans date », « Terminées » et « Supprimées récemment » sont repliées sous la liste. On
  n'y déplace une tâche à la main que dans la première : ailleurs, le jour décide.
- « Confier » et « Reporter à demain » sont dans le panneau d'une tâche.
- Ajout rapide (`src/lib/todos.ts`, `parseQuickAdd`) : « aujourd'hui », « demain »,
  « après-demain », un jour de la semaine (le prochain, jamais aujourd'hui), « 12/11 » (cette
  année, ou la suivante si passée), « 12/11/2026 » ; `@Prénom` (ou `@prénom.nom`) ; `#projet`.
  Tout est aussi choisissable par boutons. Depuis la fiche d'une personne, l'envoi
  attend qu'elle soit trouvée ; si elle ne l'est pas, l'écran le dit avant d'ajouter la tâche.
- **Projets** : « Mes projets » (ceux dont on est membre), puis « Autres projets ».
- Fiche d'une personne : « Tâches liées » (toutes, sauf les tâches privées des autres) et
  « Ajouter une tâche ».
