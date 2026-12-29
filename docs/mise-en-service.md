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
