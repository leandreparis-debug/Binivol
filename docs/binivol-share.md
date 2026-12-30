# Partage avec Binitenue (`binivol_share`)

Binitenue (gestion des tenues de l'unité) partage la base PostgreSQL de Binivole, sur le
même serveur. Binivole lui publie, dans le schéma **`binivol_share`**, des **vues en lecture seule** et
une fonction. C'est ce document qui fait foi pour le contrat ; Binitenue s'y aligne (`src/server/binivol/contract.ts`
dans son dépôt).

Migration : `prisma/migrations/20261117090000_binivol_share`. Test : `src/test/db/binivolShare.db.test.ts`.

## Rôles

| Rôle                   | Droits                                                                                        | Créé par                              |
| ---------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------- |
| `binivol_share_reader` | `USAGE` sur `binivol_share`, `SELECT` sur ses vues, `EXECUTE` sur `account_password_hash`     | La migration (si `CREATEROLE`)        |
| `binitenue_app`        | Connexion de Binitenue : membre de `binivol_share_reader`, propriétaire du schéma `binitenue` | L'installation de Binitenue, une fois |

`binitenue_app` n'a **aucun droit** sur les tables de Binivole (`public`) : les vues s'exécutent
avec les droits de leur propriétaire.

Le rôle `binitenue_app` est créé par l'installation de Binitenue, côté Binitenue. Son mot de passe se
saisit sur le serveur, jamais dans une conversation.

## Conséquences sur le serveur

- **La sauvegarde de Binivole contient aussi Binitenue** (schéma `binitenue`). Restaurer la base ramène
  les deux à la même date (`docs/sauvegarde.md`).
- Redéployer Binivole ne demande rien à Binitenue, sauf si une migration touche à ces vues.

## Vues

| Vue              | Contenu                                                                                                                                 |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `volunteers`     | Personnes hors candidats et hors archivées. **Adresse non publiée** (colonnes nulles : donnée sensible)                                 |
| `appointments`   | Nominations de ces personnes, avec `function_code` et `function_label` du référentiel, `cancelled`                                      |
| `qualifications` | Formations réussies (`VALID` ou `EXPIRED` selon `expires_at`, en Europe/Paris) ou en cours (`IN_PROGRESS`)                              |
| `accounts`       | Comptes de responsables : `id`, `email`, `name`, `active`, `username`, `profiles` (tableau des fonctions, vide si le compte n'en a pas) |

Depuis l'ADR-094 (migration `20270105100000_fcfpse_counts_as_fcpse`), une FCFPSE réussie compte aussi comme
**FCPSE** dans `qualifications`, pour qui a un PSE réussi :

- La FCFPSE va plus loin que la FCPSE de la personne, ou il n'y a pas de FCPSE : une seule ligne FCPSE, avec la
  date et l'échéance de la FCFPSE et un `id` qui finit par `:FCPSE`. Elle **remplace** les FCPSE réussies de cette
  personne, donc jamais une FCPSE expirée à côté d'une valide venue d'une FCFPSE.
- La FCPSE va aussi loin ou plus loin : rien ne change.

Les colonnes et leurs types ne changent pas. Comme avant, une personne peut avoir plusieurs lignes pour un même
code : plusieurs réussites enregistrées sans FCFPSE qui compte, ou une inscription (`IN_PROGRESS`) à côté d'une
réussite. Une FCPSE sans PSE reste telle qu'elle est écrite. Le code de Binitenue n'a pas été relu ici.

`volunteers.last_activity_at` est la date la plus récente entre la fiche, une formation réussie,
un point de suivi fait et une nomination.

Dans Binivole, `profiles` ne donne plus aucun droit (ADR-074). Binitenue garde ses règles : la
fonction TOPAZE y ouvre encore l'accès. Le contrat ne change pas.

## Mot de passe partagé

`binivol_share.account_password_hash(identifiant)` renvoie `account_id` et le hash argon2id
d'**un seul** compte, celui dont l'identifiant correspond exactement (casse et espaces ignorés).
Elle ne liste jamais les hash. Binitenue vérifie le mot de passe elle-même, avec les mêmes
paramètres (ADR-070) : un responsable se connecte aux deux applications avec le même identifiant
et le même mot de passe. Un changement de mot de passe dans Binivole vaut aussitôt pour Binitenue.

## Faire évoluer le contrat

Ajouter une colonne ne casse rien. Supprimer, renommer ou changer le type d'une colonne casse
Binitenue : prévenir avant, et la faire évoluer en même temps. Toujours par une nouvelle
migration.
