# Binivole

Outil de gestion des bénévoles de l'**unité locale de Versailles de la Croix-Rouge française**.
Il suit toute la vie d'un bénévole : candidature, intégration (dossier signé en ligne, création
du compte Gaia, attribution du NIVOL), formations, nominations, points de suivi, départ.

Les utilisateurs sont les responsables de l'unité. Tout compte actif a les mêmes droits ; six
fonctions (TOPAZE, ACTION, LASER, FORMAT, FORMAT GP, DIAMANT) répartissent les alertes et les rappels.
**Les bénévoles n'ont pas de compte.** Les candidats remplissent leur dossier depuis un lien sécurisé,
sur téléphone.

Le menu a cinq rubriques :

| Rubrique        | Ce qu'elle rassemble                                                             |
| --------------- | -------------------------------------------------------------------------------- |
| **Aujourd'hui** | ce qui est à faire, ce qui est à corriger, les tâches confiées, les projets      |
| **Bénévoles**   | annuaire et fiches, points de suivi, compétences, missions et présences          |
| **Parcours**    | candidats (dossier signé en ligne, assistant Gaia), puis stagiaires jusqu'au PSE |
| **Formations**  | dates et inscriptions, personnes à inscrire, référentiel                         |
| **Chiffres**    | effectifs et activité                                                            |

Les comptes, les réglages, l'import, les exports, la purge RGPD et les journaux sont dans **Administration**,
depuis le menu du compte.

Tous les responsables voient et changent tout. Une seule exception : une tâche pour soi seul reste privée.

**Ce dépôt ne contient aucune donnée réelle** : les données de démonstration sont synthétiques et
marquées « Données fictives ».

## Où lire quoi

| Sujet                                           | Document                                                                       |
| ----------------------------------------------- | ------------------------------------------------------------------------------ |
| Mettre à jour la production, revenir en arrière | [docs/deploy.md](docs/deploy.md)                                               |
| Sauvegarder, restaurer                          | [docs/sauvegarde.md](docs/sauvegarde.md)                                       |
| Tâche quotidienne, mise en route                | [docs/taches.md](docs/taches.md)                                               |
| Ce qui reste à faire pour l'UL, passages de lot | [docs/mise-en-service.md](docs/mise-en-service.md)                             |
| Connexion, comptes, secours                     | [docs/auth.md](docs/auth.md)                                                   |
| E-mails                                         | [docs/mail.md](docs/mail.md)                                                   |
| Stockage des documents                          | [docs/storage.md](docs/storage.md)                                             |
| Partage avec Binitenue                          | [docs/binivol-share.md](docs/binivol-share.md)                                 |
| RGPD et sécurité                                | [docs/rgpd.md](docs/rgpd.md), [docs/audit-securite.md](docs/audit-securite.md) |
| Accessibilité                                   | [docs/audit-accessibilite.md](docs/audit-accessibilite.md)                     |
| Droits (généré)                                 | [docs/permissions.md](docs/permissions.md)                                     |
| Modèle de données                               | [docs/data-model.md](docs/data-model.md)                                       |
| Décisions (ADR)                                 | [docs/decisions.md](docs/decisions.md)                                         |
| Aspect                                          | [docs/design-system.md](docs/design-system.md)                                 |
| Guides des responsables, affichés sur `/aide`   | [docs/guides/](docs/guides)                                                    |

Les écrans ont été refaits en douze lots : ADR-073 à ADR-084. Les autres fichiers de `docs/` décrivent une fonctionnalité chacun. `docs/plan/`, `docs/nuit/` et
`docs/superpowers/` sont des documents de travail passés : ils ne décrivent pas l'état actuel.

## Prérequis

- Node 22 LTS (voir `.nvmrc`)
- pnpm 10 (`corepack enable` suffit)
- Docker et Docker Compose (optionnel, pour le lancement conteneurisé)

## Installation

```bash
pnpm install
cp .env.example .env
docker compose up -d db db-test
pnpm db:fresh
pnpm dev
```

`pnpm install` génère le client Prisma (`postinstall`). L'application tourne sur
<http://localhost:3000>. La page `/design` présente le design system.

## Connexion

Seuls les responsables se connectent, avec un identifiant et un mot de passe personnels, après
une invitation par lien (ADR-070) ; le guide complet est dans `docs/auth.md`, les droits dans
`docs/permissions.md`.

- **En local, comptes de démonstration** : mets `AUTH_DEMO_LOGIN=true` et un `AUTH_SECRET` dans `.env`. La
  page `/connexion` liste les 8 comptes fictifs `@binivol.test` du seed (un par fonction,
  un compte FORMAT + DIAMANT, un compte sans fonction). Jamais en production.
- **Premier compte** : la commande crée le compte et affiche un lien d'invitation à
  usage unique (`APP_URL` ou `AUTH_URL` requise), où la personne choisit son mot de passe :

  ```bash
  pnpm admin:grant prenom.nom@exemple.org TOPAZE --name "Prénom Nom"
  ```

  `pnpm admin:revoke <email>` désactive un compte. Ensuite, un responsable invite les
  autres et leur émet de nouveaux liens dans l'app (`/admin/comptes`). En production, ces commandes se
  lancent autrement : `docs/auth.md`, « Premier compte, et secours ».

## Commandes

| Commande                  | Rôle                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                | Serveur de développement                                                                                |
| `pnpm build`              | Build de production (sortie `standalone`)                                                               |
| `pnpm start`              | Serveur de production                                                                                   |
| `pnpm lint`               | ESLint (config Next + typescript-eslint strict), zéro avertissement                                     |
| `pnpm format`             | Prettier (écriture)                                                                                     |
| `pnpm format:check`       | Prettier (vérification)                                                                                 |
| `pnpm typecheck`          | `tsc --noEmit`                                                                                          |
| `pnpm test`               | Tests unitaires Vitest                                                                                  |
| `pnpm test:watch`         | Vitest en mode interactif                                                                               |
| `pnpm test:db`            | Tests d'intégration sur une vraie base PostgreSQL (`TEST_DATABASE_URL`)                                 |
| `pnpm test:e2e`           | Playwright sur le build de production (`pnpm build && pnpm start`)                                      |
| `pnpm verify`             | `format:check` + `lint` + `typecheck` + `test` — **avant chaque commit**                                |
| `pnpm icons`              | Régénère `icon.svg` et `apple-icon.png` depuis le tracé du logo                                         |
| `pnpm db:migrate`         | `prisma migrate dev` : crée et applique une migration (développement)                                   |
| `pnpm db:deploy`          | `prisma migrate deploy` : applique les migrations (`deploy.sh` en production)                           |
| `pnpm db:fresh`           | **Local seulement** : supprime et recrée la base, migrations et seed démo                               |
| `pnpm db:reset`           | Alias de `db:fresh`                                                                                     |
| `pnpm db:backup`          | Sauvegarde chiffrée depuis un poste. Pas utilisée sur le serveur (`docs/sauvegarde.md`)                 |
| `pnpm db:restore`         | **Local seulement** : restaure une sauvegarde chiffrée (`<fichier>`)                                    |
| `pnpm db:seed:base`       | Référentiel, paramètres, règles de rappel : **seul seed de production**                                 |
| `pnpm db:seed:demo`       | Seed de base + comptes démo et 62 personnes fictives (refuse de vraies données)                         |
| `pnpm db:seed`            | Alias de `db:seed:demo`                                                                                 |
| `pnpm import:classeur`    | Import de l'ancien classeur (`<fichier.xlsx> [--dry-run]`), voir `docs/import.md`                       |
| `pnpm purge:dates`        | Complète les dates de purge manquantes (`[--write]`), voir `docs/rgpd.md`                               |
| `pnpm sensitive:erase`    | Efface adresses et naissances en attente : **définitif**, voir `docs/rgpd.md`                           |
| `pnpm dossier:mail-dates` | Compte (`--write` : vide) les dates d'envoi des e-mails seulement consignés (`docs/mise-en-service.md`) |
| `pnpm fixtures:classeur`  | Régénère les classeurs fictifs de `tests/fixtures/`                                                     |
| `pnpm db:studio`          | Prisma Studio, pour parcourir les tables                                                                |
| `pnpm admin:grant`        | Crée ou modifie un compte responsable (`<email> [FONCTION...]`)                                         |
| `pnpm admin:revoke`       | Désactive un compte responsable (`<email>`)                                                             |
| `pnpm docs:permissions`   | Régénère `docs/permissions.md` depuis la matrice des droits                                             |
| `pnpm db:generate`        | Régénère le client Prisma (fait aussi par `pnpm install`)                                               |
| `pnpm captures`           | Refait les captures d'écran de `docs/captures/` (données fictives)                                      |
| `pnpm logo:paths`         | Régénère les tracés du logo                                                                             |
| `pnpm geo:postal-codes`   | Régénère la liste des codes postaux embarquée                                                           |
| `pnpm vercel-build`       | Ancien hébergement de test, ne sert plus                                                                |

Avant le premier `pnpm test:e2e` en local : `pnpm exec playwright install chromium`.

## Lancement en Docker (en local)

```bash
cp .env.example .env   # renseigne POSTGRES_PASSWORD
docker compose up --build
curl localhost:3000/api/health
```

Le service `db` (PostgreSQL 16, volume nommé `binivol-db`) sert l'application ; `db-test`
(port 5433, en mémoire) sert aux tests d'intégration. Les migrations s'appliquent depuis la
machine hôte avec `pnpm db:deploy`. Ce `docker-compose.yml` ne transmet ni `AUTH_SECRET` ni
`AUTH_DEMO_LOGIN` : il sert à vérifier l'image, pas à se connecter. Pour travailler, utilise
`pnpm dev`. **Ce n'est pas le fichier de la production** (`docs/deploy.md`).

## Stockage des documents

Les justificatifs passent par `StorageService` (`src/server/storage/`) : pilote `local` (un
dossier, `./storage` par défaut, ignoré par Git) ou `s3` (MinIO…), choisi par
`STORAGE_DRIVER`. Jamais d'URL publique : les fichiers sont servis par
`GET /api/documents/[id]`, qui vérifie les droits et journalise la consultation : `docs/storage.md`.

## Dossier en ligne, signature et e-mails

Le candidat remplit son dossier sur téléphone depuis un lien sécurisé (jeton haché, échangé contre
un cookie de 2 h), un responsable le relit puis reporte les champs choisis dans la fiche :
`docs/dossier.md`. Il signe ensuite les trois documents officiels (tracé ou nom saisi, depuis le
lien du dossier, sans code), un responsable contresigne la charte, et Binivole remplit, aplatit, range et envoie
les PDF, avec une preuve de signature : `docs/signature.md`. Les e-mails passent par `MailService` : pilote `log` par défaut (rien ne part,
les messages chiffrés se lisent dans **Administration**, **E-mails**), `smtp` pour un envoi réel
(`docs/mail.md`).

## Base de données

PostgreSQL standard, accès uniquement par Prisma 7 (adaptateur `pg`) via `src/server/`. Le modèle
(50 tables) est décrit dans `docs/data-model.md`.

Deux URL sont lues : `DATABASE_URL` (l'application, un pooler est possible) et `DIRECT_URL` (les
migrations, jamais par un pooler). En local et en production, ce sont les mêmes. Si le compte de la base
ne peut pas créer de base temporaire, ajoute `SHADOW_DATABASE_URL` (une base vide) pour
`pnpm db:migrate`.

Environnements :

- **Développement** : `docker compose up -d db`, puis `pnpm db:migrate` pour faire évoluer le
  schéma et `pnpm db:seed` pour les données fictives. `pnpm db:studio` pour les consulter.
- **Tests d'intégration** : `docker compose up -d db-test`, puis `pnpm test:db`. La base visée
  par `TEST_DATABASE_URL` doit avoir « test » dans son nom ; elle est vidée et migrée à chaque
  exécution. `pnpm verify` ne lance pas ces tests, pour rester rapide.
- **Base neuve en local** : `pnpm db:fresh` supprime et recrée la base de `DATABASE_URL`, puis
  applique les migrations et le seed de démonstration. Il refuse tout hôte non local et
  `NODE_ENV=production`.
- **Production** : `deploy.sh` lance `pnpm db:deploy`, puis **`pnpm db:seed:base` uniquement**
  (référentiel, paramètres, règles de rappel ; aucune personne). Voir `docs/deploy.md`.

Règles : pas de suppression physique (archivage ou annulation tracée), journaux `audit_logs` et
`access_logs` en ajout seul (garanti par un déclencheur), jetons et codes stockés hachés. Si
`DATABASE_URL` manque, le build passe, le serveur l'indique au démarrage et la première requête
échoue avec un message explicite.

## Structure des dossiers

```
.github/workflows/ci.yml   CI : pnpm verify, tests de base, Playwright
Dockerfile                 image de l'application (étape finale) et des commandes pnpm (étape builder)
docker-compose.yml         base et application en local (pas la production)
assets/modeles/            les 5 PDF officiels (empreintes figées dans src/server/pdf/templates.ts)
assets/fonts/              Geist et Caveat (OFL), embarquées dans les PDF
docs/                      voir « Où lire quoi »
e2e/                       tests Playwright (+ axe)
prisma/                    schema.prisma, migrations/, seed.ts, seed/ (données fictives)
scripts/                   commandes pnpm (comptes, base, sauvegarde, import, icônes…)
tests/fixtures/            classeurs .xlsx 100 % fictifs (les seuls .xlsx du dépôt)
src/app/                   App Router
  (app)/                   coquille connectée : (aujourdhui), benevoles, parcours, formations, chiffres, aide, moi, admin, design
                           a-faire, alertes, rappels et candidats ne font que rediriger (src/lib/oldAddresses.ts)
  (auth)/                  /connexion et /acces (liens d'accès aux comptes)
  (public)/                parcours candidat sans connexion : /dossier ; /confidentialite
  (onsite)/                mode sur place du dossier, hors coquille : /benevoles/[ref]/dossier/sur-place
  api/                     health, auth, documents, exports, import, rgpd, taches
  globals.css              tokens de la DA (bloc @theme)
src/components/            brand, dossier, layout, person, signature, ui (composants de base écrits à la main)
src/generated/prisma/      client Prisma généré (non versionné)
src/lib/                   utilitaires et schémas partagés (dates, NIVOL, libellés, formulaires, env…)
src/server/                accès aux données et règles métier (src/server/README.md)
src/test/                  setup Vitest, tests d'architecture, harnais de la base de test (db/)
```

## Conventions

- Interface **en français** ; code, fichiers, variables et commits **en anglais**.
- Composants en `PascalCase.tsx`, utilitaires en `camelCase.ts`, routes en kebab-case français.
- Dates au format français, fuseau `Europe/Paris` (`src/lib/dates.ts`).
- Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `test:`…).
- Les pages et composants ne touchent jamais à la base : tout passe par `src/server/`.
- Aucun SDK ni service propre à un hébergeur dans le code métier : l'application doit pouvoir
  changer de serveur sans réécriture.
- Accessibilité WCAG 2.1 AA : cibles d'au moins 44 × 44 px, focus visible, statut toujours
  « pastille + libellé », `prefers-reduced-motion` respecté.

Les règles complètes pour les sessions de développement assisté sont dans `CLAUDE.md`.
