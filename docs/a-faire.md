# « À faire » : listes, tâches confiées, projets (étape 16)

Chaque responsable connecté a sa propre liste de travail. Il peut aussi mettre une tâche dans la
liste d'un autre, la partager à plusieurs, ou monter un projet commun. Guide utilisateur :
`docs/guides/a-faire.md` (affiché sur `/aide` pour tout le monde). Décisions : ADR-067 et ADR-074.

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

## Écrans

- `/a-faire` (Ma liste), `/a-faire/confiees`, `/a-faire/projets`, `/a-faire/projets/[id]` ;
  panneau d'une tâche par `?tache=<id>` (côté droit sur ordinateur, plein écran sur téléphone).
- Ajout rapide (`src/lib/todos.ts`, `parseQuickAdd`) : « aujourd'hui », « demain »,
  « après-demain », un jour de la semaine (le prochain, jamais aujourd'hui), « 12/11 » (cette
  année, ou la suivante si passée), « 12/11/2026 » ; `@Prénom` (ou `@prénom.nom`) ; `#projet`.
  Tout est aussi choisissable par menus (« Options »). Depuis la fiche d'une personne, l'envoi
  attend qu'elle soit trouvée ; si elle ne l'est pas, l'écran le dit avant d'ajouter la tâche.
- **Projets** : « Mes projets » (ceux dont on est membre), puis « Autres projets ».
- Navigation : rubrique **Aujourd'hui** (onglets Ma liste, Confiées, Projets), avec le nombre de
  tâches en retard ou du jour ; sur **En bref** (`/`) : carte
  « Mes tâches » ; fiche d'une personne : « Tâches liées » (toutes, sauf les tâches privées des autres) et
  « Ajouter une tâche ».
