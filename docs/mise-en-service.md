# Mise en service : avant de mettre de vraies données

L'application tourne sur le **serveur de l'UL** (Docker). Le script de déploiement prend la branche
`main`, applique les migrations pendant que l'ancienne version sert encore, puis démarre la nouvelle.
Avant la moindre donnée réelle, chaque point ci-dessous doit être fait et coché. **Qui** le fait et
**où** sont indiqués. Une installation déjà en service passe aussi par les parties « Passage au lot 1 »
et « Passage au lot 2 ».

| #   | Point                                                                                                                                                                                                                                                                                                                        | Qui           | Où                                                                                    |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------- |
| 1   | Accord écrit du DPO de la Croix-Rouge française (ou de la délégation territoriale) sur le traitement, le registre (`docs/rgpd.md`) et le texte d'information (`RGPD_NOTICE`). **Lui présenter que tous les responsables ouvrent toutes les fiches**, données sensibles et B3 compris (`docs/rgpd.md`, « Qui accède à quoi ») | Léandre, DLUS | Échange avec le DPO                                                                   |
| 2   | Serveur et base PostgreSQL en France, au nom de l'UL, accès au serveur limité et nominatif                                                                                                                                                                                                                                   | Léandre       | Hébergeur                                                                             |
| 3   | Stockage des documents configuré : volume dédié, ou `STORAGE_DRIVER=s3` et les variables `S3_*` (compartiment **privé**)                                                                                                                                                                                                     | Léandre       | Serveur (variables)                                                                   |
| 4   | Envoi d'e-mails réel (`MAIL_DRIVER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`) et un essai d'envoi                                                                                                                                                                                           | Léandre       | Serveur (variables)                                                                   |
| 5   | `CRON_SECRET` (32 caractères aléatoires ou plus) pour la tâche quotidienne ; vérifier sa première exécution dans `/admin/reglages`                                                                                                                                                                                           | Léandre       | Serveur (variables) ; Binivole, Administration, Alertes, rappels et e-mails           |
| 6   | Connexion : `AUTH_SECRET`, `APP_URL` (liens d'invitation), premier compte par `pnpm admin:grant` (ADR-070)                                                                                                                                                                                                                   | Léandre       | Serveur (variables) ; terminal                                                        |
| 7   | **Retirer** `AUTH_DEMO_LOGIN` (la connexion démo disparaît, l'import du classeur redevient possible)                                                                                                                                                                                                                         | Léandre       | Serveur (variables)                                                                   |
| 8   | Partir d'une base vide : migrations et `db:seed:base` **seulement** (jamais `db:seed:demo`)                                                                                                                                                                                                                                  | Léandre       | Script de déploiement                                                                 |
| 9   | Comptes des responsables créés, avec leurs fonctions. **Chaque compte actif ouvre tout** : inviter seulement les personnes prévues, en garder au moins deux                                                                                                                                                                  | DLUS (TOPAZE) | Binivole, Administration, Comptes                                                     |
| 10  | Paramètres relus : nom et ville de l'UL, adresse de contact, délais, textes                                                                                                                                                                                                                                                  | DLUS          | Binivole, Administration, Paramètres de l'unité locale et Alertes, rappels et e-mails |
| 11  | Import du classeur réel, d'abord en simulation, puis pour de bon ; vérifier quelques fiches                                                                                                                                                                                                                                  | DLUS          | Binivole, Administration, Importer le classeur                                        |
| 12  | Sauvegarde vérifiée : `pnpm db:backup` avec une clé gardée hors du serveur, puis `pnpm db:restore` sur un poste local                                                                                                                                                                                                        | Léandre       | Poste de Léandre (`docs/sauvegarde.md`)                                               |
| 13  | Les guides (`/aide`) présentés aux responsables                                                                                                                                                                                                                                                                              | DLUS          | Réunion d'équipe                                                                      |

## Passage au lot 1

Pour une base déjà en service avant la refonte (nom « Binivole », nouvel aspect, menu à cinq
rubriques, tutoiement). Une base créée après le lot 1 a déjà les bons textes.

Le lot 1 ne contient **aucune migration**. Le seed de base ne met pas non plus à jour les textes
déjà enregistrés : pour les paramètres et le référentiel, il ajoute seulement les lignes qui
manquent. Il ne peut pas distinguer un ancien texte d'origine d'un texte que l'UL a corrigé, et
il ne doit jamais effacer une correction. Les deux premiers points se font donc à la main.

1. **Information RGPD** (TOPAZE). Menu du compte, **Administration**, **Paramètres de l'unité
   locale**, partie « Textes », champ « Information sur le traitement des données ». Passe le texte
   au tutoiement et remplace « Binivol » par « Binivole », puis « Enregistrer ». Le texte d'origine
   à jour est dans `prisma/seed/index.ts` (`RGPD_NOTICE_DRAFT`). L'accord du DPO (point 1 du
   tableau ci-dessus) reste nécessaire : le texte modifié doit lui être soumis avant tout usage réel.
2. **Libellé du TCAS** (TOPAZE ou FORMAT). **Formations**, onglet **Référentiel**, ligne TCAS,
   « Modifier », champ « Libellé » : « Module du tronc commun », puis « Enregistrer ».
3. **Expéditeur des e-mails** (Léandre). Dans `SMTP_FROM`, le nom affiché devient « Binivole » ;
   l'adresse ne change pas. Exemple : `Binivole <no-reply@exemple.org>`.
4. **Nom de l'application** (Léandre). `NEXT_PUBLIC_APP_NAME` peut être retirée : le nom par défaut
   est « Binivole », et l'ancienne valeur « Binivol » est lue comme « Binivole ».

À savoir :

- **Import d'un ancien classeur** : il donne un avertissement de plus, sur le libellé du TCAS, qui
  diffère de celui du référentiel. Le référentiel n'est pas modifié, il n'y a rien à corriger.
- **Application installée** sur un téléphone ou un ordinateur : l'ancienne icône et l'ancien nom
  peuvent rester affichés un moment. Pour ne pas attendre, désinstalle puis réinstalle
  l'application.
- **Retour en arrière** : remettre la version précédente de l'application suffit, la base n'a rien
  à changer. Les textes modifiés aux points 1 et 2 restent tels quels et fonctionnent avec les deux
  versions.

## Passage au lot 2

Pour une base déjà en service avant « mêmes droits pour tous » (ADR-074). Après ce passage, **chaque
compte actif voit tout et peut tout modifier**, quelle que soit sa fonction, même sans fonction.

Le lot 2 contient **une migration**, `20261229150000_deactivate_accounts_without_profile`. Elle ne
change aucune table. Elle désactive les comptes actifs sans profil : ils ne pouvaient pas se
connecter, ils auraient reçu tous les droits. Le script de déploiement l'applique pendant que
l'ancienne version sert encore. Elle ne passe qu'une fois.

Les requêtes ci-dessous ne sortent que des nombres, aucun nom. Elles sont en **lecture seule**, sauf une,
au point 6, qui le dit. Sur le serveur, ouvre `psql` ainsi. Aucun mot de passe n'est demandé, et la
session refuse toute écriture, sauf dans la commande du point 6 qui la demande (`BEGIN READ WRITE`) :

```bash
cd /opt/apps/binivol
docker compose exec -e PGOPTIONS='-c default_transaction_read_only=on' db \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

`\q` ferme la session.

### Avant

1. **Accord du DPO** (Léandre, DLUS). Tous les responsables ouvriront toutes les fiches, données
   sensibles et B3 compris. Son accord écrit porte sur ce point précis (`docs/rgpd.md`, « Qui accède
   à quoi »). Sans lui, ne déploie pas.
2. **Sauvegarde** (Léandre). La base (`docs/sauvegarde.md`) **et** le volume des documents, l'une
   après l'autre, juste avant le déploiement. Garde les deux copies chiffrées hors du serveur, et
   vérifie qu'elles s'ouvrent.
3. **Comptes actifs sans profil** (Léandre). Ce sont ceux que la migration va désactiver.

   ```sql
   SELECT count(*) FROM users u
   WHERE u.active AND NOT EXISTS (SELECT 1 FROM user_profiles p WHERE p.user_id = u.id);
   ```

4. **Comptes actifs par fonction** (Léandre, puis DLUS). Chacun d'eux ouvrira tout. Relis la liste
   dans **Administration**, **Comptes**, et désactive les comptes qui ne servent plus.

   ```sql
   SELECT f.profile AS fonction,
          count(u.id) AS comptes_actifs,
          count(u.password_hash) AS avec_mot_de_passe
   FROM unnest(enum_range(NULL::"Profile")) AS f(profile)
   LEFT JOIN user_profiles p ON p.profile = f.profile
   LEFT JOIN users u ON u.id = p.user_id AND u.active
   GROUP BY f.profile
   ORDER BY f.profile;
   ```

   Un compte avec deux fonctions compte deux fois. Une fonction à 0 n'est tenue par personne : ce
   qu'aucune autre fonction ne suit arrivera à tout le monde (**Comptes** le signale après le passage).
   Si **toutes** sont à 0, plus aucun compte ne sera actif après la migration :
   `pnpm admin:grant <email>` sur le serveur en rouvre un (`docs/auth.md`).

5. **Anciens rappels ouverts** (Léandre). Les reprises de pause et les points de suivi des personnes
   que DIAMANT ne suit plus n'arrivaient à personne. Ils arriveront aux comptes DIAMANT, dans la
   cloche, au premier passage de la tâche quotidienne.

   ```sql
   WITH reglage AS (
     SELECT COALESCE((SELECT value::text::int FROM settings WHERE key = 'NEW_VOLUNTEER_MONTHS'), 12) AS mois,
            (now() AT TIME ZONE 'Europe/Paris')::date AS jour
   ),
   hors_diamant AS (
     SELECT p.id, p.status, p.pause_until
     FROM persons p, reglage r
     WHERE p.archived_at IS NULL
       AND p.status <> 'CANDIDATE'
       AND NOT EXISTS (SELECT 1 FROM candidacies c WHERE c.person_id = p.id AND c.closed_at IS NULL)
       AND (p.entry_date IS NULL OR p.entry_date <= (r.jour - make_interval(months => r.mois))::date)
       AND NOT EXISTS (
         SELECT 1 FROM mentorships m
         WHERE m.mentee_id = p.id AND m.start_date <= r.jour
           AND (m.end_date IS NULL OR m.end_date >= r.jour))
   )
   SELECT 'PAUSE_RETURN' AS regle, count(*) AS rappels
   FROM hors_diamant p, reglage r, reminder_rules g
   WHERE g.key = 'PAUSE_RETURN' AND g.active
     AND p.status = 'PAUSED' AND p.pause_until <= r.jour + g.offset_days
   UNION ALL
   SELECT 'FOLLOWUP_DUE', count(*)
   FROM hors_diamant p
   JOIN follow_ups f ON f.person_id = p.id, reglage r, reminder_rules g
   WHERE g.key = 'FOLLOWUP_DUE' AND g.active
     AND p.status IN ('ACTIVE', 'PAUSED')
     AND f.done_at IS NULL AND f.cancelled_at IS NULL
     AND f.scheduled_at <= r.jour + g.offset_days;
   ```

   Chaque compte DIAMANT reçoit ce nombre de rappels, une seule fois (tout le monde, si personne n'a
   cette fonction). S'il est grand, préviens-les, ou
   clos d'abord les points de suivi qui n'ont plus de sens. La requête vaut pour les destinataires
   d'origine de ces deux règles (DIAMANT) : regarde dans « Alertes, rappels et e-mails » s'ils ont
   été changés.

6. **Tâches ouvertes dans aucune liste** (Léandre). Une tâche sans projet que plus aucun compte actif
   n'a dans sa liste n'apparaît nulle part, même chez son auteur.

   ```sql
   SELECT count(*) FILTER (WHERE u.active) AS auteur_actif,
          count(*) FILTER (WHERE NOT u.active) AS auteur_desactive
   FROM todos t
   JOIN users u ON u.id = t.owner_id
   WHERE t.project_id IS NULL AND t.completed_at IS NULL AND t.archived_at IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM todo_assignees a JOIN users x ON x.id = a.user_id
       WHERE a.todo_id = t.id AND a.removed_at IS NULL AND x.active);
   ```

   - `auteur_desactive` : rien à faire. Elles reviennent dans la liste de l'auteur si son compte est
     réactivé après le passage.
   - `auteur_actif` : à rendre à leurs auteurs. **Cette commande écrit**, une fois la sauvegarde du
     point 2 faite. Elle remet chaque tâche en haut de la liste de son auteur et laisse une trace dans
     « Journaux », avec l'auteur « Mise à jour ». Ne désactive pas un compte pour le réactiver
     ensuite : ses autres tâches partiraient.

   ```sql
   BEGIN READ WRITE;
   WITH perdues AS (
     SELECT t.id, t.owner_id,
            row_number() OVER (PARTITION BY t.owner_id ORDER BY t.created_at, t.id) AS rang
     FROM todos t
     JOIN users u ON u.id = t.owner_id AND u.active
     WHERE t.project_id IS NULL AND t.completed_at IS NULL AND t.archived_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM todo_assignees a JOIN users x ON x.id = a.user_id
         WHERE a.todo_id = t.id AND a.removed_at IS NULL AND x.active)
   ),
   rendues AS (
     INSERT INTO todo_assignees (id, todo_id, user_id, position)
     SELECT gen_random_uuid()::text, p.id, p.owner_id,
            COALESCE((SELECT min(a.position) FROM todo_assignees a
                      WHERE a.user_id = p.owner_id AND a.removed_at IS NULL), 1) - p.rang
     FROM perdues p
     RETURNING id, todo_id, user_id, position
   )
   INSERT INTO audit_logs (id, actor_label, action, entity, entity_id, new_value)
   SELECT gen_random_uuid()::text, 'Mise à jour', 'CREATE', 'TodoAssignee', r.id,
          jsonb_build_object('todoId', r.todo_id, 'userId', r.user_id, 'position', r.position)
   FROM rendues r;
   COMMIT;
   ```

   `INSERT 0 n` donne le nombre de tâches rendues. Refais ensuite le compte : `auteur_actif` doit être
   à 0.

### Juste après le démarrage

7. **Recompte les comptes actifs sans profil** (requête du point 3), tout de suite, avant
   que quelqu'un n'invite un compte sans fonction. Le résultat attendu est **0**. S'il ne l'est pas, un compte a été créé ou vidé
   de ses profils entre la migration et le démarrage : il a déjà tous les droits. Regarde-le dans
   **Comptes** et désactive-le s'il ne doit pas entrer.
8. **Comptes désactivés par la migration** (DLUS). Ils sont dans **Comptes**, et dans « Journaux »
   avec l'auteur « Mise à jour ». « Réactiver » donne tous les droits : ne le fais que pour une
   personne qui doit tout voir.
9. **Prévenir les responsables** (DLUS). Ils voient tout, chaque lecture sensible est journalisée, et
   leurs tâches confiées ou de projet, anciennes comprises, sont visibles de tous.

À savoir :

- **Retour en arrière** : remettre la version précédente de l'application suffit, la base n'a rien à
  changer. Les anciens droits par profil s'appliquent de nouveau. Restent en place : les comptes
  désactivés par la migration (à réactiver à la main, avec un profil), les notifications déjà
  envoyées, et tout ce que les responsables ont modifié avec leurs nouveaux droits.
- **Avant un retour en arrière**, dans **Comptes** :
  - vérifie qu'au moins un compte actif, avec un mot de passe, a la fonction **TOPAZE**. L'ancienne
    version ne laisse que lui ouvrir Comptes, et plus rien n'empêche de retirer le dernier ;
  - relis les fonctions cochées depuis le passage : **chacune redevient un droit**. Décoche celles qui
    ne servaient qu'à répartir les alertes.

  S'il ne reste aucun TOPAZE, même après le retour en arrière, cette commande de secours en rétablit un.
  Elle donne **exactement** les fonctions écrites : ajoute à la suite celles que le compte doit garder.
  Sur le serveur, `pnpm` se lance dans le service `migrate` (`docs/auth.md`, « Premier compte, et
  secours ») :

  ```bash
  pnpm admin:grant <email> TOPAZE
  ```

- **Comptes sans fonction et retour en arrière** : l'ancienne version refuse leur connexion. Ils
  restent pourtant actifs.
- **Redéployer après un retour en arrière** : la migration **ne repasse pas**. Refais la requête du
  point 3 **avant** ce déploiement. Chaque compte compté retrouvera tous les droits au démarrage :
  désactive ceux qui ne doivent pas entrer.
- **Binitenue** ne change pas : la fonction TOPAZE y ouvre encore l'accès. Chacun peut maintenant donner
  ou retirer cette fonction : l'application demande une confirmation.
