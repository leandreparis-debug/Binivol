# Mise en service : avant de mettre de vraies données

La démo actuelle tourne avec des données **fictives** (Vercel + Supabase de test). Avant la
moindre donnée réelle, chaque point ci-dessous doit être fait et coché. **Qui** le fait et
**où** sont indiqués.

| #   | Point                                                                                                                                                                         | Qui           | Où                                                                                     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | -------------------------------------------------------------------------------------- |
| 1   | Accord écrit du DPO de la Croix-Rouge française (ou de la délégation territoriale) sur le traitement, le registre (`docs/rgpd.md`) et le texte d'information (`RGPD_NOTICE`)  | Léandre, DLUS | Échange avec le DPO                                                                    |
| 2   | Hébergement au nom de l'UL : équipe Vercel **de l'UL** (pas une équipe d'entreprise ni personnelle), base PostgreSQL en France (Supabase `eu-west-3` aujourd'hui, VPS demain) | Léandre       | Vercel → Settings → Team ; Supabase → Project                                          |
| 3   | Stockage des documents configuré (`STORAGE_DRIVER=s3` et les variables `S3_*`, compartiment **privé**)                                                                        | Léandre       | Vercel → Project → Settings → Environment Variables                                    |
| 4   | Envoi d'e-mails réel (`MAIL_DRIVER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`) et un essai d'envoi                                            | Léandre       | Vercel → Environment Variables                                                         |
| 5   | `CRON_SECRET` (32 caractères aléatoires ou plus) pour la tâche quotidienne ; vérifier sa première exécution dans `/admin/reglages`                                            | Léandre       | Vercel → Environment Variables ; Binivole, Administration, Alertes, rappels et e-mails |
| 6   | Connexion : `AUTH_SECRET`, `APP_URL` (liens d'invitation), premier TOPAZE par `pnpm admin:grant` (ADR-070)                                                                    | Léandre       | Serveur (variables) ; terminal                                                         |
| 7   | **Retirer** `AUTH_DEMO_LOGIN` et `AUTH_DEMO_ON_VERCEL` (la connexion démo disparaît, l'import du classeur redevient possible)                                                 | Léandre       | Vercel → Environment Variables                                                         |
| 8   | Partir d'une base vide : migrations et `db:seed:base` **seulement** (jamais `db:seed:demo`)                                                                                   | Léandre       | Build de production (`pnpm vercel-build`)                                              |
| 9   | Comptes des responsables créés avec leurs profils (au moins deux TOPAZE)                                                                                                      | DLUS (TOPAZE) | Binivole, Administration, Comptes                                                      |
| 10  | Paramètres relus : nom et ville de l'UL, adresse de contact, délais, textes                                                                                                   | DLUS          | Binivole, Administration, Paramètres de l'unité locale et Alertes, rappels et e-mails  |
| 11  | Import du classeur réel, d'abord en simulation, puis pour de bon ; vérifier quelques fiches                                                                                   | DLUS          | Binivole, Administration, Importer le classeur                                         |
| 12  | Sauvegarde vérifiée : `pnpm db:backup` avec une clé gardée hors du serveur, puis `pnpm db:restore` sur un poste local                                                         | Léandre       | Poste de Léandre (`docs/sauvegarde.md`)                                                |
| 13  | Les guides (`/aide`) présentés aux responsables                                                                                                                               | DLUS          | Réunion d'équipe                                                                       |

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

## Passage au lot 10

Le dossier du candidat passe à quatre étapes (ADR-077). Des candidats peuvent être en train de le
remplir : ce lot se met en ligne **à une heure calme** (tard le soir ou tôt le matin), **après avoir
compté les brouillons et les liens actifs**.

1. **Compter** (Léandre). Requête en lecture seule, qui ne donne que des nombres, aucun nom :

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

   Si un brouillon a été modifié depuis une heure, attends. Note les nombres : ils doivent être les
   mêmes après la mise en ligne, sauf activité entre les deux.

2. **Sauvegarder** la base (`docs/sauvegarde.md`).
3. **Mettre en ligne.** La migration `20261229170000_undeclared_levels` ajoute deux colonnes avec
   une valeur par défaut. Elle ne réécrit aucune ligne et ne convertit aucun brouillon.
4. **Vérifier** : recompter, puis ouvrir un dossier d'essai avec un candidat fictif.

À savoir :

- **Page déjà ouverte pendant la mise en ligne** : ses boutons peuvent ne plus répondre. Le candidat
  recharge la page ou rouvre son lien, et retrouve son dernier enregistrement.
- **Dossier commencé avant** : il s'ouvre dans les nouvelles étapes, sans rien perdre. Les niveaux,
  années et organismes déjà saisis ne sont plus affichés ni envoyés.
- **Dossier envoyé ou signé avant** : inchangé. Ses PDF montrent ce qui a été signé.
- **Retour en arrière** : remettre la version précédente de l'application, sans toucher à la base
  (les deux colonnes restent). Dans ce cas :
  - un brouillon de la version 4 s'ouvre avec toutes ses réponses et l'avertissement « Une partie de
    tes réponses précédentes… » ; l'ancien formulaire redemande les niveaux et les trois
    « oui ou non » ;
  - un dossier déjà envoyé peut toujours être signé et contresigné ;
  - **ne pas utiliser « Reporter dans la fiche »** sur un dossier envoyé en version 4 : l'ancienne
    version inventerait un niveau « Débutant » ou « Notions », et le noterait comme déclaré ;
  - une compétence déjà reportée sans niveau s'affiche « Débutant » ou « Notions » jusqu'au retour
    de la nouvelle version. Un niveau choisi pendant ce temps sur une telle ligne reste masqué
    ensuite, jusqu'à ce que la ligne soit modifiée de nouveau.
