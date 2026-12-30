# Mise en service

Ce qu'il faut avoir fait pour utiliser Binivole avec de vraies données. L'avancement est dans les notes
privées du responsable, hors dépôt. Pour mettre à jour l'application, lis `docs/deploy.md`.

| Point                                                                                                                                                                                                                                                                                                         | Qui              | Où                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------- |
| Accord écrit du DPO de la Croix-Rouge française (ou de la délégation territoriale) sur le traitement, le registre (`docs/rgpd.md`), le texte d'information et le lieu du serveur (Allemagne, ADR-078). **Lui présenter que tous les responsables ouvrent toutes les fiches**, données sensibles et B3 compris | Léandre, DLUS    | Échange avec le DPO                                                     |
| Texte d'information relu : nom « Binivole », tutoiement, accès de tous les responsables, plus de mention « BROUILLON » une fois validé. Un déploiement ne change jamais un texte déjà enregistré                                                                                                              | DLUS             | **Administration**, **Paramètres de l'unité locale**, partie « Textes » |
| Serveur, HTTPS, base, volume des documents, secrets ; `AUTH_DEMO_LOGIN` à `false`                                                                                                                                                                                                                             | Léandre          | Serveur (`docs/deploy.md`)                                              |
| Sauvegarde de la base **et** des documents, copie chiffrée hors du serveur, restauration essayée                                                                                                                                                                                                              | Léandre          | Serveur (`docs/sauvegarde.md`)                                          |
| Envoi d'e-mails, ou choix assumé de transmettre les liens à la main                                                                                                                                                                                                                                           | Léandre          | Serveur (`docs/mail.md`)                                                |
| Tâche quotidienne mise en route, première exécution vérifiée                                                                                                                                                                                                                                                  | Léandre          | Serveur (`docs/taches.md`)                                              |
| Comptes : seulement les personnes prévues, au moins deux comptes actifs avec un mot de passe                                                                                                                                                                                                                  | DLUS             | **Administration**, **Comptes**                                         |
| Paramètres relus : nom et ville de l'UL, adresse de contact, délais, textes                                                                                                                                                                                                                                   | DLUS             | **Administration**, **Paramètres de l'unité locale**                    |
| Libellé du TCAS : « Module du tronc commun » (base créée avant le lot 1)                                                                                                                                                                                                                                      | TOPAZE ou FORMAT | **Formations**, onglet **Référentiel**                                  |
| Guides présentés aux responsables                                                                                                                                                                                                                                                                             | DLUS             | **Aide** (`/aide`)                                                      |

## Passage au lot 2

Pour une base déjà en service avant « mêmes droits pour tous » (ADR-074). Après ce passage, **chaque
compte actif voit tout et peut tout modifier**, quelle que soit sa fonction, même sans fonction.

Le lot 2 contient **une migration**, `20261229150000_deactivate_accounts_without_profile`. Elle ne
change aucune table. Elle désactive les comptes actifs sans profil : ils ne pouvaient pas se
connecter, ils auraient reçu tous les droits. Le script de déploiement l'applique pendant que
l'ancienne version sert encore. Elle ne passe qu'une fois.

Les requêtes ci-dessous sont en **lecture seule** et ne sortent que des nombres, aucun nom. Sur le
serveur, ouvre `psql` ainsi. Aucun mot de passe n'est demandé, et la session refuse les écritures :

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
   - `auteur_actif` : s'il n'est pas à 0, **ne mets pas encore en service**. Ces tâches seront rendues
     à leurs auteurs par une commande de l'application, relue et testée, écrite seulement si ce cas se
     présente. Ne les corrige pas à la main dans la base. Ne désactive pas non plus un compte pour le
     réactiver ensuite : ses autres tâches partiraient.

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

## Passage au lot 4

Pour une base déjà passée au lot 2, qui reçoit les missions et les présences (ADR-076).

Le lot 4 contient **une migration**, `20261230100000_missions`. Elle ajoute deux tables vides,
`missions` et `mission_attendances`, avec leurs types, leurs index et leurs contraintes. Aucune table
existante ne change, aucune donnée n'est modifiée. Le script de déploiement l'applique pendant que
l'ancienne version sert encore : celle-ci continue de fonctionner, elle ne connaît pas ces tables.

Relier les présences aux fiches bloque un instant les **écritures** sur les fiches, pas leur lecture.
Si une longue écriture est en cours, un import par exemple, la migration l'attend, et les autres
écritures attendent derrière elle. D'où l'heure calme.

Les requêtes ci-dessous sont en **lecture seule** et ne sortent que des nombres. Ouvre `psql` comme
pour le lot 2.

### Avant

Ces points s'ajoutent à la partie « Avant » de `docs/deploy.md`.

1. **Heure calme** (Léandre). Personne ne saisit, aucun import n'est en cours, et la tâche quotidienne
   ne va pas passer. Préviens les responsables.
2. **Sauvegarde et image gardée** (Léandre). Suis `docs/deploy.md`, avec le nom
   `binivol-app:avant-lot4`. Sans la copie de la base, celle des documents et cette image, ne déploie pas.
3. **Droits donnés d'avance** (Léandre). Dans `psql`, lance `\ddp`, puis cette requête. Le résultat
   attendu est **une liste vide**, puis **0**.

   ```sql
   SELECT count(*) AS droits_par_defaut FROM pg_default_acl;
   ```

   Sinon, une règle de la base donne des droits sur chaque nouvelle table, peut-être à Binitenue. **Ne
   déploie pas** avant d'avoir compris à qui.

4. **Tables absentes** (Léandre). `\dp missions` et `\dp mission_attendances` ne trouvent rien. Si l'une
   existe déjà, ne déploie pas.
5. **Purge en mode manuel** (Léandre). Le résultat attendu est **0**. S'il est à 1, la purge est
   automatique : passe-la en « Manuel » dans **Administration**, **Paramètres de l'unité locale**,
   « Mode de purge ». Garde ce mode tant qu'un retour en arrière reste possible.

   ```sql
   SELECT count(*) AS purge_automatique FROM settings
   WHERE key = 'PURGE_MODE' AND value = '"AUTOMATIC"'::jsonb;
   ```

6. **Écritures longues** (Léandre), au dernier moment. Le résultat attendu est **0**. Sinon, attends.

   ```sql
   SELECT count(*) AS transactions_longues FROM pg_stat_activity
   WHERE datname = current_database() AND pid <> pg_backend_pid()
     AND xact_start < now() - interval '10 seconds';
   ```

### Juste après le démarrage

7. **Migration passée** (Léandre). Le résultat attendu est **1**. Sinon, ne corrige rien à la main dans
   la base. L'ancienne version peut continuer à servir pendant qu'on cherche : suis « Si le script
   s'arrête en route » dans `docs/deploy.md`.

   ```sql
   SELECT count(*) AS migration_passee FROM _prisma_migrations
   WHERE migration_name = '20261230100000_missions'
     AND finished_at IS NOT NULL AND rolled_back_at IS NULL;
   ```

8. **Personne d'autre ne lit les missions** (Léandre). `\dp missions` et `\dp mission_attendances`
   montrent chacune une ligne, avec la colonne « Access privileges » **vide** : seul le propriétaire
   des tables y accède. Cette requête compte les autres rôles qui auraient un droit, celui de Binitenue
   (`binitenue_app`, membre de `binivol_share_reader`) compris. Le résultat attendu est **0**.

   ```sql
   SELECT count(*) AS roles_en_trop
   FROM pg_class c CROSS JOIN pg_roles r
   WHERE c.oid IN (to_regclass('public.missions'), to_regclass('public.mission_attendances'))
     AND r.oid <> c.relowner AND NOT r.rolsuper AND r.rolname NOT LIKE 'pg\_%'
     AND has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER');
   ```

9. **Un tour dans l'application** (DLUS). **Bénévoles**, onglet **Missions** : la liste est vide. Ajoute
   la première vraie mission et confirme ses présences. N'invente pas de mission d'essai : une mission
   s'annule, elle ne s'efface pas.
10. **Prévenir les responsables** (DLUS). Chaque compte actif voit et modifie toutes les missions. Le
    nom, le lieu et le motif d'annulation ne doivent contenir **aucun nom de personne** : la purge ne les
    relit pas.

À savoir :

- **Retour en arrière** : remets l'image `binivol-app:avant-lot4` (`docs/deploy.md`, « Revenir en arrière »).
  Laisse les deux tables en place, avec ce qui a été saisi. L'ancienne version ne montre plus les missions.
- **Pendant un retour en arrière, aucune purge et aucun export RGPD.** L'ancienne version effacerait les
  présences d'une personne sans anonymiser leur trace dans le journal, et son export oublierait les
  missions. Garde la purge en mode manuel et ne valide rien dans **Purge RGPD**, effacement anticipé
  compris. Ne lance pas non plus `pnpm purge:dates`. Une demande d'une personne attend le retour de la nouvelle version.
- **Redéployer ensuite** : la migration ne repasse pas, les missions saisies réapparaissent.
- **Binitenue** ne change pas : les vues de `binivol_share` restent les mêmes et ne montrent aucune
  mission.

## Passage au lot 10

Pour une base déjà passée au lot 4. Le dossier du candidat passe à quatre étapes (ADR-077).

Le lot 10 contient **une migration**, `20261230110000_undeclared_levels`. Elle ajoute une colonne à deux
tables, avec une valeur par défaut. Elle ne réécrit aucune ligne et ne convertit aucun brouillon. Le script
de déploiement l'applique pendant que l'ancienne version sert encore : celle-ci continue de fonctionner.

Les requêtes ci-dessous sont en **lecture seule** et ne sortent que des nombres. Ouvre `psql` comme
pour le lot 2.

### Avant

Ces points s'ajoutent à la partie « Avant » de `docs/deploy.md`.

1. **Heure calme** (Léandre), tard le soir ou tôt le matin : un candidat peut être en train de remplir son
   dossier. Préviens les responsables.
2. **Sauvegarde et image gardée** (Léandre). Suis `docs/deploy.md` et `docs/sauvegarde.md`, avec le nom
   `binivol-app:avant-lot10`, pris sur le conteneur en service. Sans la copie de la base, celle des
   documents et cette image, ne déploie pas.
3. **Brouillons et liens actifs** (Léandre) :

   ```sql
   SELECT 'dossiers ' || status AS quoi, count(*) AS nombre
     FROM dossier_submissions WHERE status IN ('DRAFT', 'SUBMITTED', 'SIGNED') GROUP BY status
   UNION ALL
   SELECT 'liens actifs ' || mode, count(*)
     FROM dossier_links
    WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > now() GROUP BY mode
   UNION ALL
   SELECT 'brouillons modifiés depuis une heure', count(*)
     FROM dossier_submissions WHERE status = 'DRAFT' AND updated_at > now() - interval '1 hour';
   ```

   Si un brouillon a été modifié depuis une heure, attends. Note les nombres.

4. **Écritures longues** (Léandre), au dernier moment : la requête du point 6 du lot 4. Le résultat attendu
   est **0**. Sinon, attends.

### Juste après le démarrage

5. **Migration passée** (Léandre). Le résultat attendu est **1**. Sinon, ne corrige rien à la main dans la
   base : suis « Si le script s'arrête en route » dans `docs/deploy.md`.

   ```sql
   SELECT count(*) AS migration_lot10_passee FROM _prisma_migrations
   WHERE migration_name = '20261230110000_undeclared_levels'
     AND finished_at IS NOT NULL AND rolled_back_at IS NULL;
   ```

6. **Recompter** (Léandre), avec la requête du point 3. Les nombres sont les mêmes, sauf activité entre les
   deux.
7. **Pages déjà ouvertes** (tous). Une page de dossier ouverte pendant la mise en ligne n'enregistre plus :
   **il faut la recharger**, ou rouvrir le lien. Le candidat retrouve son dernier enregistrement. Après trois
   essais ratés, le formulaire lui conseille de copier ses dernières réponses et de recharger. Préviens
   ceux qui sont en train de remplir leur dossier.
8. **Un tour dans l'application** (DLUS). Ouvre la fiche d'une personne dont le dossier est complet, onglet
   Dossier, partie « Arrivée » : le bloc « Dossier » s'affiche. N'invente pas de candidat d'essai : une fiche se purge, elle
   ne s'efface pas d'un clic.
9. **Dates d'envoi des documents** (Léandre), avec l'accord du DLUS et la sauvegarde du point 2. Seulement si
   des dossiers ont été contresignés avec `MAIL_DRIVER=log` : leur date d'envoi correspond alors à un e-mail
   consigné, pas envoyé. La commande se lance dans le service `migrate`. Sans option, elle **n'écrit rien**
   et ne donne aucun nom :

   ```bash
   docker compose run --rm migrate pnpm dossier:mail-dates
   ```

   Lis les nombres, puis relance avec `--write` pour vider les dates :

   ```bash
   docker compose run --rm migrate pnpm dossier:mail-dates --write
   ```

   - Elle vide une date seulement si la base prouve qu'aucun e-mail du dossier n'est parti : autant
     d'e-mails consignés, avec les mêmes fichiers signés (noms et tailles), que d'envois demandés.
     « Sans preuve » : elle ne touche pas au dossier, qui affiche toujours « E-mail envoyé ». Elle donne
     son identifiant interne, jamais de nom. Pour trouver la fiche, cette requête donne sa référence
     (`P-…`), à ouvrir dans l'application :

     ```sql
     SELECT p.ref FROM dossier_submissions d JOIN persons p ON p.id = d.person_id
     WHERE d.id = 'IDENTIFIANT';
     ```

   - Chaque date vidée est écrite dans le journal (auteur « CLI »), sans nom. La relancer ne change
     plus rien.
   - Ces dossiers affichent ensuite « E-mail non envoyé ». Tant que les e-mails ne partent pas,
     remets les documents à la main. Une fois l'envoi activé, « Renvoyer l'e-mail » est proposé.

À savoir :

- **Dossier commencé avant** : il s'ouvre dans les nouvelles étapes, sans rien perdre. Les niveaux,
  années et organismes déjà saisis ne sont plus affichés ni envoyés.
- **Dossier envoyé ou signé avant** : inchangé. Ses PDF montrent ce qui a été signé.
- **Retour en arrière** : remets l'image `binivol-app:avant-lot10` (`docs/deploy.md`, « Revenir en
  arrière »), sans toucher à la base : les deux colonnes restent. Les pages de dossier ouvertes sont à
  recharger, comme au point 7. Tant qu'il dure :
  - un brouillon de la version 4 s'ouvre avec toutes ses réponses et l'avertissement « Une partie de
    tes réponses précédentes… » ; l'ancien formulaire redemande les niveaux et les trois
    « oui ou non » ;
  - un dossier déjà envoyé peut toujours être signé et contresigné ;
  - **ne pas utiliser « Reporter dans la fiche »** sur un dossier envoyé en version 4 : l'ancienne
    version inventerait un niveau « Débutant » ou « Notions », et le noterait comme déclaré ;
  - une compétence déjà reportée sans niveau s'affiche « Débutant » ou « Notions » jusqu'au retour
    de la nouvelle version. Un niveau choisi pendant ce temps sur une telle ligne reste masqué
    ensuite, jusqu'à ce que la ligne soit modifiée de nouveau.
  - une contresignature faite avec `MAIL_DRIVER=log` note de nouveau une date d'envoi : refais le point 9
    après le retour de la nouvelle version.
- **Redéployer ensuite** : la migration ne repasse pas.
- **Binitenue** ne change pas.

## Passage au lot 3

Pour une base déjà passée au lot 10, qui reçoit les dates sans places et « À inscrire » (ADR-075). Le
lot 3 vient après les lots 4 et 10, malgré son numéro.

Le lot 3 ne contient **aucune migration** et ne modifie aucune donnée au démarrage. « À inscrire » est
calculé à l'affichage. Les requêtes ci-dessous sont en **lecture seule** et ne sortent que des nombres.
Ouvre `psql` comme pour le lot 2.

### Avant

1. **Sauvegarde et image gardée** (Léandre). Suis `docs/deploy.md` et `docs/sauvegarde.md`, avec le nom
   `binivol-app:avant-lot3`. Sans la copie de la base, celle des documents et cette image, ne déploie pas.
2. **Inscriptions annulées à part** (Léandre). Une personne revient dans « À inscrire » si son inscription a
   été annulée **au même instant** que la date. Cette requête compte celles annulées à un autre moment. Elles
   ne reviendront pas d'elles-mêmes. **0** : rien à faire. Sinon, note le nombre pour le point 6.

   ```sql
   SELECT count(*) AS annulees_a_part
   FROM training_records t JOIN training_sessions s ON s.id = t.session_id
   WHERE t.result = 'REGISTERED' AND s.cancelled_at IS NOT NULL
     AND t.cancelled_at IS NOT NULL AND t.cancelled_at <> s.cancelled_at;
   ```

3. **Lignes sans jour** (Léandre). Des lignes sont rattachées à une date mais n'ont pas de jour à elles.
   L'application prend alors le jour de la date. Rien à corriger : garde le nombre, pour comprendre une
   fiche qui affiche « date inconnue ».

   ```sql
   SELECT count(*) AS lignes_sans_jour FROM training_records
   WHERE session_id IS NOT NULL AND date IS NULL AND cancelled_at IS NULL;
   ```

4. **Anciens textes du journal** (Léandre). Les avertissements acceptés y sont maintenant des codes. Cette
   requête compte les entrées écrites avant. Note le nombre.

   ```sql
   SELECT count(*) AS avertissements_en_texte FROM audit_logs
   WHERE entity = 'TrainingRecord' AND field = 'acceptedWarnings' AND entity_id IS NULL
     AND new_value IS NOT NULL
     AND NOT (jsonb_typeof(new_value) = 'object' AND new_value ? 'codes');
   ```

### Juste après le démarrage

5. **Remplacer ces textes par des codes** (Léandre), **seulement avec l'accord du responsable du projet**. La commande
   garde la date, l'auteur et l'action, et laisse une trace avec
   le nombre d'entrées. Sans `--write`, elle compte et n'écrit rien : le nombre doit être au moins
   celui du point 4.

   ```bash
   cd /opt/apps/binivol
   docker compose run --rm migrate pnpm audit:clean-warnings
   docker compose run --rm migrate pnpm audit:clean-warnings --write
   ```

   Si un texte n'est pas reconnu, le compte affiche une ligne `UNKNOWN`. Dans ce cas, `--write` refuse et
   n'écrit rien du tout : la commande doit d'abord apprendre ce texte.

   Relance ensuite la requête du point 4. Le résultat attendu est **0**. Les sauvegardes d'avant gardent
   les anciens textes jusqu'à leur suppression.

6. **Un tour dans l'application** (DLUS). **Formations**, onglet **Inscriptions** : saisis les résultats en
   attente. Onglet **À inscrire** : la liste se remplit seule, retire les demandes qui ne valent plus. Si le
   point 2 a trouvé des lignes, ouvre les dates annulées et vérifie que chaque personne est dans la liste,
   sauf si la personne s'était désistée ; sinon, « Ajouter une demande » sur sa fiche.
7. **Prévenir les responsables** (DLUS). « Saisie de groupe » n'existe plus : on inscrit depuis une date ou
   depuis « À inscrire ». Les anciennes adresses mènent aux nouvelles pages. Une page restée ouverte pendant
   le déploiement peut refuser une saisie avec « Certaines valeurs sont invalides. » : recharge-la.

À savoir :

- **Retour en arrière** : remets l'image `binivol-app:avant-lot3`, celle du lot 10 (`docs/deploy.md`, « Revenir en arrière »).
  Les données restent lisibles. L'ancienne version écrit de nouveau des textes dans le journal : au retour
  du lot 3, refais les points 4 et 5.
- **Pendant un retour en arrière, des personnes ne sont dans aucune liste d'attente** : celles qui, avec le
  lot 3, ont échoué, étaient absentes ou ont eu leur date annulée, et qui n'ont pas de demande. Rien n'est
  perdu : elles reviennent dans « À inscrire » avec le lot 3.
- **Revenir à une version d'avant le lot 10** : ne pas utiliser « Reporter dans la fiche » sur un dossier envoyé en
  version 4, et lis « Retour en arrière » dans « Passage au lot 10 ».
- **Revenir à une version d'avant le lot 4** : aucune purge et aucun export RGPD, comme l'explique « Passage au
  lot 4 ».
- **Binitenue** ne change pas : les vues de `binivol_share` restent les mêmes.

## Passage au lot 11

Le lot 11 sait effacer l'adresse et la naissance une fois le NIVOL ajouté (ADR-084). Depuis le lot 13, les
personnes à prévenir partent avec elles (ADR-093). **La mise en ligne
n'efface rien et ne change rien** : le réglage `SENSITIVE_ERASURE` est sur OFF.

### Mettre en ligne

1. **Sauvegarde et image gardée** (Léandre). Suis `docs/deploy.md` et `docs/sauvegarde.md`, avec le nom
   `binivol-app:avant-lot11`.
2. **Migration passée** (Léandre). Une migration ajoute trois colonnes vides. Le résultat attendu est **1**.

   ```sql
   SELECT count(*) AS migration_lot11_passee FROM _prisma_migrations
   WHERE migration_name = '20270102100000_sensitive_erasure'
     AND finished_at IS NOT NULL AND rolled_back_at IS NULL;
   ```

3. **Le réglage est sur OFF** (Léandre). **Administration**, **Paramètres de l'unité locale**, « Délais et
   conservation » : « Effacer l'adresse, la naissance et les personnes à prévenir à l'ajout du NIVOL » est sur « Désactivé » (OFF).
   Laisse-le ainsi.

### Le jour de l'accord

**Le lot 13 doit être en ligne** : avant lui, les personnes à prévenir restent.

Dans cet ordre, et en t'arrêtant dès qu'une étape ne donne pas ce qui est écrit. **Ce qui est effacé ne
revient que d'une sauvegarde.** Les commandes se lancent dans `/opt/apps/binivol`.

**Réglage encore sur OFF : rien n'est effacé**

1. **La version est en ligne** (Léandre). La migration du lot 13 est passée (« Passage au lot 13 », point 3) et
   le réglage est sur « Désactivé » (OFF).
2. **Les marques anciennes** (Léandre). Il doit y en avoir **0** :

   ```bash
   docker compose run --rm migrate pnpm sensitive:erase --old-marks
   ```

   Un autre nombre : une version précédente a traité des arrivées sans tenir la file. Fais une sauvegarde
   (point 5), puis relance avec ce nombre. Cela n'efface aucune donnée :

   ```bash
   docker compose run --rm migrate pnpm sensitive:erase --old-marks --write --count=NOMBRE
   ```

3. **Compter les personnes déjà là** (Léandre). Rien n'est écrit. Choisis **une** des deux commandes, et garde
   la même jusqu'au bout. Tout ce qui est prévu :

   ```bash
   docker compose run --rm migrate pnpm sensitive:erase
   ```

   Ou **seulement les naissances** (adresses et personnes à prévenir restent) :

   ```bash
   docker compose run --rm migrate pnpm sensitive:erase --births-only
   ```

   - « Base : … » : tu dois lire **le nom de ta base**, celui de `POSTGRES_DB` dans ton `.env`. Un autre nom :
     arrête-toi.
   - « À effacer » : pour chaque sorte de donnée, combien de personnes, puis combien sur la fiche et combien
     dans un dossier en ligne. Une personne peut compter dans les deux.
   - « Rapports d'import qui citent une naissance » : elles seront masquées aussi, avec les deux commandes.
   - « Fichier de l'attestation introuvable » élevé : le service `migrate` ne lit sans doute pas les
     documents. Il lui faut les mêmes `STORAGE_DRIVER` et `STORAGE_LOCAL_DIR`, et le même volume, que le
     service `app`. Corrige puis recompte : ces personnes ne seraient pas effacées.
   - « Naissance inconnue » : ces personnes ont encore une donnée, et la commande n'y touche pas, même
     majeures. Ajoute leur date dans le classeur, importe-le, puis recompte. Si personne ne la connaît, décide
     à part avec le responsable du projet.

4. **Les accords, par écrit.** Sans eux, arrête-toi ici.

   - **Le responsable du projet**, sur les nombres du point 3, **chaque ligne** : combien de personnes, quelles
     données, fiche ou dossier. **Un seul nombre différent ensuite : il faut un nouvel accord.**
   - **Le responsable du projet**, sur les **prochaines arrivées**. Sur ON, tout NIVOL ajouté efface l'adresse, la
     naissance et les personnes à prévenir. L'accord sur les personnes déjà là ne le couvre pas.
   - **Le délégué à la protection des données** (demandé par le DLUS), sur `docs/rgpd.md`, « Effacer l'adresse, la
     naissance et les personnes à prévenir ». Un avis donné avant le lot 13 ne couvre pas les
     personnes à prévenir : redemande-le.

**Réglage sur ON : l'effacement devient possible**

5. **Une sauvegarde neuve** (Léandre), base et documents, quand personne ne saisit (`docs/sauvegarde.md`). Il en
   faut une **avant chaque commande qui écrit**, jamais celle d'avant. Pour chacune :

   - vérifie qu'elle se lit : la commande affiche la liste des tables, dont `person_sensitive`,
     `emergency_contacts` et `dossier_submissions`. Remplace le chemin par celui de la copie :

     ```bash
     docker compose exec -T db pg_restore -l < CHEMIN_DE_LA_COPIE | grep 'TABLE DATA'
     ```

   - **mets-la de côté sous un autre nom**, chiffrée : le script de sauvegarde supprime les anciennes ;
   - note sa date de suppression : **30 jours** après l'effacement, sauf autre durée écrite dans l'avis du
     délégué. Jusque-là, elle contient encore ce qui a été effacé. Ensuite, supprime-la.

6. **Le réglage sur « Activé » (ON)** (DLUS), dans **Paramètres de l'unité locale**. Les personnes déjà là ne sont pas
   touchées par ce changement.
7. **Une arrivée vérifiée** (DLUS et Léandre) : la prochaine vraie arrivée d'une personne **majeure**, avec
   un **dossier en ligne** complet. Une personne mineure garde sa naissance, et sans dossier en ligne il n'y
   a pas d'attestation : ces arrivées ne prouvent rien. Vérifie dans l'ordre :

   - **les personnes à prévenir sont bien dans Gaia** : ensuite, seuls Gaia et les PDF signés les ont ;
   - avant d'ajouter le NIVOL, la fenêtre dit « Pour (son prénom), l'adresse, la naissance et les personnes à
     prévenir seront effacées pour de bon. » ;
   - l'attestation au NIVOL s'ouvre dans les documents, avec la bonne date de naissance ;
   - la fiche dit « Adresse, naissance et personnes à prévenir effacées le (date du jour). ».

   N'invente personne pour essayer. Tant que ce n'est pas vérifié, ne va pas plus loin, sauf si le
   responsable du projet **renonce par écrit** à cette vérification. S'il s'est passé du temps depuis le point 5,
   refais une sauvegarde neuve.

8. **Compter une deuxième fois** (Léandre), avec la commande du point 3. **Les nombres « À effacer » doivent être
   ceux de l'accord.** Sinon, retour au point 4.
9. **Effacer** (Léandre), quand personne ne saisit, avec ce nombre de fiches. Tout :

   ```bash
   docker compose run --rm migrate pnpm sensitive:erase --write --count=NOMBRE
   ```

   Ou seulement les naissances :

   ```bash
   docker compose run --rm migrate pnpm sensitive:erase --births-only --write --count=NOMBRE
   ```

   Elle redit la base et les nombres, puis demande de **taper le nombre**. Relis-les avant. Elle refuse sans
   rien écrire si le réglage est sur OFF, si le nombre est faux, si les fiches, ce qu'elles contiennent
   ou le nombre de rapports d'import à masquer ont changé depuis, ou si quelqu'un enregistre à ce moment-là.

10. **Vérifier** (Léandre). « Fiches effacées : x sur y. » Relance la commande du point 3 : il doit rester
    0 fiche à modifier. Ouvre deux ou trois fiches, puis leur attestation.
11. **Laisser sur ON ou non** (DLUS). Sur ON seulement si l'accord couvre les prochaines arrivées. Sinon, remets
    **OFF** : ce qui est effacé le reste, et l'import ne le ramène pas.

À savoir :

- **Si elle s'arrête en route**, elle dit combien de fiches sont faites. Celle qui a échoué est intacte.
  **Recompte toujours** : relance-la sans option, puis recommence au point 4 avec les nouveaux nombres. Celui
  d'avant ne vaut plus, et la commande le refuse.
- **« Laissées, elles ont changé entre-temps »** : intactes aussi. Même suite.
- **Plus de personne à prévenir dans Binivole** : en mission, il faut la chercher dans Gaia. Préviens l'équipe
  avant, pas après.
- **Plus d'âge ni de message d'anniversaire** pour les personnes effacées : Binivole ne connaît plus leur
  date de naissance. Préviens l'équipe.
- **Personnes mineures** : la commande n'y touche pas et ne les met pas dans la file. Relance-la quand
  elles ont 18 ans, avec un nouvel accord. Pareil si le point 2 a retiré la marque d'une personne mineure :
  la tâche quotidienne ne s'en occupera plus à ses 18 ans.
- **Candidature ou dossier en cours** : termine-les, puis recompte.
- **Revenir sur OFF** arrête tout de suite les effacements. Ce qui est effacé le reste.
- **Retour en arrière** : mets d'abord le réglage sur **OFF**, puis remets l'image
  `binivol-app:avant-lot13`, jamais une plus ancienne. Tant qu'il dure, **n'ajoute aucun NIVOL et ne fais aucun import** : l'ancienne
  version ferait une attestation sans naissance, ou reprendrait des naissances effacées. Au retour du
  lot 13, reprends au point 1.
- **Binitenue** ne change pas : `binivol_share` ne contient ni adresse ni naissance.

## Passage au lot 13

La mise en ligne n'efface ni adresse, ni naissance, ni personne à prévenir : `SENSITIVE_ERASURE` n'est pas changé.
Elle vide une seule chose, **l'issue des B3** (« vierge » ou « à signaler »), qui n'est plus gardée (ADR-092).

1. **Avant de déployer, regarde le réglage** `SENSITIVE_ERASURE` (Léandre). S'il est sur « Désactivé », laisse-le
   ainsi et lis « Le jour de l'accord », plus haut. S'il est sur « Activé », les prochaines arrivées perdront aussi
   leurs personnes à prévenir dès la mise en ligne : il faut l'avis du délégué sur ce point **avant** de
   déployer, ou passer d'abord sur OFF.
2. **Sauvegarde et image gardée** (Léandre). Suis `docs/deploy.md` et `docs/sauvegarde.md`, avec le nom
   `binivol-app:avant-lot13`.
3. **Les 8 migrations passées** (Léandre). Résultat attendu : **8**. `docs/deploy.md`, « Lot 13 », dit ce que font
   les autres.

   ```sql
   SELECT count(*) AS migrations_lot13_passees FROM _prisma_migrations
   WHERE migration_name BETWEEN '20270103100000' AND '20270107'
     AND finished_at IS NOT NULL AND rolled_back_at IS NULL;
   ```

   Plus aucune issue de B3. Résultat attendu : **0**.

   ```sql
   SELECT count(*) AS issues_de_b3 FROM person_sensitive WHERE b3_status IS NOT NULL;
   ```

4. **Anciens fichiers de B3** (Léandre). Binivole n'en accepte plus. Ce nombre doit être **0** ; sinon, retire ces
   documents depuis les fiches.

   ```sql
   SELECT count(*) AS fichiers_de_b3 FROM documents
   WHERE kind = 'B3_ATTESTATION' AND archived_at IS NULL;
   ```

5. **Qui encadre des mineurs** (DLUS). Le B3 n'est demandé que si « Encadre des mineurs » est coché sur la fiche,
   onglet **Aperçu**. Coche-le pour chaque personne concernée.

À savoir :

- **Retour en arrière** : mets d'abord le réglage sur **OFF**, puis remets l'image `binivol-app:avant-lot13`. Tant
  qu'il dure, ne fais **aucune purge et aucun export RGPD** : l'ancienne version ne connaît pas les cases de
  l'année. Un B3 vérifié avec l'ancienne version garde sa date, jamais son issue.
- **Binitenue** peut montrer une FCPSE de plus, ou une autre échéance : une FCFPSE réussie y compte maintenant
  comme une FCPSE, pour qui a un PSE. Une ligne de `binivol_share.qualifications` est ajoutée ou remplacée. Les
  colonnes ne changent pas (`docs/binivol-share.md`).
